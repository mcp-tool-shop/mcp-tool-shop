/**
 * URL protocol sanitization helpers for Astro templates and client scripts.
 *
 * Only allows `https:` and `http:` absolute URLs (plus single-slash
 * root-relative `/...` paths when `allowRelative` is true). Rejects
 * `javascript:`, `data:`, `vbscript:`, `file:`, protocol-relative `//...`,
 * backslash-relative `/\...`, and malformed URIs.
 */

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const RELATIVE_BASE = 'https://mcptoolshop.invalid';

/**
 * Reject ASCII control characters inside URLs (browsers strip tabs/newlines
 * inside schemes, e.g. `java\tscript:alert(1)` or `https\t://evil.com`).
 */
function cleanInput(raw) {
  const trimmed = raw.trim();
  if (CONTROL_CHARS.test(trimmed)) return '';
  return trimmed;
}

/**
 * Return a canonical safe URL string, or `undefined` if the input is unsafe or invalid.
 */
export function safeHref(raw, opts = {}) {
  if (typeof raw !== 'string') return undefined;
  const cleaned = cleanInput(raw);
  if (!cleaned) return undefined;

  if (cleaned.startsWith('/')) {
    if (!opts.allowRelative) return undefined;
    // Block protocol-relative (`//evil.com`) and backslash bypasses (`/\evil.com`)
    if (cleaned.startsWith('//') || cleaned.startsWith('/\\')) return undefined;
    try {
      const parsed = new URL(cleaned, RELATIVE_BASE);
      if (parsed.origin !== RELATIVE_BASE) return undefined;
      const result = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      if (!result.startsWith('/') || result.startsWith('//')) return undefined;
      return result;
    } catch {
      return undefined;
    }
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

/**
 * Convenience wrapper that permits only absolute `https:` or `http:` URLs.
 */
export function safeExternalHref(raw) {
  return safeHref(raw, { allowRelative: false });
}

/**
 * Alias for `safeExternalHref`: returns canonical `http:` / `https:` URL or `undefined`.
 */
export function safeHttpUrl(raw) {
  return safeExternalHref(raw);
}

/**
 * Build a validated local MarketIR evidence path from an evidence entry path.
 * Rejects empty segments, `.`, and `..`.
 */
export function safeEvidencePath(rawPath) {
  if (typeof rawPath !== 'string') return undefined;
  const cleaned = cleanInput(rawPath);
  if (!cleaned) return undefined;
  const basename = cleaned.split(/[\\/]/).pop();
  if (!basename || basename === '.' || basename === '..') return undefined;
  return safeHref(`/marketir/evidence/${encodeURIComponent(basename)}`, {
    allowRelative: true,
  });
}
