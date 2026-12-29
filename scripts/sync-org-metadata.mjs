#!/usr/bin/env node

/**
 * Sync mcp-tool-shop-org repo metadata -> site/src/data/
 *
 * Data sources (in merge order):
 *   1. Registry  — canonical tool list + curated names/descriptions
 *   2. GitHub    — live signals (stars, language, updatedAt)
 *   3. Overrides — editorial polish (tagline, goodFor, screenshots)
 *   4. Ecosystem catalog — area, lane, verified install (wins over guessed installs)
 *
 * Outputs:
 *   projects.json   — all tools + org repos, merged
 *   org-stats.json  — aggregate numbers for homepage
 *   releases.json   — recent releases across the org (newest first)
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyEcosystem, loadEcosystem } from "./lib/ecosystem.mjs";
import { attachLatestReleases } from "./lib/project-releases.mjs";
import { describePrune, pruneLeftovers, retiredRepos } from "./lib/prune-leftovers.mjs";

export const RELEASE_FETCH_CONCURRENCY = 6;

/**
 * Run an async worker over `items` with bounded concurrency while preserving output order.
 * Stops scheduling new items once `shouldStop()` returns true.
 */
export async function mapWithConcurrency(items, concurrency, fn, { shouldStop } = {}) {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      if (shouldStop && shouldStop()) return;
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

const ORG = process.env.ORG || "mcp-tool-shop-org";
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
const MAX_RELEASES = 50;

const REPO_ROOT = process.cwd();
const DATA_DIR = path.join(REPO_ROOT, "site", "src", "data");
const OUT_PATH = path.join(DATA_DIR, "projects.json");
const STATS_PATH = path.join(DATA_DIR, "org-stats.json");
const RELEASES_PATH = path.join(DATA_DIR, "releases.json");
const OVERRIDES_PATH = path.join(DATA_DIR, "overrides.json");
const IGNORE_PATH = path.join(DATA_DIR, "automation.ignore.json");
const COLLECTIONS_PATH = path.join(DATA_DIR, "collections.json");
const GALLERY_PATH = path.join(DATA_DIR, "screenshot-gallery.json");
const SCREENSHOTS_DIR = path.join(process.cwd(), "site", "public", "screenshots");
const REGISTRY_PATH = path.join(DATA_DIR, "registry", "registry.json");
const ALIASES_PATH = path.join(DATA_DIR, "registry", "aliases.json");
const CLEANUP_PATH = path.join(DATA_DIR, "registry", "cleanup.json");
const META_PATH = path.join(DATA_DIR, "registry", "meta.json");

function readJson(p) {
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

let apiCalls = 0;
let rateLimited = false;

const MAX_RETRIES = 3;
const RETRY_BASE_MS = 1000;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryable(status) {
  return status === 429 || status === 500 || status === 502 || status === 503;
}

async function ghFetch(url) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "mcp-tool-shop-sync",
  };
  if (TOKEN) headers["Authorization"] = `Bearer ${TOKEN}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    apiCalls++;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });

    if (res.ok) return res;

    if (isRetryable(res.status) && attempt < MAX_RETRIES) {
      const delay = RETRY_BASE_MS * Math.pow(2, attempt);
      console.warn(`  Retrying ${url} (${res.status}) in ${delay}ms (attempt ${attempt + 1}/${MAX_RETRIES})`);
      await sleep(delay);
      continue;
    }

    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status} for ${url}\n${body}`);
  }
}

async function ghFetchOptional(url) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "mcp-tool-shop-sync",
  };
  if (TOKEN) headers["Authorization"] = `Bearer ${TOKEN}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    apiCalls++;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });

    if (res.ok) return res;
    if (res.status === 404) return null;
    if (res.status === 403) {
      rateLimited = true;
      console.warn(`Rate limited at ${apiCalls} API calls, skipping remaining release fetches`);
      return null;
    }

    if (isRetryable(res.status) && attempt < MAX_RETRIES) {
      const delay = RETRY_BASE_MS * Math.pow(2, attempt);
      console.warn(`  Retrying ${url} (${res.status}) in ${delay}ms (attempt ${attempt + 1}/${MAX_RETRIES})`);
      await sleep(delay);
      continue;
    }

    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status} for ${url}\n${body}`);
  }
  return null;
}

async function listOrgRepos(org) {
  const all = [];
  let page = 1;
  while (true) {
    const url = `https://api.github.com/orgs/${org}/repos?per_page=100&page=${page}&type=public&sort=updated`;
    const res = await ghFetch(url);
    const chunk = await res.json();
    all.push(...chunk);
    if (chunk.length < 100) break;
    page++;
  }
  return all;
}

async function fetchRepoReleases(fullName) {
  const url = `https://api.github.com/repos/${fullName}/releases?per_page=5`;
  const res = await ghFetchOptional(url);
  if (!res) return [];
  return await res.json();
}

// ---------------------------------------------------------------------------
// Registry loading
// ---------------------------------------------------------------------------

/**
 * Load registry tools and return { tools: Map<id, registryTool>, schemaVersion: string }.
 * Returns empty tools map if registry.json doesn't exist (graceful degradation).
 */
function loadRegistry() {
  const data = readJson(REGISTRY_PATH);
  if (!data || !Array.isArray(data.tools)) {
    console.warn("Registry not found or invalid — falling back to GitHub-only mode");
    return { tools: new Map(), schemaVersion: null };
  }
  const map = new Map();
  for (const tool of data.tools) {
    map.set(tool.id, tool);
  }
  const schemaVersion = data.schema_version || null;
  console.log(`Loaded registry: ${map.size} tools (schema v${schemaVersion})`);
  return { tools: map, schemaVersion };
}

/**
 * Load aliases.json — maps registry IDs to actual org repo names.
 * Handles case mismatches (e.g. claim-ledger -> ClaimLedger).
 */
function loadAliases() {
  const data = readJson(ALIASES_PATH);
  if (!data || typeof data !== "object") return new Map();
  const map = new Map();
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("$")) continue; // skip $comment etc.
    map.set(key, value);
  }
  if (map.size > 0) console.log(`Loaded ${map.size} registry aliases`);
  return map;
}

/**
 * Extract the org repo name from a registry tool.
 * Registry tools store repo as full URL; we extract the last path segment.
 * Aliases override the URL-derived name when present.
 */
function registryRepoName(tool, aliases = new Map()) {
  // Alias wins — explicit human mapping
  if (aliases.has(tool.id)) return aliases.get(tool.id);

  if (!tool.repo) return tool.id;
  try {
    const url = new URL(tool.repo);
    const segments = url.pathname.split("/").filter(Boolean);
    return segments[segments.length - 1] || tool.id;
  } catch {
    return tool.id;
  }
}

// ---------------------------------------------------------------------------
// Project building
// ---------------------------------------------------------------------------

/** Build a project entry from registry + GitHub + override sources */
function buildProject({ registryTool, ghRepo, override, registered, aliases, isArchived }) {
  // 1. Start with registry data (if registered)
  const base = {
    name: "",
    repo: "",
    description: "",
    tags: [],
    featured: false,
    stars: 0,
    language: "",
    updatedAt: "",
    registered,
    unlisted: !registered, // unregistered repos default to unlisted
    deprecated: false,
  };

  if (registryTool) {
    base.name = registryTool.name || formatName(registryTool.id);
    base.repo = registryRepoName(registryTool, aliases);
    base.description = registryTool.description || "";
    base.tags = registryTool.tags || [];
    if (registryTool.ecosystem) base.ecosystem = registryTool.ecosystem;
    // Registry deprecated flag
    if (registryTool.deprecated === true) base.deprecated = true;
  }

  // GitHub archived → deprecated
  if (isArchived) base.deprecated = true;

  // 2. Overlay GitHub live signals
  if (ghRepo) {
    if (!base.repo) base.repo = ghRepo.name;
    if (!base.name) base.name = formatName(ghRepo.name);
    // GitHub description fills in only if registry didn't provide one
    if (!base.description) base.description = ghRepo.description || "";
    // Tags: registry tags win; if none, fall back to GitHub topics
    if (base.tags.length === 0) base.tags = ghRepo.topics || [];
    // Live signals always come from GitHub
    base.stars = ghRepo.stargazers_count ?? 0;
    base.language = ghRepo.language || "";
    base.updatedAt = ghRepo.pushed_at || ghRepo.updated_at || "";
  }

  // 3. Overlay editorial overrides (overrides always win — except computed flags)
  if (override) {
    for (const [key, value] of Object.entries(override)) {
      if (value === undefined) continue;
      // deprecated is computed, not editorial — never allow overrides to clear it
      if (key === "deprecated") continue;
      // registered is computed from registry presence — never override
      if (key === "registered") continue;
      base[key] = value;
    }
  }

  // Ensure unlisted is false if override explicitly set it
  // (override can force-show an unregistered repo)
  if (override && override.unlisted === false) {
    base.unlisted = false;
  }

  // Re-assert computed deprecated after overrides
  // (archived repos and registry-deprecated tools stay deprecated regardless)
  if (isArchived || (registryTool && registryTool.deprecated === true)) {
    base.deprecated = true;
  }

  return base;
}

// Segments that read as acronyms or brand tokens when a repo has no registry name.
const NAME_TOKENS = {
  ai: "AI", mcp: "MCP", xrpl: "XRPL", rpg: "RPG", os: "OS", db: "DB", gpu: "GPU", fx: "FX",
  ir: "IR", ue5: "UE5", "2d": "2D", "3d": "3D", npm: "npm", vscode: "VS Code", codecomfy: "CodeComfy",
  runforge: "RunForge", websketch: "WebSketch", comfyui: "ComfyUI", tts: "TTS", llm: "LLM", cli: "CLI",
};

function formatName(slug) {
  return slug
    .split("-")
    .map((w) => {
      const key = w.toLowerCase();
      if (NAME_TOKENS[key]) return NAME_TOKENS[key];
      // Preserve deliberate mixed case (LeaseGate, ClaimLedger) instead of flattening it.
      if (/[a-z][A-Z]/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(" ");
}

function toRelease(release, repoName) {
  return {
    repo: repoName,
    toolName: formatName(repoName),
    tag: release.tag_name || "",
    name: release.name || release.tag_name || "",
    body: summarizeBody(release.body || ""),
    publishedAt: release.published_at || "",
    url: release.html_url || "",
    prerelease: release.prerelease || false,
  };
}

const LIST_MARKER = /^(\s*)([-*•]|\d+[.)])\s+/;

function stripMarkdown(s) {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links -> link text
    .replace(/\*\*([^*]+)\*\*/g, "$1") // bold
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1") // inline code
    .replace(/\*\*/g, "") // emphasis markers orphaned by paragraph splits
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract the first few plain-text bullet points from a release body.
 *
 * Release bodies are markdown with soft-wrapped paragraphs, so the unit of
 * extraction is the block (paragraph or list item), not the line. Headings,
 * blockquotes, HTML, tables, code fences and rules are dropped; emphasis and
 * links are flattened to text.
 */
function summarizeBody(body) {
  if (!body) return [];
  const bullets = [];
  const blocks = body.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  let inFence = false;

  const push = (text) => {
    let t = stripMarkdown(text);
    if (!t) return;
    if (t.toLowerCase().includes("full changelog")) return;
    if (/^https?:\/\/\S+$/.test(t)) return; // bare URLs
    if (t.length > 220) t = t.slice(0, 217).replace(/\s+\S*$/, "") + "…";
    bullets.push(t);
  };

  for (const block of blocks) {
    if (bullets.length >= 5) break;
    const lines = block.split("\n").filter((l) => l.trim());
    if (lines.length === 0) continue;

    // Code fences can span blank lines; track them across blocks.
    if (lines.some((l) => l.trim().startsWith("```"))) {
      const fenceCount = lines.filter((l) => l.trim().startsWith("```")).length;
      if (fenceCount % 2 === 1) inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const first = lines[0].trim();
    if (/^(#|>|<|\||!\[)/.test(first)) continue; // heading, quote, HTML, table, image
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(first)) continue; // horizontal rule

    if (LIST_MARKER.test(first)) {
      // A list: each marker starts an item; indented lines continue the previous one.
      let current = "";
      for (const line of lines) {
        if (LIST_MARKER.test(line)) {
          if (current) push(current);
          if (bullets.length >= 5) break;
          current = line.replace(LIST_MARKER, "");
        } else {
          current += " " + line.trim();
        }
      }
      if (current && bullets.length < 5) push(current);
    } else {
      // A paragraph: soft-wrapped lines are one sentence group.
      push(lines.map((l) => l.trim()).join(" "));
    }
  }
  return bullets.slice(0, 5);
}

function stableSort(projects) {
  return projects.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (a.stars !== b.stars) return b.stars - a.stars;
    return a.name.localeCompare(b.name);
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Remove a screenshot from the working tree and from git's index. The invariant
 * suite compares against the index, because the index is what gets served.
 */
function removeScreenshot(file) {
  // The name comes from hand-edited JSON: accept a plain file name only.
  if (!/^[\w-][\w.-]*$/.test(file)) return;
  const abs = path.join(SCREENSHOTS_DIR, file);
  try {
    execFileSync("git", ["rm", "-q", "-f", "--ignore-unmatch", "--", abs], {
      cwd: process.cwd(),
      stdio: "ignore",
    });
  } catch {
    // Not a git checkout, or git is unavailable: removing the file is enough.
  }
  fs.rmSync(abs, { force: true });
}

async function main() {
  const overrides = readJson(OVERRIDES_PATH) || {};
  const ignoreList = new Set(readJson(IGNORE_PATH) || []);
  const { tools: registry, schemaVersion: registrySchemaVersion } = loadRegistry();
  const aliases = loadAliases();

  // Fetch all org repos from GitHub
  console.log(`Fetching repos from ${ORG}...`);
  const repos = await listOrgRepos(ORG);
  const active = repos.filter((r) => !r.archived);
  console.log(`Found ${active.length} active public repos (${repos.length} total)`);

  // Build repo lookups
  const repoByName = new Map();
  const archivedRepos = new Set();
  for (const repo of active) {
    repoByName.set(repo.name, repo);
  }
  for (const repo of repos) {
    if (repo.archived) archivedRepos.add(repo.name);
  }

  // Track which org repos get claimed by registry tools
  const claimedRepos = new Set();
  const projects = [];
  const warnings = [];

  // Structured cleanup data for upstream hygiene
  const cleanupArchived = [];
  const cleanupMissing = [];
  const cleanupAliases = [];

  // Collect alias entries for cleanup
  for (const [registryId, repoName] of aliases) {
    cleanupAliases.push({
      registryId,
      repoName,
      reason: "case-mismatch or rename",
    });
  }

  // --- Phase 1: Registry tools (registered: true) ---
  for (const [id, tool] of registry) {
    const repoName = registryRepoName(tool, aliases);

    // Skip ignored repos
    if (ignoreList.has(repoName) || ignoreList.has(id)) continue;

    const ghRepo = repoByName.get(repoName);
    if (!ghRepo) {
      if (archivedRepos.has(repoName)) {
        warnings.push(`Registry tool "${id}" → repo "${repoName}" is archived`);
        cleanupArchived.push({
          registryId: id,
          repoName,
          repo: tool.repo || "",
          action: "remove or mark deprecated in registry",
        });
      } else {
        warnings.push(`Registry tool "${id}" has no matching org repo "${repoName}"`);
        cleanupMissing.push({
          registryId: id,
          repoName,
          repo: tool.repo || "",
          action: "verify repo exists or remove from registry",
        });
      }
    } else {
      claimedRepos.add(repoName);
    }

    projects.push(
      buildProject({
        registryTool: tool,
        ghRepo: ghRepo || null,
        override: overrides[repoName] || overrides[id] || null,
        registered: true,
        aliases,
        isArchived: archivedRepos.has(repoName),
      })
    );
  }

  // --- Phase 2: Orphan org repos (registered: false) ---
  for (const repo of active) {
    if (claimedRepos.has(repo.name)) continue;
    if (ignoreList.has(repo.name)) continue;

    projects.push(
      buildProject({
        registryTool: null,
        ghRepo: repo,
        override: overrides[repo.name] || null,
        registered: false,
        aliases,
        isArchived: false,
      })
    );
  }

  const sorted = stableSort(projects);

  try {
    const ecosystem = loadEcosystem(DATA_DIR);
    const report = applyEcosystem(sorted, ecosystem);
    console.log(
      `Ecosystem catalog: ${report.applied}/${report.catalogued} classified, ` +
        `${report.installsSet} installs set, ${report.installsCleared} stranger/guessed installs cleared`
    );
  } catch (err) {
    console.log(`Ecosystem catalog not applied: ${err.message}`);
  }

  const previousProjects = readJson(OUT_PATH) || [];

  // Summary counts
  const registeredCount = sorted.filter((p) => p.registered).length;
  const unlistedCount = sorted.filter((p) => p.unlisted).length;
  const orphanCount = sorted.filter((p) => !p.registered).length;

  // Fetch releases — only for repos active in the last 90 days
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);
  const recentRepos = active.filter((r) => new Date(r.pushed_at || 0) > cutoff);

  console.log(
    `\nFetching releases for ${recentRepos.length} recently active repos (concurrency ${RELEASE_FETCH_CONCURRENCY})...`
  );
  const perRepoReleases = await mapWithConcurrency(
    recentRepos,
    RELEASE_FETCH_CONCURRENCY,
    async (repo) => {
      if (rateLimited) return [];
      const releases = await fetchRepoReleases(repo.full_name);
      return releases.map((rel) => toRelease(rel, repo.name));
    },
    { shouldStop: () => rateLimited }
  );
  const allReleases = perRepoReleases.flat().filter(Boolean);

  allReleases.sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""));
  const capped = allReleases.slice(0, MAX_RELEASES);

  // Attach per-project latestRelease before writing projects.json so tool pages
  // keep their latest release even after newer org releases push them past MAX_RELEASES.
  const { attached } = attachLatestReleases(sorted, allReleases, previousProjects);

  writeJson(OUT_PATH, sorted);

  // A repository that was archived or skipped is no longer a project. Drop what
  // it left in the hand-kept files, so its leftovers cannot fail the invariant
  // suite and stop every later refresh.
  const pruned = pruneLeftovers({
    overrides,
    collections: readJson(COLLECTIONS_PATH) || [],
    gallery: readJson(GALLERY_PATH),
    projects: sorted,
    retired: retiredRepos({ projects: sorted, archivedRepos, ignoredRepos: ignoreList }),
  });
  if (pruned.changed) {
    if (pruned.report.overrides.length) writeJson(OVERRIDES_PATH, pruned.overrides);
    if (pruned.report.collections.length) writeJson(COLLECTIONS_PATH, pruned.collections);
    if (pruned.report.gallery.length) writeJson(GALLERY_PATH, pruned.gallery);
    for (const file of pruned.report.screenshots) removeScreenshot(file);
    console.log(`Pruned leftovers of retired repositories: ${describePrune(pruned.report)}`);
  }
  console.log(
    `Wrote ${sorted.length} projects to ${OUT_PATH} ` +
    `(${registeredCount} registered, ${orphanCount} org-only, ${unlistedCount} unlisted, ${attached} with latestRelease)`
  );

  if (warnings.length > 0) {
    console.log(`\nRegistry warnings (${warnings.length}):`);
    for (const w of warnings) console.log(`  ⚠ ${w}`);
  }

  writeJson(RELEASES_PATH, capped);
  console.log(`Wrote ${capped.length} releases to ${RELEASES_PATH}`);

  // Aggregate stats + registry health
  const totalStars = sorted.reduce((sum, p) => sum + p.stars, 0);
  const languages = [...new Set(sorted.map((p) => p.language).filter(Boolean))];

  // Classify warnings
  const registryArchivedCount = warnings.filter((w) => w.includes("is archived")).length;
  const registryMissingCount = warnings.filter((w) => w.includes("has no matching org repo")).length;

  const currentStats = readJson(STATS_PATH) || {};
  const newRefreshedAt = new Date().toISOString();

  const stats = {
    repoCount: sorted.length,
    registeredCount,
    totalStars,
    languages,
    recentReleases: capped.length,
    updatedAt: currentStats.updatedAt || newRefreshedAt, // Keep old time by default
    registryHealth: {
      registryToolCount: registry.size,
      registeredInProjects: registeredCount,
      orgOnlyRepos: orphanCount,
      registryArchived: registryArchivedCount,
      registryMissing: registryMissingCount,
      ignoredRepos: ignoreList.size,
      aliasCount: aliases.size,
      warnings: warnings.length,
    },
  };

  // Check if content changed (ignoring updatedAt)
  const contentChanged = JSON.stringify({ ...stats, updatedAt: "" }) !== JSON.stringify({ ...currentStats, updatedAt: "" });

  if (contentChanged) {
    stats.updatedAt = newRefreshedAt;
    writeJson(STATS_PATH, stats);
    console.log(`Wrote org stats to ${STATS_PATH}`);
  } else {
    console.log(`Org stats unchanged, skipping write to ${STATS_PATH}`);
  }

  // --- Cleanup artifact ---
  const cleanup = {
    generatedAt: new Date().toISOString(),
    archived: cleanupArchived,
    missing: cleanupMissing,
    aliases: cleanupAliases,
    totalIssues: cleanupArchived.length + cleanupMissing.length,
  };

  writeJson(CLEANUP_PATH, cleanup);
  console.log(
    `Wrote cleanup queue to ${CLEANUP_PATH} ` +
    `(${cleanupArchived.length} archived, ${cleanupMissing.length} missing, ${cleanupAliases.length} aliases)`
  );

  // --- Registry meta (footer nutrition facts) ---
  const previousMeta = readJson(META_PATH) || {};
  const meta = {
    schemaVersion: registrySchemaVersion || previousMeta.schemaVersion || null,
    registryRef: "main",
    registryTag: null,
    lastSyncAt: new Date().toISOString(),
    // Preserve cleanup issue URL from previous run (updated by cleanup-issue script)
    cleanupIssueNumber: previousMeta.cleanupIssueNumber || null,
    cleanupIssueUrl: previousMeta.cleanupIssueUrl || null,
  };

  writeJson(META_PATH, meta);
  console.log(`Wrote registry meta to ${META_PATH}`);

  // --- Registry health report ---
  console.log("\n--- Registry Health Report ---");
  console.log(`  Registry tools:      ${registry.size}`);
  console.log(`  Registered projects: ${registeredCount}`);
  console.log(`  Org-only repos:      ${orphanCount}`);
  console.log(`  Registry→archived:   ${registryArchivedCount}`);
  console.log(`  Registry→missing:    ${registryMissingCount}`);
  console.log(`  Aliases applied:     ${aliases.size}`);
  console.log(`  Ignored repos:       ${ignoreList.size}`);
  console.log(`  Total warnings:      ${warnings.length}`);
  console.log(`  Total API calls:     ${apiCalls}`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
