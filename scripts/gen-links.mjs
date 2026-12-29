#!/usr/bin/env node

/**
 * Link Registry Generator
 *
 * Generates a canonical link registry from MarketIR campaigns and tools.
 * Each link gets a stable short ID, target URL, and UTM parameters.
 *
 * Output:
 *   - site/src/data/links.json     (consumed by downstream generators)
 *   - site/public/links.json       (publicly accessible)
 *
 * Usage:
 *   node scripts/gen-links.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertContainedPath,
  assertSafeSlug,
  resolveContainedRelativePath,
} from "./lib/sanitize.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const DATA_DIR = path.join(SITE, "src", "data", "marketir");
const OVERRIDES_PATH = path.join(SITE, "src", "data", "overrides.json");
const OUT_DATA = path.join(SITE, "src", "data", "links.json");
const OUT_PUBLIC = path.join(SITE, "public", "links.json");

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/** zip-meta-map → zmm, brain-dev → bd */
function abbreviate(slug) {
  return slug.split("-").map((w) => w[0]).join("");
}

/** Channel → default target URL pattern */
function targetForChannel(channel, slug) {
  const toolPage = `https://mcptoolshop.com/tools/${slug}/`;
  const repo = `https://github.com/mcp-tool-shop-org/${slug}`;
  switch (channel) {
    case "readme":
      return repo;
    case "presskit":
      return `https://mcptoolshop.com/presskit/${slug}/`;
    default:
      return toolPage;
  }
}

/** Campaign ID → short campaign slug for UTM */
function campaignSlug(campaignId) {
  // "camp.zip-meta-map.launch" → "zmm-launch"
  if (
    typeof campaignId !== "string" ||
    !campaignId ||
    campaignId.includes("..") ||
    campaignId.includes("/") ||
    campaignId.includes("\\") ||
    campaignId.includes("\0") ||
    campaignId.includes(":")
  ) {
    throw new Error(`Invalid campaign id: ${JSON.stringify(campaignId)}`);
  }
  const parts = campaignId.replace(/^camp\./, "").split(".");
  const tool = parts.slice(0, -1).join("-");
  const suffix = parts[parts.length - 1];
  return `${abbreviate(tool)}-${suffix}`;
}

/**
 * Validate and resolve a MarketIR campaign ref strictly under `<dataRoot>`.
 */
export function resolveCampaignRefPath(dataRoot, ref) {
  return resolveContainedRelativePath(dataRoot, ref, { label: "campaign ref" });
}

/**
 * Validate a MarketIR message channel identifier before embedding it in go-link IDs/paths.
 */
export function validateMessageChannel(channel) {
  return assertSafeSlug(channel, { label: "message channel" });
}

// ─── Load data ────────────────────────────────────────────────────────────────

function main() {
const marketirDataRoot = path.join(DATA_DIR, "data");
const overrides = readJson(OVERRIDES_PATH);
if (!overrides) {
  console.error("Failed to load overrides.json");
  process.exit(1);
}

const snapshot = readJson(path.join(DATA_DIR, "marketir.snapshot.json"));
const index = readJson(path.join(marketirDataRoot, "marketing.index.json"));

const enabledSlugs = Object.entries(overrides)
  .filter(([, v]) => v?.publicProof === true)
  .map(([k]) => assertSafeSlug(k, { label: "overrides.json key" }));

if (enabledSlugs.length === 0) {
  console.log("No tools with publicProof enabled. Nothing to generate.");
  return;
}

// Build campaign → messageRef lookup
const campaignMap = new Map(); // messageRef → { campaignId, campaignSlug }
if (index?.campaigns) {
  for (const { ref } of index.campaigns) {
    const campPath = resolveCampaignRefPath(marketirDataRoot, ref);
    const camp = readJson(campPath);
    if (!camp) continue;
    const cSlug = assertSafeSlug(campaignSlug(camp.id), { label: "campaign slug" });
    for (const phase of camp.phases || []) {
      for (const mRef of phase.messageRefs || []) {
        campaignMap.set(mRef, { campaignId: camp.id, campaignSlug: cSlug });
      }
    }
  }
}

// ─── Detect abbreviation collisions ──────────────────────────────────────────

const abbrevMap = new Map(); // abbrev → [slugs]
for (const slug of enabledSlugs) {
  const abbrev = abbreviate(slug);
  if (!abbrevMap.has(abbrev)) abbrevMap.set(abbrev, []);
  abbrevMap.get(abbrev).push(slug);
}

function prefix(slug) {
  const abbrev = abbreviate(slug);
  // If collision, use full slug instead of abbreviation
  return abbrevMap.get(abbrev).length > 1 ? slug : abbrev;
}

// ─── Generate links ──────────────────────────────────────────────────────────

const links = [];
const generatedAt = snapshot?.fetchedAt || new Date().toISOString();

console.log(`Generating link registry for: ${enabledSlugs.join(", ")}\n`);

const toolsDir = path.join(DATA_DIR, "data", "tools");
for (const slug of enabledSlugs) {
  const toolPath = assertContainedPath(toolsDir, path.join(toolsDir, `${slug}.json`), {
    label: `MarketIR tool path for "${slug}"`,
  });
  const tool = readJson(toolPath);
  if (!tool) {
    console.warn(`  ⚠ No MarketIR data for ${slug}, skipping.`);
    continue;
  }

  const override = overrides[slug];
  const pfx = prefix(slug);

  // Per-message links
  for (const msg of tool.messages || []) {
    const channel = validateMessageChannel(msg.channel);
    const linkId = assertSafeSlug(`${pfx}-${channel}`, { label: "link id" });
    const campInfo = campaignMap.get(msg.id);
    links.push({
      id: linkId,
      slug,
      target: targetForChannel(channel, slug),
      utm: {
        source: "mcptoolshop",
        medium: channel,
        campaign: campInfo?.campaignSlug || pfx,
        content: msg.id,
      },
      channel,
      toolRef: tool.id,
      campaignRef: campInfo?.campaignId || null,
      messageRef: msg.id,
    });
  }

  // CTA links (always generated)
  links.push({
    id: `${pfx}-github`,
    slug,
    target: `https://github.com/mcp-tool-shop-org/${slug}`,
    utm: { source: "mcptoolshop", medium: "cta", campaign: pfx, content: "github" },
    channel: "cta",
    toolRef: tool.id,
    campaignRef: null,
    messageRef: null,
  });

  links.push({
    id: `${pfx}-toolpage`,
    slug,
    target: `https://mcptoolshop.com/tools/${slug}/`,
    utm: { source: "mcptoolshop", medium: "cta", campaign: pfx, content: "toolpage" },
    channel: "cta",
    toolRef: tool.id,
    campaignRef: null,
    messageRef: null,
  });

  // Package manager CTA (conditional)
  const install = override?.install || "";
  if (install.startsWith("pip ") || install.startsWith("pipx ")) {
    links.push({
      id: `${pfx}-pypi`,
      slug,
      target: `https://pypi.org/project/${slug}/`,
      utm: { source: "mcptoolshop", medium: "cta", campaign: pfx, content: "pypi" },
      channel: "cta",
      toolRef: tool.id,
      campaignRef: null,
      messageRef: null,
    });
  }
  if (install.startsWith("npm ") || install.startsWith("npx ")) {
    const pkg = install.split(/\s+/).pop(); // last word is package name
    links.push({
      id: `${pfx}-npm`,
      slug,
      target: `https://www.npmjs.com/package/${pkg}`,
      utm: { source: "mcptoolshop", medium: "cta", campaign: pfx, content: "npm" },
      channel: "cta",
      toolRef: tool.id,
      campaignRef: null,
      messageRef: null,
    });
  }

  console.log(`  ${slug}: ${links.filter((l) => l.slug === slug).length} links`);
}

// Sort for determinism
links.sort((a, b) => a.id.localeCompare(b.id));

const registry = { generatedAt, links };
const text = JSON.stringify(registry, null, 2) + "\n";

// Write to both locations
const outDataPath = assertContainedPath(path.join(SITE, "src", "data"), OUT_DATA, {
  label: "links.json data output",
});
fs.mkdirSync(path.dirname(outDataPath), { recursive: true });
fs.writeFileSync(outDataPath, text, "utf8");
console.log(`\n  wrote site/src/data/links.json`);

const outPublicPath = assertContainedPath(path.join(SITE, "public"), OUT_PUBLIC, {
  label: "links.json public output",
});
fs.mkdirSync(path.dirname(outPublicPath), { recursive: true });
fs.writeFileSync(outPublicPath, text, "utf8");
console.log(`  wrote site/public/links.json`);

console.log(`\nDone. ${links.length} link(s) registered.`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main();
}
