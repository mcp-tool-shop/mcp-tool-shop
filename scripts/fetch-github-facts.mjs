#!/usr/bin/env node

/**
 * GitHub Facts Collector
 *
 * Fetches public GitHub datapoints for tools with publicProof: true.
 * Best-effort: missing permissions or API errors produce errors[] entries
 * in the output, never crash the build.
 *
 * Output: site/src/data/github-facts/<slug>.json
 *
 * Usage:
 *   node scripts/fetch-github-facts.mjs
 *
 * Environment:
 *   GITHUB_TOKEN — optional, for authenticated requests (higher rate limit)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fail } from "./lib/errors.mjs";
import { assertContainedPath, assertSafeSlug } from "./lib/sanitize.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "site");
const OVERRIDES_PATH = path.join(SITE, "src", "data", "overrides.json");
const OUTPUT_DIR = path.join(SITE, "src", "data", "github-facts");
const ORG = "mcp-tool-shop-org";
const TOKEN = process.env.GITHUB_TOKEN || "";
export const FETCH_CONCURRENCY = 5;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Parse the last page number from a GitHub REST `Link` response header.
 * Returns null if no `rel="last"` link is present.
 * @param {string | null} linkHeader
 * @returns {number | null}
 */
export function parseLastPageFromLink(linkHeader) {
  if (!linkHeader || typeof linkHeader !== "string") return null;
  const match = linkHeader.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
  if (!match) return null;
  const page = Number.parseInt(match[1], 10);
  return Number.isFinite(page) && page >= 0 ? page : null;
}

/**
 * Select the latest published, non-draft, non-prerelease release from a
 * newest-first GitHub releases array.
 * @param {Array<object>} releases
 * @returns {object | null}
 */
export function pickLatestRelease(releases) {
  if (!Array.isArray(releases)) return null;
  const rel = releases.find((r) => r && !r.draft && !r.prerelease);
  if (!rel) return null;
  return {
    tag: rel.tag_name,
    name: rel.name || rel.tag_name,
    publishedAt: rel.published_at,
    url: rel.html_url,
  };
}

/**
 * Run an async worker over `items` with bounded concurrency while preserving output order.
 */
export async function mapWithConcurrency(items, concurrency, fn) {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await fn(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

async function ghApiWithMeta(endpoint, { token = TOKEN, fetchImpl = fetch } = {}) {
  const url = `https://api.github.com/${endpoint}`;
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers["Authorization"] = `token ${token}`;

  const res = await fetchImpl(url, { headers });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText}`);
  }
  return {
    data: await res.json(),
    link: res.headers?.get?.("link") || null,
  };
}

async function ghApiSafe(endpoint, label, opts = {}) {
  try {
    const { data, link } = await ghApiWithMeta(endpoint, opts);
    return { data, link, error: null };
  } catch (err) {
    return { data: null, link: null, error: `${label}: ${err.message}` };
  }
}

/**
 * Collect public GitHub facts for a single tool slug.
 * Avoids redundant REST queries (uses Link header on pulls?per_page=1 instead of
 * search/issues, derives latestRelease from releases?per_page=20 instead of
 * calling /releases/latest separately) and skips traffic/views when unauthenticated
 * to prevent expected 403s and stay under unauthenticated rate limits.
 *
 * @param {string} slug
 * @param {{ org?: string, token?: string, fetchImpl?: typeof fetch, now?: number }} opts
 * @returns {Promise<object>}
 */
export async function collectToolFacts(
  slug,
  { org = ORG, token = TOKEN, fetchImpl = fetch, now = Date.now() } = {}
) {
  assertSafeSlug(slug, { label: "github-facts slug" });
  const apiOpts = { token, fetchImpl };
  const errors = [];
  const facts = {
    slug,
    repo: `${org}/${slug}`,
    fetchedAt: new Date(now).toISOString(),
  };

  // Dispatch all independent REST endpoint requests concurrently.
  const [repo, prs, health, releases, traffic] = await Promise.all([
    // 1. Repo metadata
    ghApiSafe(`repos/${org}/${slug}`, "repo", apiOpts),
    // 2. Open PRs count via Link header on per_page=1 (avoids separate search/issues call)
    ghApiSafe(`repos/${org}/${slug}/pulls?state=open&per_page=1`, "pulls", apiOpts),
    // 3. Community health
    ghApiSafe(`repos/${org}/${slug}/community/profile`, "community", apiOpts),
    // 4. Recent releases (last 90 days + derives latestRelease without a second call)
    ghApiSafe(`repos/${org}/${slug}/releases?per_page=20`, "releases", apiOpts),
    // 5. Traffic (requires push access — skip when unauthenticated to avoid expected 403s)
    token
      ? ghApiSafe(`repos/${org}/${slug}/traffic/views`, "traffic", apiOpts)
      : Promise.resolve(null),
  ]);

  if (repo.data) {
    facts.stars = repo.data.stargazers_count;
    facts.forks = repo.data.forks_count;
    facts.watchers = repo.data.subscribers_count;
    facts.openIssues = repo.data.open_issues_count;
    facts.pushedAt = repo.data.pushed_at;
    facts.defaultBranch = repo.data.default_branch;
    facts.license = repo.data.license?.spdx_id || null;
    facts.archived = repo.data.archived;
  } else {
    errors.push(repo.error);
  }

  if (prs.data !== null) {
    const lastPage = parseLastPageFromLink(prs.link);
    facts.openPRs = lastPage !== null ? lastPage : prs.data.length;
  } else {
    errors.push(prs.error);
  }

  if (health.data) {
    facts.communityHealth = {
      score: health.data.health_percentage,
      files: {
        readme: health.data.files?.readme != null,
        license: health.data.files?.license != null,
        contributing: health.data.files?.contributing != null,
        codeOfConduct: health.data.files?.code_of_conduct != null,
        security: health.data.files?.security != null,
      },
    };
  } else {
    errors.push(health.error);
  }

  if (releases.data) {
    const cutoff = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
    const recent = releases.data.filter((r) => r.published_at >= cutoff);
    facts.releasesLast90d = recent.length;

    let latest = pickLatestRelease(releases.data);
    // Fallback only if >=20 releases exist and none of the first 20 is a stable release
    if (!latest && releases.data.length >= 20) {
      const release = await ghApiSafe(`repos/${org}/${slug}/releases/latest`, "release", apiOpts);
      if (release.data) {
        latest = {
          tag: release.data.tag_name,
          name: release.data.name || release.data.tag_name,
          publishedAt: release.data.published_at,
          url: release.data.html_url,
        };
      } else if (!release.error.includes("404")) {
        errors.push(release.error);
      }
    }
    facts.latestRelease = latest;
  } else {
    facts.latestRelease = null;
    errors.push(releases.error);
  }

  if (traffic) {
    if (traffic.data) {
      facts.traffic = {
        views14d: traffic.data.count,
        uniques14d: traffic.data.uniques,
      };
    } else {
      facts.traffic = null;
      // Don't report 403 as an error — token may lack push access
      if (!traffic.error.includes("403")) {
        errors.push(traffic.error);
      }
    }
  } else {
    facts.traffic = null;
  }

  facts.errors = errors;
  return facts;
}

async function main() {
  const overrides = readJson(OVERRIDES_PATH);
  if (!overrides) {
    fail("MKT.DATA.MISSING", "overrides.json not found or invalid JSON", {
      fix: "Run `node scripts/sync-org-metadata.mjs` to generate it.",
      path: OVERRIDES_PATH,
    });
  }

  const enabledSlugs = Object.entries(overrides)
    .filter(([, v]) => v?.publicProof === true)
    .map(([k]) => assertSafeSlug(k, { label: "overrides.json key" }));

  if (enabledSlugs.length === 0) {
    console.log("No tools with publicProof enabled. Nothing to fetch.");
    return;
  }

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  console.log(
    `Fetching GitHub facts (concurrency ${FETCH_CONCURRENCY}) for: ${enabledSlugs.join(", ")}\n`
  );

  const results = await mapWithConcurrency(enabledSlugs, FETCH_CONCURRENCY, async (slug) => {
    const facts = await collectToolFacts(slug, { org: ORG, token: TOKEN });
    const outPath = assertContainedPath(OUTPUT_DIR, path.join(OUTPUT_DIR, `${slug}.json`), {
      label: `github-facts output for "${slug}"`,
    });
    fs.writeFileSync(outPath, JSON.stringify(facts, null, 2) + "\n", "utf8");
    return { slug, facts };
  });

  for (const { slug, facts } of results) {
    const status = facts.errors.length > 0 ? `(${facts.errors.length} warning(s))` : "(clean)";
    console.log(`  wrote github-facts/${slug}.json ${status}`);
    for (const err of facts.errors) {
      console.warn(`    ⚠ ${err}`);
    }
  }

  console.log("\nDone.");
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
