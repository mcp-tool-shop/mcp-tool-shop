#!/usr/bin/env node

/**
 * Partner Pack Generator
 *
 * Bundles press kit, outreach pack, screenshots, snippets, and campaign
 * materials into a single partner-ready package with manifest.json and
 * convenience ZIP via yazl.
 *
 * Output: site/public/partners/<slug>/
 *   - manifest.json         (canonical file list with SHA-256 hashes)
 *   - partner-pack.zip      (convenience ZIP containing all files)
 *   - (copies of all relevant files from other generators)
 *
 * Usage:
 *   node scripts/gen-partner-packs.mjs
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import yazl from "yazl";
import {
  assertContainedPath,
  assertSafeSlug,
  isSafeSlug,
  resolveScreenshotPath,
} from "./lib/sanitize.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const PUBLIC = path.join(SITE, "public");
const OVERRIDES_PATH = path.join(SITE, "src", "data", "overrides.json");
const DATA_DIR = path.join(SITE, "src", "data", "marketir");
const OUTPUT_BASE = path.join(PUBLIC, "partners");

// Fixed timestamp for deterministic ZIP metadata (2025-01-01T00:00:00Z)
const FIXED_DATE = new Date("2025-01-01T00:00:00Z");

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function copyIfExists(src, destDir, destName, { allowedSrcRoot = null, allowedDestRoot = null } = {}) {
  try {
    if (allowedSrcRoot) {
      assertContainedPath(allowedSrcRoot, src, { label: `partner pack source "${destName}"` });
    }
    const data = fs.readFileSync(src);
    const dest = path.join(destDir, destName);
    if (allowedDestRoot) {
      assertContainedPath(allowedDestRoot, dest, { label: `partner pack dest "${destName}"` });
    }
    fs.writeFileSync(dest, data);
    return { path: destName, sha256: sha256(data), bytes: data.length };
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Resolve a partner-pack screenshot path safely inside `<publicDir>/screenshots/`.
 * Exported for unit testing.
 */
export function resolvePartnerScreenshotPath(publicDir, screenshot) {
  return resolveScreenshotPath(publicDir, screenshot, { label: "partner pack screenshot" });
}

async function main() {
  // ─── Load data ────────────────────────────────────────────────────────────────

  const overrides = readJson(OVERRIDES_PATH);
  if (!overrides) {
    console.error("Failed to load overrides.json");
    process.exit(1);
  }

  const snapshot = readJson(path.join(DATA_DIR, "marketir.snapshot.json"));
  const lockShort = snapshot?.lockSha256?.slice(0, 12) || "unknown";

  // ─── Find enabled tools ───────────────────────────────────────────────────────

  const enabledSlugs = Object.entries(overrides)
    .filter(([, v]) => v?.publicProof === true)
    .map(([k]) => assertSafeSlug(k, { label: "overrides.json key" }));

  if (enabledSlugs.length === 0) {
    console.log("No tools with publicProof enabled. Nothing to generate.");
    return;
  }

  console.log(`Generating partner packs for: ${enabledSlugs.join(", ")}\n`);

  const toolsDir = path.join(DATA_DIR, "data", "tools");
  const screenshotsDir = path.join(PUBLIC, "screenshots");

  // ─── Generate ─────────────────────────────────────────────────────────────────

  for (const slug of enabledSlugs) {
    const toolPath = assertContainedPath(toolsDir, path.join(toolsDir, `${slug}.json`), {
      label: `MarketIR tool path for "${slug}"`,
    });
    const tool = readJson(toolPath);
    if (!tool?.press) {
      console.warn(`  ⚠ No press block for ${slug}, skipping partner pack.`);
      continue;
    }

    const outDir = assertContainedPath(OUTPUT_BASE, path.join(OUTPUT_BASE, slug), {
      label: `partner pack output dir for "${slug}"`,
    });
    fs.mkdirSync(outDir, { recursive: true });

    const files = [];

    // ── Copy presskit files ──────────────────────────────────────────────────

    const presskitRoot = path.join(PUBLIC, "presskit");
    const presskitDir = assertContainedPath(presskitRoot, path.join(presskitRoot, slug), {
      label: `presskit dir for "${slug}"`,
    });
    for (const fname of ["presskit.json", "README.md", "index.html", "release-announcement.md"]) {
      const result = copyIfExists(path.join(presskitDir, fname), outDir, `presskit-${fname}`, {
        allowedSrcRoot: presskitDir,
        allowedDestRoot: outDir,
      });
      if (result) files.push(result);
    }

    // ── Copy outreach files ──────────────────────────────────────────────────

    const outreachRoot = path.join(PUBLIC, "outreach");
    const outreachDir = assertContainedPath(outreachRoot, path.join(outreachRoot, slug), {
      label: `outreach dir for "${slug}"`,
    });
    const outreachFiles = [
      "email-journalist.md",
      "email-partner.md",
      "email-integrator.md",
      "dm-short.md",
      "hn-comment.md",
      "github-readme-snippet.md",
      "press-release-lite.md",
    ];
    for (const fname of outreachFiles) {
      const result = copyIfExists(path.join(outreachDir, fname), outDir, `outreach-${fname}`, {
        allowedSrcRoot: outreachDir,
        allowedDestRoot: outDir,
      });
      if (result) files.push(result);
    }

    // ── Copy screenshot ──────────────────────────────────────────────────────

    const override = overrides[slug] || {};
    if (override.screenshot) {
      const screenshotSrc = resolvePartnerScreenshotPath(PUBLIC, override.screenshot);
      const ext = path.extname(screenshotSrc);
      const result = copyIfExists(screenshotSrc, outDir, `screenshot${ext}`, {
        allowedSrcRoot: screenshotsDir,
        allowedDestRoot: outDir,
      });
      if (result) files.push(result);
    }

    // ── Copy snippet ─────────────────────────────────────────────────────────

    {
      const snippetsRoot = path.join(PUBLIC, "snippets");
      const snippetSrc = assertContainedPath(snippetsRoot, path.join(snippetsRoot, `${slug}.md`), {
        label: `snippet path for "${slug}"`,
      });
      const result = copyIfExists(snippetSrc, outDir, "snippets.md", {
        allowedSrcRoot: snippetsRoot,
        allowedDestRoot: outDir,
      });
      if (result) files.push(result);
    }

    // ── Copy campaign bundle ─────────────────────────────────────────────────

    // Find campaign dirs that match this slug
    const campaignsRoot = path.join(PUBLIC, "campaigns");
    try {
      const campaignDirs = fs.readdirSync(campaignsRoot);
      for (const dir of campaignDirs) {
        if (!isSafeSlug(dir)) continue;
        const campDir = assertContainedPath(campaignsRoot, path.join(campaignsRoot, dir), {
          label: `campaign dir "${dir}"`,
        });
        const bundle = readJson(path.join(campDir, "bundle.json"));
        if (bundle?.tool?.slug === slug) {
          const result = copyIfExists(
            path.join(campDir, "bundle.json"),
            outDir,
            `campaign-${dir}-bundle.json`,
            { allowedSrcRoot: campDir, allowedDestRoot: outDir }
          );
          if (result) files.push(result);
          const readmeResult = copyIfExists(
            path.join(campDir, "README.md"),
            outDir,
            `campaign-${dir}-README.md`,
            { allowedSrcRoot: campDir, allowedDestRoot: outDir }
          );
          if (readmeResult) files.push(readmeResult);
        }
      }
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }

    // ── Sort files for determinism ───────────────────────────────────────────

    files.sort((a, b) => a.path.localeCompare(b.path));

    // ── Write manifest.json ──────────────────────────────────────────────────

    const manifest = {
      tool: slug,
      generatedAt: new Date().toISOString(),
      sourcelock: lockShort,
      files,
    };

    const manifestText = JSON.stringify(manifest, null, 2) + "\n";
    const manifestBuf = Buffer.from(manifestText, "utf8");
    const manifestPath = assertContainedPath(outDir, path.join(outDir, "manifest.json"), {
      label: `manifest.json for "${slug}"`,
    });
    fs.writeFileSync(manifestPath, manifestBuf);

    console.log(`  wrote ${slug}/manifest.json (${files.length} files)`);

    // ── Build ZIP ────────────────────────────────────────────────────────────

    const zipPath = assertContainedPath(outDir, path.join(outDir, "partner-pack.zip"), {
      label: `partner-pack.zip for "${slug}"`,
    });
    await new Promise((resolve, reject) => {
      const zipfile = new yazl.ZipFile();

      // Add manifest first
      zipfile.addBuffer(manifestBuf, "manifest.json", { mtime: FIXED_DATE, compress: true });

      // Add all collected files in sorted order
      for (const f of files) {
        const filePath = assertContainedPath(outDir, path.join(outDir, f.path), {
          label: `partner pack zip entry "${f.path}"`,
        });
        zipfile.addFile(filePath, f.path, { mtime: FIXED_DATE, compress: true });
      }

      zipfile.end();

      const writeStream = fs.createWriteStream(zipPath);
      zipfile.outputStream.pipe(writeStream);
      writeStream.on("close", resolve);
      writeStream.on("error", reject);
    });

    const zipSize = fs.statSync(zipPath).size;
    console.log(`  wrote ${slug}/partner-pack.zip (${(zipSize / 1024).toFixed(1)} KB)`);
    console.log(`  ✓ ${slug} partner pack complete`);
  }

  console.log(`\nDone. ${enabledSlugs.length} partner pack(s) generated.`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
