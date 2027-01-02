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
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
}

function isUnsafeAttrUrl(rawValue) {
  const normalized = decodeHtmlEntities(String(rawValue || "")).replace(/[\u0000-\u0020\u007f]+/g, "");
  return UNSAFE_SCHEME_RE.test(normalized);
}

const BLOCK_TAGS = new Set(["script", "iframe", "object", "applet", "form"]);
const VOID_TAGS = new Set(["embed", "base"]);
const RAW_TEXT_TAGS = new Set([
  "title",
  "textarea",
  "style",
  "xmp",
  "noembed",
  "noframes",
  "noscript",
  "script",
  "iframe",
]);
const URL_ATTRS = new Set(["href", "src", "xlink:href", "formaction", "action"]);
const MAX_SANITIZE_PASSES = 1000;

function isTagNameStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code) {
  return (
    isTagNameStart(code) ||
    (code >= 48 && code <= 57) ||
    code === 58 || // :
    code === 95 || // _
    code === 45    // -
  );
}

function isSpace(code) {
  return code === 32 || code === 9 || code === 10 || code === 12 || code === 13;
}

/**
 * Single linear-time pass of a character-by-character HTML tokenizer that
 * drops forbidden active elements/bodies, comments, meta refresh/CSP tags,
 * inline event handlers, srcdoc attributes, and unsafe URL schemes.
 *
 * @param {string} html
 * @returns {string}
 */
function stripUnsafeHtmlOnce(html) {
  const len = html.length;
  const parts = [];
  let skipTag = null;
  let i = 0;

  while (i < len) {
    if (html.charCodeAt(i) !== 60) { // '<'
      const nextLt = html.indexOf("<", i);
      const end = nextLt === -1 ? len : nextLt;
      if (!skipTag) parts.push(html.slice(i, end));
      i = end;
      continue;
    }

    // HTML comment <!-- ... -->
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Declaration / doctype / CDATA (<!...) or processing instruction (<?...)
    const second = html.charCodeAt(i + 1);
    if (second === 33 || second === 63) { // '!' or '?'
      const end = html.indexOf(">", i + 2);
      const tokenEnd = end === -1 ? len : end + 1;
      const token = html.slice(i, tokenEnd);
      if (!skipTag && /^<!doctype\b/i.test(token)) {
        parts.push(token);
      }
      i = tokenEnd;
      continue;
    }

    // Closing tag </tagName ...>
    if (second === 47) { // '/'
      let p = i + 2;
      while (p < len && isSpace(html.charCodeAt(p))) p++;
      const nameStart = p;
      while (p < len && isTagNameChar(html.charCodeAt(p))) p++;
      const rawName = html.slice(nameStart, p);
      const tag = rawName.toLowerCase();
      const end = html.indexOf(">", p);
      i = end === -1 ? len : end + 1;

      if (skipTag) {
        if (tag === skipTag) skipTag = null;
        continue;
      }
      if (!rawName || BLOCK_TAGS.has(tag) || VOID_TAGS.has(tag)) {
        continue;
      }
      parts.push(`</${rawName}>`);
      continue;
    }

    // Opening tag <tagName ...>
    if (i + 1 < len && isTagNameStart(second)) {
      let p = i + 1;
      while (p < len && isTagNameChar(html.charCodeAt(p))) p++;
      const rawName = html.slice(i + 1, p);
      const tag = rawName.toLowerCase();

      const attrs = [];
      let selfClosing = false;
      let abortedOnNestedLt = false;

      while (p < len) {
        while (p < len && isSpace(html.charCodeAt(p))) p++;
        if (p >= len) break;

        const ch = html.charCodeAt(p);
        if (ch === 62) { // '>'
          p++;
          break;
        }
        if (ch === 47) { // '/'
          if (p + 1 < len && html.charCodeAt(p + 1) === 62) {
            selfClosing = true;
            p += 2;
            break;
          }
          p++;
          continue;
        }
        if (ch === 60) { // nested '<' before '>' (e.g. <scr<script>ipt>)
          abortedOnNestedLt = true;
          break;
        }

        // Parse attribute name
        const attrStart = p;
        while (p < len) {
          const c = html.charCodeAt(p);
          if (isSpace(c) || c === 61 || c === 62 || c === 47 || c === 60) break;
          p++;
        }
        const attrName = html.slice(attrStart, p);
        if (!attrName) {
          p++;
          continue;
        }

        while (p < len && isSpace(html.charCodeAt(p))) p++;
        let hasValue = false;
        let quote = "";
        let value = "";
        if (p < len && html.charCodeAt(p) === 61) { // '='
          hasValue = true;
          p++;
          while (p < len && isSpace(html.charCodeAt(p))) p++;
          if (p < len && (html.charCodeAt(p) === 34 || html.charCodeAt(p) === 39)) {
            quote = html[p];
            p++;
            const valStart = p;
            const closeQuote = html.indexOf(quote, p);
            if (closeQuote === -1) {
              value = html.slice(valStart);
              p = len;
            } else {
              value = html.slice(valStart, closeQuote);
              p = closeQuote + 1;
            }
          } else {
            const valStart = p;
            while (p < len) {
              const c = html.charCodeAt(p);
              if (isSpace(c) || c === 62 || c === 60) break;
              p++;
            }
            value = html.slice(valStart, p);
          }
        }
        attrs.push({ name: attrName, lower: attrName.toLowerCase(), hasValue, quote, value });
      }

      if (abortedOnNestedLt) {
        if (!skipTag) parts.push(html.slice(i, p));
        i = p;
        continue;
      }

      i = p;

      if (skipTag) continue;
      if (BLOCK_TAGS.has(tag)) {
        if (!selfClosing) skipTag = tag;
        continue;
      }
      if (VOID_TAGS.has(tag)) continue;

      if (tag === "meta") {
        const equiv = attrs.find((a) => a.lower === "http-equiv");
        if (equiv) {
          const normEquiv = decodeHtmlEntities(equiv.value).trim().toLowerCase();
          if (normEquiv === "refresh" || normEquiv === "content-security-policy") {
            continue;
          }
        }
      }

      const safeAttrs = [];
      for (const a of attrs) {
        if (a.lower.startsWith("on") || a.lower === "srcdoc") continue;
        if (URL_ATTRS.has(a.lower) && isUnsafeAttrUrl(a.value)) continue;
        if (!a.hasValue) {
          safeAttrs.push(` ${a.name}`);
        } else if (a.quote) {
          safeAttrs.push(` ${a.name}=${a.quote}${a.value}${a.quote}`);
        } else {
          safeAttrs.push(` ${a.name}="${a.value.replace(/"/g, "&quot;")}"`);
        }
      }

      parts.push(`<${rawName}${safeAttrs.join("")}${selfClosing ? " />" : ">"}`);
      continue;
    }

    // Bare '<' not starting a tag
    if (!skipTag) parts.push("<");
    i++;
  }

  return parts.join("");
}

/**
 * Find the end offset of a matching closing tag (`</tagName ...>`) for an
 * HTML RCDATA / RAWTEXT element, or `html.length` if unclosed.
 *
 * @param {string} html
 * @param {number} start
 * @param {string} tagLower
 * @returns {number}
 */
function skipRawTextElement(html, start, tagLower) {
  const len = html.length;
  const tagLen = tagLower.length;
  let pos = start;
  while (pos < len) {
    const idx = html.indexOf("</", pos);
    if (idx === -1) return len;
    const candidate = html.slice(idx + 2, idx + 2 + tagLen).toLowerCase();
    if (candidate === tagLower) {
      const after = idx + 2 + tagLen;
      const boundary = after < len ? html.charCodeAt(after) : 62;
      if (isSpace(boundary) || boundary === 62 || boundary === 47) {
        const closeGt = html.indexOf(">", after);
        return closeGt === -1 ? len : closeGt + 1;
      }
    }
    pos = idx + 2;
  }
  return len;
}

/**
 * Inject the strict CSP meta tag at a real HTML `<head>` boundary outside
 * comments, quoted attributes, RCDATA/RAWTEXT elements (such as `<title>`,
 * `<textarea>`, `<style>`), and `<body>`.
 *
 * @param {string} html
 * @returns {string}
 */
function injectCspMeta(html) {
  const len = html.length;
  let i = 0;
  let firstDoctypeEnd = -1;
  let firstHtmlEnd = -1;
  let realHeadEnd = -1;
  let canAcceptHead = true;

  while (i < len) {
    if (html.charCodeAt(i) !== 60) { // '<'
      const nextLt = html.indexOf("<", i);
      const end = nextLt === -1 ? len : nextLt;
      if (html.slice(i, end).trim().length > 0) {
        // Non-whitespace text before <head> implicitly opens <body> in HTML5.
        canAcceptHead = false;
      }
      i = end;
      continue;
    }

    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    const second = html.charCodeAt(i + 1);
    if (second === 33 || second === 63) { // '!' or '?'
      const end = html.indexOf(">", i + 2);
      const tokenEnd = end === -1 ? len : end + 1;
      if (firstDoctypeEnd === -1 && /^<!doctype\b/i.test(html.slice(i, tokenEnd))) {
        firstDoctypeEnd = tokenEnd;
      }
      i = tokenEnd;
      continue;
    }

    if (second === 47) { // '</'
      const end = html.indexOf(">", i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    if (i + 1 < len && isTagNameStart(second)) {
      let p = i + 1;
      while (p < len && isTagNameChar(html.charCodeAt(p))) p++;
      const tag = html.slice(i + 1, p).toLowerCase();

      // Advance past attributes, respecting quoted values so `<div data-x="<head>">`
      // cannot spoof a `<head>` tag.
      let selfClosing = false;
      let abortedOnNestedLt = false;
      while (p < len) {
        while (p < len && isSpace(html.charCodeAt(p))) p++;
        if (p >= len) break;
        const ch = html.charCodeAt(p);
        if (ch === 62) { // '>'
          p++;
          break;
        }
        if (ch === 47) { // '/'
          if (p + 1 < len && html.charCodeAt(p + 1) === 62) {
            selfClosing = true;
            p += 2;
            break;
          }
          p++;
          continue;
        }
        if (ch === 60) {
          abortedOnNestedLt = true;
          break;
        }
        while (p < len) {
          const c = html.charCodeAt(p);
          if (isSpace(c) || c === 61 || c === 62 || c === 47 || c === 60) break;
          p++;
        }
        while (p < len && isSpace(html.charCodeAt(p))) p++;
        if (p < len && html.charCodeAt(p) === 61) {
          p++;
          while (p < len && isSpace(html.charCodeAt(p))) p++;
          if (p < len && (html.charCodeAt(p) === 34 || html.charCodeAt(p) === 39)) {
            const q = html[p];
            const closeQuote = html.indexOf(q, p + 1);
            p = closeQuote === -1 ? len : closeQuote + 1;
          } else {
            while (p < len) {
              const c = html.charCodeAt(p);
              if (isSpace(c) || c === 62 || c === 60) break;
              p++;
            }
          }
        }
      }

      if (abortedOnNestedLt) {
        canAcceptHead = false;
        i = p;
        continue;
      }

      i = p;

      if (tag === "html") {
        if (firstHtmlEnd === -1) firstHtmlEnd = i;
        continue;
      }
      if (tag === "head" && canAcceptHead) {
        realHeadEnd = i;
        break;
      }
      // Any other start tag (including <title>, <style>, <body>, etc.) means an
      // implicit <head> or <body> has already started, so a later <head> tag is
      // ignored by the HTML5 parser.
      canAcceptHead = false;
      if (RAW_TEXT_TAGS.has(tag) && !selfClosing) {
        i = skipRawTextElement(html, i, tag);
      }
      continue;
    }

    canAcceptHead = false;
    i++;
  }

  if (realHeadEnd !== -1) {
    return `${html.slice(0, realHeadEnd)}\n${CLEARANCE_CSP_META}${html.slice(realHeadEnd)}`;
  }
  if (firstHtmlEnd !== -1) {
    return `${html.slice(0, firstHtmlEnd)}\n<head>${CLEARANCE_CSP_META}</head>${html.slice(firstHtmlEnd)}`;
  }
  if (firstDoctypeEnd !== -1) {
    return `${html.slice(0, firstDoctypeEnd)}\n<head>${CLEARANCE_CSP_META}</head>${html.slice(firstDoctypeEnd)}`;
  }
  return `<head>${CLEARANCE_CSP_META}</head>\n${html}`;
}

/**
 * Sanitize an ingested clearance HTML report so direct same-origin navigation
 * cannot execute scripts, load active content, redirect, or run event handlers.
 * Uses a character-by-character HTML tokenizer run to fixpoint to strip active
 * elements, inline event handlers, unsafe URL schemes, and existing CSP/refresh
 * meta tags, then injects a strict script-blocking CSP meta tag.
 *
 * @param {string} rawHtml
 * @returns {string}
 */
export function sanitizeClearanceHtml(rawHtml) {
  let out = String(rawHtml ?? "");
  let converged = false;

  // Run tokenizer to true fixpoint to defeat arbitrarily nested/reconstructed
  // tags and attributes such as `<scr<script></script>ipt>` or deeply nested
  // `on<scr...ipt></script>click=...` payloads.
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass++) {
    const next = stripUnsafeHtmlOnce(out);
    if (next === out) {
      converged = true;
      break;
    }
    out = next;
  }

  if (!converged) {
    throw new Error(
      `Clearance HTML failed to converge after ${MAX_SANITIZE_PASSES} sanitization passes`
    );
  }

  return injectCspMeta(out);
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
