/**
 * MarketIR Lookup Layer
 *
 * Loads the vendor snapshot at build time and exposes fail-soft helpers.
 * If the snapshot is missing (e.g. running locally without fetch), all
 * functions return null instead of throwing.
 */

import fs from "node:fs";
import path from "node:path";

// Per-build in-memory caches keyed by resolved absolute path.
// Negative-caches missing/unreadable files as `{ found: false, value: null }`
// so repeated lookups during static generation read each path at most once.
const jsonCache = new Map();
const evidenceMapCache = new Map();
const toolsWithPressCache = new Map();

function getDataDir() {
  return path.join(process.cwd(), "src", "data", "marketir");
}

/**
 * Clear all in-memory MarketIR caches (primarily for unit tests).
 */
export function clearMarketIrCache() {
  jsonCache.clear();
  evidenceMapCache.clear();
  toolsWithPressCache.clear();
}

function readJson(relPath) {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\0") || relPath.includes("\\")) {
    return null;
  }
  const dataDir = path.resolve(getDataDir());
  const full = path.resolve(dataDir, relPath);
  const rel = path.relative(dataDir, full);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }
  const cached = jsonCache.get(full);
  if (cached !== undefined) {
    return cached.value;
  }

  let value = null;
  let found = false;
  try {
    value = JSON.parse(fs.readFileSync(full, "utf8"));
    found = true;
  } catch {
    value = null;
    found = false;
  }

  jsonCache.set(full, { found, value });
  return value;
}

/**
 * Load the full snapshot metadata (sourceRepo, branch, lockSha256, fetchedAt).
 */
export function loadSnapshot() {
  return readJson("marketir.snapshot.json");
}

/**
 * Load the evidence manifest and return a Map of evidenceId → entry.
 */
export function loadEvidenceMap() {
  const cacheKey = path.resolve(getDataDir(), "manifests/evidence.manifest.json");
  const cached = evidenceMapCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const manifest = readJson("manifests/evidence.manifest.json");
  const map = new Map();
  if (manifest?.entries) {
    for (const entry of manifest.entries) {
      map.set(entry.id, entry);
    }
  }
  evidenceMapCache.set(cacheKey, map);
  return map;
}

/**
 * Load a tool by its slug (e.g. "zip-meta-map").
 * Mapping: slug → MarketIR file `data/tools/<slug>.json`
 */
export function getToolBySlug(slug) {
  return readJson(`data/tools/${slug}.json`);
}

/**
 * Get positioning copy (oneLiner, valueProps, webBlurb) for a tool, or null if absent.
 */
export function getPositioningData(slug) {
  const tool = getToolBySlug(slug);
  if (!tool) return null;
  const webMsg = (tool.messages || []).find((m) => m.channel === "web");
  return {
    oneLiner: tool.positioning?.oneLiner || null,
    valueProps: tool.positioning?.valueProps || [],
    webBlurb: webMsg?.text || null,
  };
}

/**
 * Get proven claims for a tool, with evidence entries resolved.
 * Returns { proven: [], aspirational: [], antiClaims: [] } or null.
 */
export function getProofData(slug) {
  const tool = getToolBySlug(slug);
  if (!tool) return null;

  const evidenceMap = loadEvidenceMap();

  const proven = [];
  const aspirational = [];

  for (const claim of tool.claims || []) {
    const resolved = {
      id: claim.id,
      statement: claim.statement,
      status: claim.status,
      notes: claim.notes || null,
      evidence: [],
    };

    if (claim.evidenceRefs) {
      for (const ref of claim.evidenceRefs) {
        const ev = evidenceMap.get(ref);
        if (ev) {
          resolved.evidence.push(ev);
        }
      }
    }

    if (claim.status === "proven") {
      proven.push(resolved);
    } else if (claim.status === "aspirational") {
      aspirational.push(resolved);
    }
  }

  return {
    proven,
    aspirational,
    antiClaims: tool.antiClaims || [],
  };
}

/**
 * Get the press block for a tool, or null if it has none.
 */
export function getPressData(slug) {
  const tool = getToolBySlug(slug);
  return tool?.press || null;
}

/**
 * Get all tool slugs that have a press block.
 * Returns [{ slug, tool }] — callers should filter by publicProof separately.
 */
export function getToolsWithPress() {
  const cacheKey = path.resolve(getDataDir(), "data/marketing.index.json");
  const cached = toolsWithPressCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const index = readJson("data/marketing.index.json");
  const results = [];
  if (index?.tools) {
    for (const { ref } of index.tools) {
      const slug = ref.replace("tools/", "").replace(".json", "");
      const tool = readJson(`data/${ref}`);
      if (tool?.press) {
        results.push({ slug, tool });
      }
    }
  }
  toolsWithPressCache.set(cacheKey, results);
  return results;
}
