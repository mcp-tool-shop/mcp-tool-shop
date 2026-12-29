/**
 * Indexed catalog lookup helpers for O(1) static build access.
 *
 * Replaces repeated O(N) `.find()` and `.filter()` scans across generated
 * tool, review, press, and proof routes with prebuilt Maps.
 */

import { parseEcosystemLatestRelease } from '../../../scripts/lib/project-releases.mjs';

/**
 * Index an array of objects by exact `repo` property. First occurrence wins.
 */
export function indexFirstByRepo(items = []) {
  const map = new Map();
  for (const item of items) {
    if (typeof item?.repo === 'string' && item.repo && !map.has(item.repo)) {
      map.set(item.repo, item);
    }
  }
  return map;
}

/**
 * Index an array of objects by lowercase `repo` property. First occurrence wins.
 */
export function indexFirstByRepoLower(items = [], predicate) {
  const map = new Map();
  for (const item of items) {
    if (typeof item?.repo !== 'string' || !item.repo) continue;
    if (predicate && !predicate(item)) continue;
    const key = item.repo.toLowerCase();
    if (!map.has(key)) {
      map.set(key, item);
    }
  }
  return map;
}

/**
 * Build a tag -> sorted project index array inverted index.
 */
export function buildTagIndex(projects = []) {
  const map = new Map();
  for (let i = 0; i < projects.length; i++) {
    const tags = projects[i]?.tags;
    if (!Array.isArray(tags)) continue;
    for (const tag of tags) {
      if (typeof tag !== 'string' || !tag) continue;
      let list = map.get(tag);
      if (!list) {
        list = [];
        map.set(tag, list);
      }
      if (list[list.length - 1] !== i) {
        list.push(i);
      }
    }
  }
  return map;
}

/**
 * Build all catalog lookup Maps in a single pass per source array.
 */
export function createCatalogIndex(input = {}) {
  const projects = input.projects || [];
  const projectByRepo = new Map();
  const projectIndexByRepo = new Map();

  for (let i = 0; i < projects.length; i++) {
    const p = projects[i];
    if (typeof p?.repo === 'string' && p.repo && !projectByRepo.has(p.repo)) {
      projectByRepo.set(p.repo, p);
      projectIndexByRepo.set(p.repo, i);
    }
  }

  const ecosystemByNameLower = new Map();
  if (input.ecosystem && Array.isArray(input.ecosystem.repos)) {
    for (const entry of input.ecosystem.repos) {
      if (typeof entry?.name !== 'string' || !entry.name) continue;
      const key = entry.name.toLowerCase();
      if (!ecosystemByNameLower.has(key)) {
        ecosystemByNameLower.set(key, entry);
      }
    }
  }

  return {
    projects,
    projectByRepo,
    proofByRepo: indexFirstByRepo(input.proofs || []),
    releaseByRepo: indexFirstByRepo(input.releases || []),
    releaseByRepoLower: indexFirstByRepoLower(input.releases || [], (r) => Boolean(r?.tag)),
    ecosystemByNameLower,
    tagToIndices: buildTagIndex(projects),
    projectIndexByRepo,
  };
}

/**
 * O(1) indexed equivalent of `resolveProjectLatestRelease`.
 */
export function resolveLatestReleaseIndexed(project, index) {
  const repoKey = (project?.repo || '').toLowerCase();
  if (!repoKey) return null;

  const fromFeed = index.releaseByRepoLower.get(repoKey) || null;
  const fromProject = project?.latestRelease?.tag ? project.latestRelease : null;

  if (fromFeed && fromProject) {
    return (fromFeed.publishedAt || '').localeCompare(fromProject.publishedAt || '') >= 0
      ? fromFeed
      : fromProject;
  }
  if (fromProject) return fromProject;
  if (fromFeed) return fromFeed;

  const ecoEntry = index.ecosystemByNameLower.get(repoKey);
  if (ecoEntry && ((ecoEntry.releases ?? 0) > 0 || ecoEntry.latest_release)) {
    return parseEcosystemLatestRelease(ecoEntry);
  }

  return null;
}

/**
 * Find up to `limit` related projects sharing at least one tag, preserving
 * original `projects` array order via the prebuilt inverted tag index.
 */
export function findRelatedByTagIndex(project, index, limit = 3) {
  const tags = project?.tags;
  if (!Array.isArray(tags) || tags.length === 0 || limit <= 0) return [];

  const matched = new Set();
  for (const tag of tags) {
    const indices = index.tagToIndices.get(tag);
    if (!indices) continue;
    for (const idx of indices) {
      if (index.projects[idx]?.repo !== project.repo) {
        matched.add(idx);
      }
    }
  }

  if (matched.size === 0) return [];
  const sorted = [...matched].sort((a, b) => a - b);
  const results = [];
  for (let i = 0; i < sorted.length && results.length < limit; i++) {
    results.push(index.projects[sorted[i]]);
  }
  return results;
}
