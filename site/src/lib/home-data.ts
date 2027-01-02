import type { HomeInteractivePayload, WorkbenchTool } from './home-catalog';

export type NormalizedWorkbenchTool = WorkbenchTool & {
  repo: string;
  docsUrl: string;
};

export interface NormalizedHomeInteractivePayload extends Omit<HomeInteractivePayload, 'tools'> {
  tools: Record<string, NormalizedWorkbenchTool>;
}

let cachedPromise: Promise<NormalizedHomeInteractivePayload> | null = null;

export function loadHomeInteractiveData(): Promise<NormalizedHomeInteractivePayload> {
  if (!cachedPromise) {
    cachedPromise = fetch('/data/home-interactive.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HomeInteractivePayload>;
      })
      .then((raw) => {
        const tools: Record<string, NormalizedWorkbenchTool> = {};
        const srcTools = raw?.tools || {};
        for (const key of Object.keys(srcTools)) {
          const t = srcTools[key];
          if (!t) continue;
          tools[key] = {
            ...t,
            repo: t.repo || key,
            docsUrl: t.docsUrl || `/tools/${key}/`,
          };
        }
        return {
          paths: Array.isArray(raw?.paths) ? raw.paths : [],
          tools,
          initialStack: Array.isArray(raw?.initialStack) ? raw.initialStack : [],
          releases: Array.isArray(raw?.releases) ? raw.releases : [],
          areas: raw?.areas && typeof raw.areas === 'object' ? raw.areas : {},
        };
      })
      .catch((err) => {
        cachedPromise = null;
        throw err;
      });
  }
  return cachedPromise;
}
