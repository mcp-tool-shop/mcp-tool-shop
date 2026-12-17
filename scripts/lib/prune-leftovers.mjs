/**
 * Drop what a retired repository leaves behind in the hand-kept site data.
 *
 * When a repository is archived or put on the skip list, the sync stops
 * listing it. Its override, its place in a collection and its screenshot stay
 * behind. The invariant suite fails on them, and Daily Refresh then fails every
 * day until someone removes them by hand. That froze the site three times in
 * the autumn of 2026 (from 2026-09-18, 2026-10-02 and 2026-11-14).
 *
 * Only a repository known to be retired is pruned: archived on GitHub, or on
 * automation.ignore.json. A key that matches no repository at all is left for
 * the invariant suite to report. It is more likely a typo, a rename or a
 * deletion, and a person should look at those.
 */

/** The registry repository keeps its override although it is on the skip list. */
export const KEPT_OVERRIDES = new Set(["mcp-tool-registry"]);

const fileName = (p) => String(p).split("/").pop();

/**
 * Repositories that left the catalog on purpose: archived or skipped, and no
 * longer a project. An archived registry tool stays a (deprecated) project, so
 * it is not retired.
 */
export function retiredRepos({ projects, archivedRepos, ignoredRepos }) {
  const listed = new Set((projects || []).map((p) => p.repo));
  const retired = new Set();
  for (const name of [...(archivedRepos || []), ...(ignoredRepos || [])]) {
    if (!listed.has(name)) retired.add(name);
  }
  return retired;
}

/**
 * Pure: returns new copies of the three data files with the retired
 * repositories removed, the screenshot files that nothing references any more,
 * and a report of what was dropped. Inputs are not modified.
 */
export function pruneLeftovers({ overrides, collections, gallery, projects, retired }) {
  const report = { overrides: [], collections: [], gallery: [], screenshots: [] };
  const candidates = new Set();

  const nextOverrides = {};
  for (const [repo, entry] of Object.entries(overrides || {})) {
    if (retired.has(repo) && !KEPT_OVERRIDES.has(repo)) {
      report.overrides.push(repo);
      if (entry && entry.screenshot) candidates.add(fileName(entry.screenshot));
    } else {
      nextOverrides[repo] = entry;
    }
  }

  const nextCollections = (collections || []).map((col) => {
    const repos = col.repos || [];
    const kept = repos.filter((repo) => !retired.has(repo));
    for (const repo of repos) {
      if (retired.has(repo)) report.collections.push(`${col.id} -> ${repo}`);
    }
    return kept.length === repos.length ? col : { ...col, repos: kept };
  });

  let nextGallery = gallery;
  if (gallery && Array.isArray(gallery.items)) {
    const items = gallery.items.filter((item) => !retired.has(item.slug));
    for (const item of gallery.items) {
      if (retired.has(item.slug)) {
        report.gallery.push(item.slug);
        if (item.path) candidates.add(fileName(item.path));
      }
    }
    if (items.length !== gallery.items.length) nextGallery = { ...gallery, items };
  }

  // A screenshot goes only when no remaining project or override still uses it.
  const stillUsed = new Set();
  for (const p of projects || []) {
    if (p.screenshot) stillUsed.add(fileName(p.screenshot));
  }
  for (const entry of Object.values(nextOverrides)) {
    if (entry && entry.screenshot) stillUsed.add(fileName(entry.screenshot));
  }
  report.screenshots = [...candidates].filter((f) => !stillUsed.has(f)).sort();

  const changed =
    report.overrides.length +
      report.collections.length +
      report.gallery.length +
      report.screenshots.length >
    0;

  return {
    overrides: nextOverrides,
    collections: nextCollections,
    gallery: nextGallery,
    report,
    changed,
  };
}

/** One line for the sync log, or null when nothing was dropped. */
export function describePrune(report) {
  const parts = [];
  if (report.overrides.length) parts.push(`overrides: ${report.overrides.join(", ")}`);
  if (report.collections.length) parts.push(`collections: ${report.collections.join(", ")}`);
  if (report.gallery.length) parts.push(`gallery: ${report.gallery.join(", ")}`);
  if (report.screenshots.length) parts.push(`screenshots: ${report.screenshots.join(", ")}`);
  return parts.length ? parts.join("; ") : null;
}
