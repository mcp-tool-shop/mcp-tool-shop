import projects from '../data/projects.json';
import collections from '../data/collections.json';
import releases from '../data/releases.json';
import stats from '../data/org-stats.json';
import ecosystem from '../data/ecosystem.json';
import { kindLabel, relativeDate, PATH_QUESTIONS } from './labels';
import { releaseEcosystem } from './stack-builder.mjs';
import { getPositioningData } from './marketir/loader.mjs';
import { safeHref, safeHttpUrl } from './safe-url.mjs';

export interface WorkbenchTool {
  repo?: string;
  name: string;
  description?: string;
  kind?: string;
  kindText?: string;
  stability?: string;
  install?: string | null;
  latestTag?: string | null;
  docsUrl?: string;
  goodFor?: string[];
  notFor?: string[];
}

export interface WorkbenchPath {
  id: string;
  title: string;
  question: string;
  starters: string[];
}

export type CompactReleaseEntry = [
  href: string,
  toolName: string,
  tag: string,
  date: string,
  eco: string,
  isExternal: 0 | 1,
];

export type CompactAreaItem = [
  repo: string,
  stability: string,
  desc: string,
  lang: string,
];

export interface CompactAreaEntry {
  t: string;
  d: string;
  c: number;
  i: CompactAreaItem[];
}

export interface HomeInteractivePayload {
  paths: WorkbenchPath[];
  tools: Record<string, WorkbenchTool>;
  initialStack: string[];
  releases: CompactReleaseEntry[];
  areas: Record<string, CompactAreaEntry>;
}

const FEATURED_ORDER = [
  'tool-compass',
  'comfy-headless',
  'backpropagate',
  'mcp-voice-soundboard',
  'ollama-intern-mcp',
  'shipcheck',
];

const NUMBER_WORDS = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
];

const PATH_SHORT_TITLES: Record<string, string> = {
  'a-mcp-servers': 'MCP Servers',
  'b-ai-agents': 'AI Agents',
  'c-game-tooling': 'Game Tooling',
  'd-verification': 'Verification',
  'e-local-ai': 'Local AI Workflows',
};

export function buildHomeCatalog() {
  const all = projects as any[];
  const byRepo = new Map(all.map((p: any) => [p.repo, p]));

  const rank = (p: any) => {
    const i = FEATURED_ORDER.indexOf(p.repo);
    return i === -1 ? 99 : i;
  };
  const featured = all
    .filter((p: any) => p.featured && !p.deprecated)
    .sort((a: any, b: any) => rank(a) - rank(b))
    .slice(0, 6);

  const catalogRepos = ((ecosystem as any).repos || []) as any[];
  const installable =
    catalogRepos.filter((r: any) => r.install).length ||
    all.filter((p: any) => p.install && !p.deprecated).length;
  const classified = (ecosystem as any).counts?.catalogued ?? (stats as any).repoCount;

  const allReleases = releases as any[];
  const ninetyDaysAgo = Date.now() - 90 * 86400000;
  const recentCount = allReleases.filter(
    (r: any) => new Date(r.publishedAt).getTime() > ninetyDaysAgo,
  ).length;
  const releases90 =
    recentCount === allReleases.length && allReleases.length >= 50
      ? `${allReleases.length}+`
      : String(recentCount);

  const enrichedReleases = allReleases.map((rel: any) => {
    const proj = byRepo.get(rel.repo);
    const safeExternalRel = safeHttpUrl(rel.url);
    return {
      ...rel,
      eco: releaseEcosystem(proj),
      href: byRepo.has(rel.repo) ? `/tools/${rel.repo}/` : safeExternalRel,
      isExternal: !byRepo.has(rel.repo),
    };
  });
  const npmReleaseCount = enrichedReleases.filter((r) => r.eco === 'npm').length;
  const pypiReleaseCount = enrichedReleases.filter((r) => r.eco === 'pypi').length;

  const catalogArea = new Map(((ecosystem as any).areas || []).map((a: any) => [a.id, a]));
  const areas = (collections as any[])
    .map((c: any) => {
      const cat: any = catalogArea.get(c.id);
      return {
        ...c,
        count: cat?.count ?? c.repos.length,
        description: cat?.description || c.description,
        items: c.repos.map((r: string) => byRepo.get(r)).filter(Boolean),
      };
    })
    .filter((c: any) => c.items.length > 0);
  const areaCount = ((ecosystem as any).areas || []).length || areas.length;
  const areaWord = NUMBER_WORDS[areaCount] ?? String(areaCount);

  const workbenchPaths: WorkbenchPath[] = ((ecosystem as any).paths || [])
    .map((p: any) => ({
      id: p.id,
      title: PATH_SHORT_TITLES[p.id] || p.title,
      question: PATH_QUESTIONS[p.id] || p.title,
      starters: (p.starters || []).filter((n: string) => byRepo.has(n)),
    }))
    .filter((p: WorkbenchPath) => p.starters.length > 0);

  const workbenchPathRepos = new Set<string>();
  for (const path of workbenchPaths) {
    for (const r of path.starters) workbenchPathRepos.add(r);
  }

  // Unified compact catalog map for every interactive surface on the homepage.
  // Area-only / featured-only tools keep only fields required by stack-builder
  // and lazy area rendering (name, kind, install) so names & install commands
  // are never duplicated across datasets.
  const workbenchToolsByRepo: Record<string, WorkbenchTool> = {};
  function registerTool(proj: any) {
    if (!proj || !proj.repo || workbenchToolsByRepo[proj.repo]) return;
    const compact: WorkbenchTool = {
      name: proj.name || proj.repo,
    };
    if (proj.kind) compact.kind = proj.kind;
    if (proj.install) compact.install = proj.install;

    if (workbenchPathRepos.has(proj.repo)) {
      const marketir = getPositioningData(proj.repo);
      const desc =
        marketir?.webBlurb || marketir?.oneLiner || proj.tagline || proj.description || '';
      if (desc) compact.description = desc;
      const kText = kindLabel(proj.kind);
      if (kText) compact.kindText = kText;
      if (proj.stability) compact.stability = proj.stability;
      if (proj.latestRelease?.tag) compact.latestTag = proj.latestRelease.tag;
      const docs = safeHref(proj.docs, { allowRelative: true });
      if (docs && docs !== `/tools/${proj.repo}/`) compact.docsUrl = docs;
      if (Array.isArray(proj.goodFor) && proj.goodFor[0]) compact.goodFor = [proj.goodFor[0]];
      if (Array.isArray(proj.notFor) && proj.notFor[0]) compact.notFor = [proj.notFor[0]];
    }

    workbenchToolsByRepo[proj.repo] = compact;
  }

  for (const p of featured) registerTool(p);
  for (const path of workbenchPaths) {
    for (const r of path.starters) registerTool(byRepo.get(r));
  }
  for (const area of areas) {
    for (const p of area.items) registerTool(p);
  }

  const initialStack = ['tool-compass', 'ollama-intern-mcp'].filter((r) =>
    Boolean(workbenchToolsByRepo[r]),
  );

  const interactivePayload: HomeInteractivePayload = {
    paths: workbenchPaths,
    tools: workbenchToolsByRepo,
    initialStack,
    releases: enrichedReleases.map((rel: any): CompactReleaseEntry => [
      rel.href || '',
      rel.toolName || '',
      rel.tag || '',
      relativeDate(rel.publishedAt),
      rel.eco || 'other',
      rel.isExternal ? 1 : 0,
    ]),
    areas: Object.fromEntries(
      areas.slice(1).map((area: any): [string, CompactAreaEntry] => [
        area.id,
        {
          t: area.title,
          d: area.description || '',
          c: area.count,
          i: area.items.map((p: any): CompactAreaItem => [
            p.repo,
            p.stability || '',
            p.tagline || p.description || '',
            p.language || 'Source',
          ]),
        },
      ]),
    ),
  };

  return {
    featured,
    classified,
    installable,
    releases90,
    enrichedReleases,
    npmReleaseCount,
    pypiReleaseCount,
    areas,
    areaWord,
    workbenchPaths,
    workbenchToolsByRepo,
    initialStack,
    interactivePayload,
  };
}
