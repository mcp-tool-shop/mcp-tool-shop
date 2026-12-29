#!/usr/bin/env node
/**
 * Schema check for site/src/data/overrides.json.
 * Used by site-quality.yml (PRs) and daily-refresh.yml (main).
 * Daily Refresh used to skip this, so a seventh tag could sit on the
 * front door until an unrelated PR noticed.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isSafeSlug, resolveScreenshotPath, validateUrl } from "./lib/sanitize.mjs";

const URL_FIELDS = [
  "flyio",
  "smithery",
  "url",
  "repoUrl",
  "docs",
  "homepage",
  "website",
  "demo",
  "video",
  "glama",
  "npmUrl",
  "pypiUrl",
];

export const VALID_KINDS = [
  "mcp-server",
  "cli",
  "library",
  "plugin",
  "desktop-app",
  "vscode-extension",
  "homebrew-tap",
  "template",
  "meta",
];
export const VALID_STABILITY = ["stable", "beta", "experimental"];
export const VALID_CATEGORIES = [
  "mcp-core",
  "voice",
  "security",
  "ml",
  "infrastructure",
  "desktop",
  "devtools",
  "web",
  "games",
];

/**
 * Validate an overrides.json map without throwing on malformed entries.
 * @param {unknown} overrides
 * @param {{ publicDir?: string }} opts
 * @returns {{ valid: boolean, errors: string[], count: number }}
 */
export function validateOverrides(overrides, opts = {}) {
  const publicDir = opts.publicDir || path.join(process.cwd(), "site", "public");
  const errors = [];
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    return { valid: false, errors: ["overrides must be a non-null object"], count: 0 };
  }

  const entries = Object.entries(overrides);
  for (const [repo, entry] of entries) {
    if (!isSafeSlug(repo)) {
      errors.push(`invalid override key ${JSON.stringify(repo)} (unsafe slug)`);
      continue;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${repo} must be a non-null object`);
      continue;
    }
    if (entry.kind !== undefined && !VALID_KINDS.includes(entry.kind)) {
      errors.push(`${repo}.kind = ${JSON.stringify(entry.kind)} (invalid)`);
    }
    if (entry.stability !== undefined && !VALID_STABILITY.includes(entry.stability)) {
      errors.push(`${repo}.stability = ${JSON.stringify(entry.stability)} (invalid)`);
    }
    if (entry.category !== undefined && !VALID_CATEGORIES.includes(entry.category)) {
      errors.push(`${repo}.category = ${JSON.stringify(entry.category)} (invalid)`);
    }
    if (entry.tagline !== undefined) {
      if (typeof entry.tagline !== "string") {
        errors.push(`${repo}.tagline must be a string`);
      } else if (entry.tagline.length > 90) {
        errors.push(`${repo}.tagline is ${entry.tagline.length} chars (max 90)`);
      }
    }
    if (entry.tags !== undefined) {
      if (!Array.isArray(entry.tags)) {
        errors.push(`${repo}.tags must be an array`);
      } else if (entry.tags.length > 6) {
        errors.push(`${repo}.tags has ${entry.tags.length} items (max 6)`);
      }
    }
    if (entry.goodFor !== undefined) {
      if (!Array.isArray(entry.goodFor)) {
        errors.push(`${repo}.goodFor must be an array`);
      } else if (entry.goodFor.length > 4) {
        errors.push(`${repo}.goodFor has ${entry.goodFor.length} items (max 4)`);
      }
    }
    if (entry.notFor !== undefined) {
      if (!Array.isArray(entry.notFor)) {
        errors.push(`${repo}.notFor must be an array`);
      } else if (entry.notFor.length > 3) {
        errors.push(`${repo}.notFor has ${entry.notFor.length} items (max 3)`);
      }
    }
    if (entry.screenshotType !== undefined && !["real", "placeholder"].includes(entry.screenshotType)) {
      errors.push(`${repo}.screenshotType = ${JSON.stringify(entry.screenshotType)} (must be real|placeholder)`);
    }
    if (entry.screenshot !== undefined) {
      try {
        resolveScreenshotPath(publicDir, entry.screenshot, { label: `${repo}.screenshot` });
      } catch (err) {
        errors.push(err.message);
      }
    }
    for (const field of URL_FIELDS) {
      if (entry[field] !== undefined) {
        if (typeof entry[field] !== "string") {
          errors.push(`${repo}.${field} must be a string URL`);
        } else {
          try {
            validateUrl(entry[field], { label: `${repo}.${field}` });
          } catch (err) {
            errors.push(err.message);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, count: entries.length };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const file = path.join(process.cwd(), "site", "src", "data", "overrides.json");
  const overrides = JSON.parse(fs.readFileSync(file, "utf8"));
  const result = validateOverrides(overrides);

  if (!result.valid) {
    for (const e of result.errors) console.error("ERROR: " + e);
    console.error(`\n${result.errors.length} validation error(s) found.`);
    process.exit(1);
  }
  console.log(`overrides.json: ${result.count} entries, all valid.`);
}
