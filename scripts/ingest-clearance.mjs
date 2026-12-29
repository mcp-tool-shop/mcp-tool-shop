#!/usr/bin/env node

/**
 * Ingest clearance artifacts into the marketing site.
 *
 * Reads published artifacts from a NameOps run and merges them into
 * site/public/lab/clearance/ for Astro to consume.
 *
 * Interface:
 *   node scripts/ingest-clearance.mjs <artifact-dir> [--dry-run]
 *
 * Expects <artifact-dir> to contain:
 *   runs.json           — Array of { name, slug, tier, score, date }
 *   <slug>/             — Per-slug directories with:
 *     report.html
 *     summary.json
 *     clearance-index.json
 *     run.json
 *
 * Writes to:
 *   site/public/lab/clearance/runs.json     — Merged index (deduped by slug, sorted by date desc)
 *   site/public/lab/clearance/<slug>/       — Copied per-slug files
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { assertSafeSlug, assertContainedPath } from "./lib/sanitize.mjs";

// ── Helpers ─────────────────────────────────────────────────

export const CLEARANCE_CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none';">`;

const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript|data):/i;

function decodeHtmlEntities(str) {
  return String(str)
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16) || 0))
    .replace(/&#([0-9]+);?/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10) || 0))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
}

function isUnsafeAttrUrl(rawValue) {
  const normalized = decodeHtmlEntities(String(rawValue || "")).replace(/[\u0000-\u0020\u007f]+/g, "");
  return UNSAFE_SCHEME_RE.test(normalized);
}

/**
 * Sanitize an ingested clearance HTML report so direct same-origin navigation
 * cannot execute scripts, load active content, redirect, or run event handlers.
 * Strips active elements, inline event handlers, unsafe URL schemes, existing
 * CSP/refresh meta tags, and injects a strict script-blocking CSP meta tag.
 *
 * @param {string} rawHtml
 * @returns {string}
 */
export function sanitizeClearanceHtml(rawHtml) {
  let out = String(rawHtml ?? "");

  // Run element and attribute stripping to fixpoint to defeat nested tags
  // such as <scr<script>ipt>.
  let prev;
  do {
    prev = out;
    // Strip active/embedding elements with contents
    out = out.replace(/<(script|iframe|object|applet|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
    // Strip unclosed/self-closing active elements
    out = out.replace(/<(script|iframe|object|applet|form|embed|base)\b[^>]*\/?>/gi, "");
    out = out.replace(/<\/(script|iframe|object|applet|form|embed|base)\s*>/gi, "");
    // Strip meta refresh and pre-existing CSP tags so report cannot weaken policy
    out = out.replace(
      /<meta\b[^>]*\bhttp-equiv\s*=\s*(?:"\s*(?:refresh|content-security-policy)\s*"|'\s*(?:refresh|content-security-policy)\s*'|(?:refresh|content-security-policy)(?=[\s/>]))[^>]*\/?>/gi,
      ""
    );
    // Strip inline on* event handlers (quoted and unquoted)
    out = out.replace(
      /(<[a-z0-9:_-]+\b[^>]*?)\s+on[a-z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi,
      "$1"
    );
    // Strip srcdoc attributes completely
    out = out.replace(
      /(<[a-z0-9:_-]+\b[^>]*?)\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/gi,
      "$1"
    );
    // Strip unsafe javascript:/vbscript:/data: URL attributes (quoted or unquoted)
    out = out.replace(
      /(<[a-z0-9:_-]+\b[^>]*?)\s+(href|src|xlink:href|formaction|action)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
      (match, prefix, attr, _full, dq, sq, bare) => {
        const val = dq ?? sq ?? bare ?? "";
        if (isUnsafeAttrUrl(val)) return prefix;
        return match;
      }
    );
  } while (out !== prev);

  // Inject strict script-blocking CSP meta tag inside <head> (or prepend one)
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (headTag) => `${headTag}\n${CLEARANCE_CSP_META}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (htmlTag) => `${htmlTag}\n<head>${CLEARANCE_CSP_META}</head>`);
  } else {
    out = `<head>${CLEARANCE_CSP_META}</head>\n${out}`;
  }

  return out;
}

/**
 * Safely parse a JSON file. Returns fallback on error.
 * @param {string} filePath
 * @param {*} fallback
 * @returns {*}
 */
function safeParseJson(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

// ── Per-slug file list ──────────────────────────────────────

/** Files to copy from source slug dir to dest slug dir */
const SLUG_FILES = [
  "report.html",
  "summary.json",
  "clearance-index.json",
  "run.json",
];

// ── Core ────────────────────────────────────────────────────

/**
 * Ingest clearance artifacts into the marketing site directory.
 *
 * @param {string} sourceDir - Published artifacts directory (contains runs.json + slug dirs)
 * @param {string} destDir   - Marketing site clearance directory (site/public/lab/clearance)
 * @param {{ dryRun?: boolean }} opts
 * @returns {{ merged: number, copied: number, skipped: number }}
 */
export function ingestClearance(sourceDir, destDir, opts = {}) {
  const { dryRun = false } = opts;
  const absSourceDir = resolve(sourceDir);
  const absDestDir = resolve(destDir);

  // 1. Read source runs.json
  const sourceIndex = safeParseJson(join(absSourceDir, "runs.json"), []);
  if (!Array.isArray(sourceIndex) || sourceIndex.length === 0) {
    console.log("  No source entries found in runs.json — nothing to ingest.");
    return { merged: 0, copied: 0, skipped: 0 };
  }

  // Validate every manifest entry slug and containment before reading or writing anything
  for (const entry of sourceIndex) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Invalid clearance manifest entry: must be a non-null object");
    }
    if (entry.slug !== undefined) {
      assertSafeSlug(entry.slug, { label: "clearance manifest slug" });
    } else if (entry.name !== undefined) {
      assertSafeSlug(entry.name, { label: "clearance manifest name" });
    }
    const slug = entry.slug ?? entry.name;
    if (slug !== undefined) {
      assertContainedPath(absSourceDir, join(absSourceDir, slug), {
        label: `clearance source dir for "${slug}"`,
      });
      assertContainedPath(absDestDir, join(absDestDir, slug), {
        label: `clearance dest dir for "${slug}"`,
      });
    }
  }

  // 2. Read existing dest runs.json
  const destIndexPath = assertContainedPath(absDestDir, join(absDestDir, "runs.json"), {
    label: "clearance dest runs.json",
  });
  const destIndex = safeParseJson(destIndexPath, []);

  // 3. Merge: source entries replace dest entries by slug (dedup)
  const bySlug = new Map();
  for (const entry of destIndex) {
    if (entry?.slug) {
      assertSafeSlug(entry.slug, { label: "existing clearance slug" });
      bySlug.set(entry.slug, entry);
    }
  }
  for (const entry of sourceIndex) {
    if (entry.slug) bySlug.set(entry.slug, entry);
  }

  // 4. Sort merged by date descending
  const merged = [...bySlug.values()].sort((a, b) => {
    const da = a.date || "";
    const db = b.date || "";
    return db.localeCompare(da);
  });

  // 5. Copy per-slug files
  let copied = 0;
  let skipped = 0;

  for (const entry of sourceIndex) {
    const slug = entry.slug ?? entry.name;
    if (!slug) {
      skipped++;
      continue;
    }

    const srcSlugDir = assertContainedPath(absSourceDir, join(absSourceDir, slug), {
      label: `clearance source dir for "${slug}"`,
    });
    const destSlugDir = assertContainedPath(absDestDir, join(absDestDir, slug), {
      label: `clearance dest dir for "${slug}"`,
    });

    if (!existsSync(srcSlugDir)) {
      console.log(`  ⚠ Source directory missing for ${slug} — skipping`);
      skipped++;
      continue;
    }

    if (!dryRun) {
      mkdirSync(destSlugDir, { recursive: true });
    }

    for (const file of SLUG_FILES) {
      const srcFile = assertContainedPath(srcSlugDir, join(srcSlugDir, file), {
        label: `clearance source file "${slug}/${file}"`,
      });
      const destFile = assertContainedPath(destSlugDir, join(destSlugDir, file), {
        label: `clearance dest file "${slug}/${file}"`,
      });
      if (existsSync(srcFile)) {
        if (dryRun) {
          console.log(`  [dry-run] Would copy ${slug}/${file}`);
        } else if (file === "report.html") {
          const sanitized = sanitizeClearanceHtml(readFileSync(srcFile, "utf8"));
          writeFileSync(destFile, sanitized, "utf8");
        } else {
          copyFileSync(srcFile, destFile);
        }
        copied++;
      }
    }
  }

  // 6. Write merged runs.json
  if (dryRun) {
    console.log(`  [dry-run] Would write merged runs.json with ${merged.length} entries`);
  } else {
    mkdirSync(absDestDir, { recursive: true });
    writeFileSync(destIndexPath, JSON.stringify(merged, null, 2) + "\n", "utf8");
  }

  console.log(`  ✓ Ingested: ${merged.length} total entries, ${copied} files copied, ${skipped} skipped`);
  return { merged: merged.length, copied, skipped };
}

// ── Entry point ─────────────────────────────────────────────

const isMain = process.argv[1] &&
  resolve(process.argv[1]).endsWith("ingest-clearance.mjs");

if (isMain) {
  const artifactDir = process.argv[2];
  const dryRun = process.argv.includes("--dry-run");

  if (!artifactDir) {
    console.error("Usage: node scripts/ingest-clearance.mjs <artifact-dir> [--dry-run]");
    process.exit(1);
  }

  const sourceDir = resolve(artifactDir);
  const destDir = resolve("site/public/lab/clearance");

  if (!existsSync(sourceDir)) {
    console.error(`Source directory not found: ${sourceDir}`);
    process.exit(1);
  }

  console.log(`Ingesting clearance artifacts...`);
  console.log(`  Source: ${sourceDir}`);
  console.log(`  Dest:   ${destDir}`);
  if (dryRun) console.log(`  Mode:   DRY RUN`);

  const result = ingestClearance(sourceDir, destDir, { dryRun });

  if (result.merged === 0) {
    console.log("Nothing to ingest.");
  } else {
    console.log(`Done. ${result.merged} entries in runs.json.`);
  }
}
