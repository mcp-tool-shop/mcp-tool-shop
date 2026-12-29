import fs from "node:fs";
import path from "node:path";

/**
 * Shared sanitization utilities for HTML/XML escaping, URL validation,
 * slug validation, and canonical path containment checks.
 *
 * Every generator that writes HTML or SVG MUST use these functions
 * instead of inline ad-hoc escaping.
 */

/**
 * Escape a string for safe insertion into HTML content or attributes.
 * Covers the OWASP-recommended five characters: & < > " '
 */
export function htmlEsc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Alias for htmlEsc — XML requires the same escaping. */
export function escapeXml(s) {
  return htmlEsc(s);
}

const ALLOWED_PROTOCOLS = new Set(["https:", "http:"]);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validate a URL string and enforce protocol allowlist.
 * Returns the canonical URL string on success, throws on failure.
 *
 * @param {string} raw — URL to validate
 * @param {{ label?: string }} opts — optional label for error messages
 * @returns {string} canonical URL
 */
export function validateUrl(raw, { label = "URL" } = {}) {
  if (typeof raw !== "string") {
    throw new Error(`${label}: must be a string`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${label}: must be non-empty`);
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error(`${label}: must not contain control characters`);
  }
  const url = new URL(trimmed); // throws TypeError on malformed input
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error(`${label}: disallowed protocol "${url.protocol}"`);
  }
  return url.toString();
}

/**
 * Return the canonical http:/https: URL string, or null if invalid/disallowed.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function sanitizeExternalUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return validateUrl(raw);
  } catch {
    return null;
  }
}

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Return true iff `slug` is a safe single-segment identifier for filesystem paths.
 * Rejects empty strings, non-strings, traversal sequences (`..`), slashes,
 * backslashes, drive letters/colons, null bytes, and prototype-pollution keys.
 *
 * @param {unknown} slug
 * @returns {boolean}
 */
export function isSafeSlug(slug) {
  if (typeof slug !== "string" || !slug) return false;
  if (FORBIDDEN_KEYS.has(slug)) return false;
  if (
    slug.includes("..") ||
    slug.includes("/") ||
    slug.includes("\\") ||
    slug.includes("\0") ||
    slug.includes(":")
  ) {
    return false;
  }
  return SAFE_SLUG_RE.test(slug);
}

/**
 * Assert that `slug` is safe for filesystem path construction.
 * @param {unknown} slug
 * @param {{ label?: string }} opts
 * @returns {string}
 */
export function assertSafeSlug(slug, { label = "slug" } = {}) {
  if (!isSafeSlug(slug)) {
    throw new Error(`Invalid ${label}: ${JSON.stringify(slug)}`);
  }
  return slug;
}

/**
 * Return true iff `candidatePath` resolves strictly inside `rootDir`
 * (or equals it when `allowEqual` is true).
 *
 * @param {string} rootDir
 * @param {string} candidatePath
 * @param {{ allowEqual?: boolean }} opts
 * @returns {boolean}
 */
export function isContainedIn(rootDir, candidatePath, { allowEqual = false } = {}) {
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(candidatePath);
  if (absTarget === absRoot) return allowEqual;
  const rel = path.relative(absRoot, absTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function findExistingAncestor(targetPath) {
  let current = path.resolve(targetPath);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return current;
}

/**
 * Reject if `candidatePath` (or any existing symlink along its path inside `rootDir`)
 * resolves outside the canonical realpath of `rootDir`.
 *
 * @param {string} rootDir
 * @param {string} candidatePath
 * @param {{ allowEqual?: boolean, label?: string }} opts
 * @returns {string} resolved absolute target path
 */
export function assertContainedPath(
  rootDir,
  candidatePath,
  { allowEqual = false, label = "path" } = {}
) {
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(candidatePath);
  if (!isContainedIn(absRoot, absTarget, { allowEqual })) {
    throw new Error(`${label} escapes allowed directory: ${candidatePath}`);
  }

  // Reject symlinks at the exact target path if it exists.
  try {
    if (fs.lstatSync(absTarget).isSymbolicLink()) {
      throw new Error(`${label} must not be a symlink: ${candidatePath}`);
    }
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }

  // Verify realpath containment using the deepest existing ancestor.
  const rootAncestor = findExistingAncestor(absRoot);
  const targetAncestor = findExistingAncestor(absTarget);
  if (rootAncestor && targetAncestor) {
    const realRoot = fs.existsSync(absRoot)
      ? fs.realpathSync(absRoot)
      : path.join(fs.realpathSync(rootAncestor), path.relative(rootAncestor, absRoot));
    const realTargetAncestor = fs.realpathSync(targetAncestor);
    const relFromAncestor = path.relative(targetAncestor, absTarget);
    const realTarget = relFromAncestor
      ? path.resolve(realTargetAncestor, relFromAncestor)
      : realTargetAncestor;
    if (!isContainedIn(realRoot, realTarget, { allowEqual })) {
      throw new Error(`${label} escapes allowed directory via symlink: ${candidatePath}`);
    }
  }

  return absTarget;
}

/**
 * Resolve a relative path under `rootDir` with strict lexical and symlink containment checks.
 * Rejects absolute paths, drive letters, backslashes, null bytes, and `..` segments.
 *
 * @param {string} rootDir
 * @param {string} relPath
 * @param {{ label?: string }} opts
 * @returns {string}
 */
export function resolveContainedRelativePath(rootDir, relPath, { label = "path" } = {}) {
  if (typeof relPath !== "string" || !relPath) {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (relPath.includes("\0")) {
    throw new Error(`${label} must not contain null bytes`);
  }
  if (relPath.includes("\\")) {
    throw new Error(`${label} must not contain backslashes`);
  }
  if (relPath.startsWith("/") || /^[a-zA-Z]:/.test(relPath)) {
    throw new Error(`${label} must be relative`);
  }
  const parts = relPath.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.includes("..")) {
      throw new Error(`${label} contains invalid path segment: ${JSON.stringify(relPath)}`);
    }
  }
  const candidate = path.resolve(rootDir, ...parts);
  return assertContainedPath(rootDir, candidate, { allowEqual: false, label });
}

/**
 * Validate and resolve an override `screenshot` web path (e.g. "/screenshots/foo.png")
 * strictly inside `<publicDir>/screenshots/`.
 *
 * @param {string} publicDir
 * @param {unknown} screenshot
 * @param {{ label?: string }} opts
 * @returns {string} canonical absolute path inside `<publicDir>/screenshots`
 */
export function resolveScreenshotPath(publicDir, screenshot, { label = "screenshot" } = {}) {
  if (typeof screenshot !== "string" || !screenshot.startsWith("/screenshots/")) {
    throw new Error(`${label} must start with /screenshots/`);
  }
  if (
    screenshot.includes("\0") ||
    screenshot.includes("\\") ||
    screenshot.includes("?") ||
    screenshot.includes("#") ||
    screenshot.includes(":")
  ) {
    throw new Error(`${label} contains disallowed characters: ${JSON.stringify(screenshot)}`);
  }
  const rel = screenshot.slice("/screenshots/".length);
  const screenshotsDir = path.resolve(publicDir, "screenshots");
  return resolveContainedRelativePath(screenshotsDir, rel, { label });
}
