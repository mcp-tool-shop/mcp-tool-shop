#!/usr/bin/env node

/**
 * MarketIR Fetch Script
 *
 * Downloads MarketIR data from mcp-tool-shop/mcpt-marketing and writes
 * a verified vendor snapshot into site/src/data/marketir/.
 *
 * Steps:
 *   1. Fetch marketing.lock.json (source of truth for what files to pull)
 *   2. Fetch marketing.index.json + all referenced data files
 *   3. Fetch evidence.manifest.json
 *   4. Verify every fetched file's sha256 against the lockfile
 *   5. Write files + generate marketir.snapshot.json (ingestion manifest)
 *
 * Usage:
 *   node scripts/fetch-marketir.mjs              # fetch from main
 *   node scripts/fetch-marketir.mjs --branch dev # fetch from branch
 *   node scripts/fetch-marketir.mjs --dry-run    # preview without writing
 *
 * Environment:
 *   GITHUB_TOKEN    — optional, for authenticated requests
 *   MARKETIR_REPO   — override source (default: mcp-tool-shop/mcpt-marketing)
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fail } from "./lib/errors.mjs";
import {
  assertContainedPath,
  isSafeSlug,
  resolveContainedRelativePath,
  validateUrl,
} from "./lib/sanitize.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ─── Config ──────────────────────────────────────────────────────────────────

const REPO = process.env.MARKETIR_REPO || "mcp-tool-shop/mcpt-marketing";
const OUTPUT_DIR = path.join(ROOT, "site", "src", "data", "marketir");
const EVIDENCE_DIR = path.join(ROOT, "site", "public", "marketir", "evidence");
const SNAPSHOT_PATH = path.join(OUTPUT_DIR, "marketir.snapshot.json");
const DRY_RUN = process.argv.includes("--dry-run");

const branchIdx = process.argv.indexOf("--branch");
const BRANCH =
  branchIdx !== -1 && process.argv[branchIdx + 1] ? process.argv[branchIdx + 1] : "main";

const TOKEN = process.env.GITHUB_TOKEN || "";

// ─── Fetch ───────────────────────────────────────────────────────────────────

async function fetchRaw(remotePath) {
  const url = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${remotePath}`;
  const headers = { Accept: "application/vnd.github.v3.raw" };
  if (TOKEN) headers["Authorization"] = `token ${TOKEN}`;

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${remotePath}: ${res.status} ${res.statusText}`);
  }
  return res.text();
}

async function fetchBinary(remotePath) {
  const url = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${remotePath}`;
  const headers = { Accept: "application/octet-stream" };
  if (TOKEN) headers["Authorization"] = `token ${TOKEN}`;

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${remotePath}: ${res.status} ${res.statusText}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function sha256Buf(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Validate and normalize an upstream MarketIR lockfile path to a relative path
 * inside the vendor output directory. Rejects `..`, leading slashes, Windows
 * drive letters, backslashes, null bytes, and empty segments.
 *
 * @param {string} remotePath
 * @returns {string} safe relative POSIX path
 */
export function normalizeMarketirPath(remotePath) {
  if (typeof remotePath !== "string" || !remotePath) {
    throw new Error(`Invalid MarketIR path: ${JSON.stringify(remotePath)}`);
  }
  if (remotePath.includes("\0")) {
    throw new Error(`Null byte in MarketIR path: ${JSON.stringify(remotePath)}`);
  }
  if (remotePath.includes("\\")) {
    throw new Error(`Backslash in MarketIR path: ${JSON.stringify(remotePath)}`);
  }
  if (remotePath.startsWith("/") || /^[a-zA-Z]:/.test(remotePath)) {
    throw new Error(`Absolute MarketIR path rejected: ${JSON.stringify(remotePath)}`);
  }
  const localRel = remotePath.replace(/^marketing\//, "");
  if (!localRel || localRel.startsWith("/") || /^[a-zA-Z]:/.test(localRel)) {
    throw new Error(`Invalid normalized MarketIR path: ${JSON.stringify(remotePath)}`);
  }
  const parts = localRel.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.includes("..")) {
      throw new Error(`Path traversal segment in MarketIR path: ${JSON.stringify(remotePath)}`);
    }
  }
  return localRel;
}

/**
 * Resolve a MarketIR lockfile path strictly inside `outputDir` (rejecting
 * traversal and symlink escapes).
 *
 * @param {string} outputDir
 * @param {string} remotePath
 * @returns {{ localRel: string, outPath: string }}
 */
export function resolveMarketirOutputPath(outputDir, remotePath) {
  const localRel = normalizeMarketirPath(remotePath);
  const outPath = resolveContainedRelativePath(outputDir, localRel, {
    label: `MarketIR output path "${remotePath}"`,
  });
  return { localRel, outPath };
}

/**
 * Resolve an evidence manifest artifact entry strictly inside `evidenceDir`,
 * and validate any external `url` against the http/https allowlist.
 *
 * @param {string} evidenceDir
 * @param {{ id?: string, path?: string, url?: string }} entry
 * @returns {{ outPath: string | null, url: string | null }}
 */
export function validateEvidenceEntry(evidenceDir, entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error("Evidence entry must be a non-null object");
  }
  let safeUrl = null;
  if (entry.url !== undefined && entry.url !== null) {
    safeUrl = validateUrl(entry.url, { label: `evidence "${entry.id || "unknown"}" url` });
  }
  let outPath = null;
  if (entry.path) {
    const localRel = normalizeMarketirPath(entry.path);
    const filename = path.posix.basename(localRel);
    if (!isSafeSlug(filename)) {
      throw new Error(`Unsafe evidence filename: ${JSON.stringify(entry.path)}`);
    }
    outPath = assertContainedPath(evidenceDir, path.resolve(evidenceDir, filename), {
      label: `evidence artifact "${entry.id || filename}"`,
    });
  }
  return { outPath, url: safeUrl };
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Fetching MarketIR from ${REPO}@${BRANCH}...\n`);

  // Step 1: Fetch the lockfile (tells us exactly what to pull and what hashes to expect)
  console.log("1. Fetching lockfile...");
  const lockText = await fetchRaw("marketing/manifests/marketing.lock.json");
  const lock = JSON.parse(lockText);
  const lockSha256 = sha256(lockText);
  const lockMeta = lock.generatedAt ? `generated ${lock.generatedAt}` : `schema v${lock.schemaVersion || "unknown"}`;
  console.log(`   lock: ${lock.files.length} files, ${lockMeta}`);

  // Build a map of expected hashes from the lockfile and validate every path up front
  const expectedHashes = new Map();
  const validatedEntries = [];
  for (const entry of lock.files) {
    const { localRel } = resolveMarketirOutputPath(OUTPUT_DIR, entry.path);
    expectedHashes.set(entry.path, { sha256: entry.sha256, bytes: entry.bytes });
    validatedEntries.push({ entry, localRel });
  }

  // Step 2: Fetch all files referenced in the lockfile
  console.log("\n2. Fetching data files...");
  const fetched = new Map(); // remotePath → { text, localRel }

  for (const { entry, localRel } of validatedEntries) {
    const remotePath = entry.path;
    console.log(`   fetching ${remotePath}...`);
    const text = await fetchRaw(remotePath);
    JSON.parse(text); // validate JSON
    fetched.set(remotePath, { text, localRel });
  }

  // Also fetch the lockfile itself (not in lock.files, but we want it locally)
  fetched.set("marketing/manifests/marketing.lock.json", {
    text: lockText,
    localRel: "manifests/marketing.lock.json",
  });

  // Step 3: Verify hashes
  console.log("\n3. Verifying hashes...");
  let hashErrors = 0;
  for (const [remotePath, { text }] of fetched) {
    const expected = expectedHashes.get(remotePath);
    if (!expected) continue; // lockfile itself isn't in the hash list

    const actual = sha256(text);
    const actualBytes = Buffer.byteLength(text, "utf8");

    if (actual !== expected.sha256) {
      console.error(`   HASH MISMATCH: ${remotePath}`);
      console.error(`     expected: ${expected.sha256}`);
      console.error(`     got:      ${actual}`);
      hashErrors++;
    } else if (actualBytes !== expected.bytes) {
      console.error(`   SIZE MISMATCH: ${remotePath}`);
      console.error(`     expected: ${expected.bytes} bytes`);
      console.error(`     got:      ${actualBytes} bytes`);
      hashErrors++;
    } else {
      console.log(`   OK: ${remotePath}`);
    }
  }

  if (hashErrors > 0) {
    fail("MKT.HASH.MISMATCH", `${hashErrors} file(s) failed hash verification`, {
      fix: "Re-run the script. If it persists, the upstream lockfile may be stale.",
      nerd: `Source: ${REPO}@${BRANCH}`,
    });
  }
  console.log("   All hashes verified.");

  // Validate evidence manifest entries (URLs and artifact paths) before writing anything
  const manifestText = fetched.get("marketing/manifests/evidence.manifest.json")?.text;
  const parsedManifest = manifestText ? JSON.parse(manifestText) : null;
  const validatedEvidence = [];
  if (parsedManifest?.entries) {
    for (const entry of parsedManifest.entries) {
      validatedEvidence.push({ entry, ...validateEvidenceEntry(EVIDENCE_DIR, entry) });
    }
  }

  if (DRY_RUN) {
    console.log(`\n[dry-run] Would write ${fetched.size} files to: ${OUTPUT_DIR}`);
    return;
  }

  // Step 4: Write files
  console.log("\n4. Writing files...");
  for (const [remotePath, { text, localRel }] of fetched) {
    const outPath = resolveContainedRelativePath(OUTPUT_DIR, localRel, {
      label: `MarketIR output path "${remotePath}"`,
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    assertContainedPath(OUTPUT_DIR, outPath, {
      label: `MarketIR output path "${remotePath}"`,
    });
    fs.writeFileSync(outPath, text, "utf8");
    console.log(`   wrote ${localRel} (${Buffer.byteLength(text)} bytes)`);
  }

  // Step 4b: Fetch local evidence files
  console.log("\n4b. Fetching evidence artifacts...");
  let evidenceCount = 0;
  if (parsedManifest?.entries) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    for (const { entry, outPath } of validatedEvidence) {
      if (!entry.path || !outPath) continue; // link-only evidence, skip
      const remotePath = `marketing/${normalizeMarketirPath(entry.path)}`;
      console.log(`   fetching ${remotePath}...`);
      const buf = await fetchBinary(remotePath);
      const actualHash = sha256Buf(buf);
      if (actualHash !== entry.sha256) {
        fail("MKT.HASH.MISMATCH", `Evidence artifact "${entry.id}" failed hash verification`, {
          fix: "Re-run the script. The upstream evidence file may have changed without a lockfile update.",
          nerd: `expected ${entry.sha256}, got ${actualHash}`,
        });
      }
      assertContainedPath(EVIDENCE_DIR, outPath, {
        label: `evidence artifact "${entry.id || entry.path}"`,
      });
      fs.writeFileSync(outPath, buf);
      console.log(`   OK: ${entry.id} (${buf.length} bytes)`);
      evidenceCount++;
    }
  }
  console.log(`   ${evidenceCount} evidence file(s) fetched.`);

  // Step 5: Write ingestion snapshot
  console.log("\n5. Writing snapshot...");
  const snapshot = {
    sourceRepo: REPO,
    sourceBranch: BRANCH,
    lockSha256,
    fileCount: lock.files.length,
    fetchedAt: new Date().toISOString(),
  };
  const snapshotJson = JSON.stringify(snapshot, null, 2) + "\n";
  assertContainedPath(OUTPUT_DIR, SNAPSHOT_PATH, { label: "marketir.snapshot.json" });
  fs.writeFileSync(SNAPSHOT_PATH, snapshotJson, "utf8");
  console.log(`   wrote marketir.snapshot.json`);

  // Summary
  const indexText = fetched.get("marketing/data/marketing.index.json")?.text;
  if (indexText) {
    const index = JSON.parse(indexText);
    const tools = index.tools?.length ?? 0;
    const audiences = index.audiences?.length ?? 0;
    const campaigns = index.campaigns?.length ?? 0;
    console.log(`\nMarketIR snapshot: ${tools} tool(s), ${audiences} audience(s), ${campaigns} campaign(s)`);
  }

  console.log("Done.");
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    fail("MKT.FETCH.NETWORK", `MarketIR fetch failed: ${err.message}`, {
      fix: "Check your network connection and GITHUB_TOKEN. Run with --dry-run to test.",
      nerd: `Source: ${REPO}@${BRANCH}`,
    });
  });
}
