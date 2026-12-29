export interface ProjectLike {
  repo: string;
  tags?: string[];
  latestRelease?: ReleaseLike;
  [key: string]: any;
}

export interface ReleaseLike {
  repo?: string;
  tag?: string;
  name?: string;
  publishedAt?: string;
  url?: string;
  prerelease?: boolean;
  [key: string]: any;
}

export interface EcosystemRepoLike {
  name?: string;
  releases?: number;
  latest_release?: string;
  url?: string;
  [key: string]: any;
}

export interface CatalogIndex {
  projects: ProjectLike[];
  projectByRepo: Map<string, ProjectLike>;
  proofByRepo: Map<string, any>;
  releaseByRepo: Map<string, ReleaseLike>;
  releaseByRepoLower: Map<string, ReleaseLike>;
  ecosystemByNameLower: Map<string, EcosystemRepoLike>;
  tagToIndices: Map<string, number[]>;
  projectIndexByRepo: Map<string, number>;
}

export function indexFirstByRepo<T extends { repo?: string }>(items?: T[]): Map<string, T>;

export function indexFirstByRepoLower<T extends { repo?: string }>(
  items?: T[],
  predicate?: (item: T) => boolean,
): Map<string, T>;

export function buildTagIndex(projects?: ProjectLike[]): Map<string, number[]>;

export function createCatalogIndex(input?: {
  projects?: ProjectLike[];
  proofs?: any[];
  releases?: ReleaseLike[];
  ecosystem?: { repos?: EcosystemRepoLike[] } | null;
}): CatalogIndex;

export function resolveLatestReleaseIndexed(
  project: ProjectLike | null | undefined,
  index: Pick<CatalogIndex, 'releaseByRepoLower' | 'ecosystemByNameLower'>,
): ReleaseLike | null;

export function findRelatedByTagIndex(
  project: ProjectLike,
  index: Pick<CatalogIndex, 'projects' | 'tagToIndices'>,
  limit?: number,
): ProjectLike[];
