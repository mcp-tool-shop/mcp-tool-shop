/**
 * Per-project release resolution helpers.
 *
 * `releases.json` is intentionally capped to the newest N releases across the
 * whole org for the global /releases/ feed. Tool detail pages (`/tools/<slug>/`)
 * must NOT treat "absent from the top-N recent feed" as "No releases".
 *
 * `attachLatestReleases` stores each repo's newest known release directly on
 * its project entry in `projects.json` during sync (case-insensitively on repo
 * name), while `resolveProjectLatestRelease` reads:
 *   1. `project.latestRelease` (attached during sync, survives the top-N cap)
 *   2. `releases.json` (live feed fallback, matched case-insensitively)
 *   3. `ecosystem.json` (`latest_release` / `releases > 0`, covers repos not
 *      pushed within the 90-day sync window or before the next sync run)
 */

/**
 * Parse ecosystem.json's compact `latest_release` string, e.g.
 * `"v2.1.3 (2026-10-25)"` or `"v2.1.3"`.
 */
export function parseEcosystemLatestRelease(entry, org = "mcp-tool-shop-org") {
  if (!entry || typeof entry.latest_release !== "string") return null;
  const trimmed = entry.latest_release.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^([^\s(]+)(?:\s*\((\d{4}-\d{2}-\d{2})\))?$/);
  if (!match) return null;
  const tag = match[1];
  const dateStr = match[2] ? `${match[2]}T00:00:00Z` : "";
  const repoSlug = entry.name || "";
  const baseUrl =
    typeof entry.url === "string" && entry.url.startsWith("https://")
      ? entry.url.replace(/\/+$/, "")
      : `https://github.com/${org}/${repoSlug}`;
  return {
    repo: repoSlug,
    tag,
    name: tag,
    publishedAt: dateStr,
    url: `${baseUrl}/releases/tag/${encodeURIComponent(tag)}`,
    prerelease: tag.includes("-"),
  };
}

/**
 * Compact per-project release summary stored on `project.latestRelease`.
 */
export function toProjectLatestRelease(rel) {
  if (!rel || !rel.tag) return null;
  return {
    tag: rel.tag,
    name: rel.name || rel.tag,
    publishedAt: rel.publishedAt || "",
    url: rel.url || "",
    prerelease: Boolean(rel.prerelease),
  };
}

/**
 * Attach `latestRelease` to every project in `projects` (mutating in place)
 * using the full uncapped `allReleases` list (sorted newest-first) with
 * fallback to previously stored `project.latestRelease` entries (for repos
 * outside the 90-day fetch window or skipped due to rate limiting).
 */
export function attachLatestReleases(projects, allReleases, previousProjects = []) {
  const newestByKey = new Map();
  for (const rel of allReleases || []) {
    if (!rel?.repo || !rel?.tag) continue;
    const key = rel.repo.toLowerCase();
    const existing = newestByKey.get(key);
    if (!existing || (rel.publishedAt || "").localeCompare(existing.publishedAt || "") > 0) {
      newestByKey.set(key, rel);
    }
  }

  const prevByKey = new Map();
  for (const prev of previousProjects || []) {
    if (prev?.repo && prev?.latestRelease?.tag) {
      prevByKey.set(prev.repo.toLowerCase(), prev.latestRelease);
    }
  }

  let attached = 0;
  for (const project of projects || []) {
    if (!project?.repo) continue;
    const key = project.repo.toLowerCase();
    const fresh = newestByKey.get(key);
    const chosen = fresh ? toProjectLatestRelease(fresh) : prevByKey.get(key) || null;
    if (chosen) {
      project.latestRelease = chosen;
      attached += 1;
    } else {
      delete project.latestRelease;
    }
  }
  return { attached };
}

/**
 * Resolve the latest release for a single tool detail page.
 */
export function resolveProjectLatestRelease(project, releases = [], ecosystem = null) {
  const repoKey = (project?.repo || "").toLowerCase();
  if (!repoKey) return null;

  const fromFeed = (releases || []).find(
    (r) => typeof r?.repo === "string" && r.repo.toLowerCase() === repoKey && r?.tag
  );
  const fromProject = project?.latestRelease?.tag ? project.latestRelease : null;

  if (fromFeed && fromProject) {
    return (fromFeed.publishedAt || "").localeCompare(fromProject.publishedAt || "") >= 0
      ? fromFeed
      : fromProject;
  }
  if (fromProject) return fromProject;
  if (fromFeed) return fromFeed;

  if (ecosystem && Array.isArray(ecosystem.repos)) {
    const ecoEntry = ecosystem.repos.find(
      (r) => typeof r?.name === "string" && r.name.toLowerCase() === repoKey
    );
    if (ecoEntry && (ecoEntry.releases > 0 || ecoEntry.latest_release)) {
      return parseEcosystemLatestRelease(ecoEntry);
    }
  }

  return null;
}
