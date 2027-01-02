import { loadHomeInteractiveData } from '../lib/home-data';
import type { CompactAreaEntry, CompactReleaseEntry, WorkbenchTool } from '../lib/home-catalog';
import { safeHref } from '../lib/safe-url.mjs';

function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

function initHomeInteractiveSections() {
  // 1. Recent Releases filter & expand toggle (lazy fetch from /data/home-interactive.json)
  const relGroup = document.getElementById('release-filter-group');
  const relGrid = document.getElementById('release-grid');
  const relExpandBtn = document.getElementById('release-expand-btn') as HTMLButtonElement | null;
  const relLive = document.getElementById('release-live-status');
  let relFilter = 'all';
  let relExpanded = false;
  let relRequestSeq = 0;

  function buildReleaseChip(entry: CompactReleaseEntry) {
    const [href, name, tag, date, eco, isExt] = entry;
    const a = mk('a', 'release-chip');
    const safe = safeHref(href, { allowRelative: true });
    if (safe) a.href = safe;
    a.setAttribute('data-rel-eco', eco || 'other');
    if (isExt) a.rel = 'noopener';
    a.appendChild(mk('span', 'release-chip-name', name));
    a.appendChild(mk('span', 'release-chip-tag', tag));
    a.appendChild(mk('span', 'release-chip-date', date));
    return a;
  }

  async function updateReleases() {
    if (!relGrid) return;
    const reqId = ++relRequestSeq;
    let data: CompactReleaseEntry[];
    try {
      const payload = await loadHomeInteractiveData();
      data = payload.releases;
    } catch {
      if (relLive) relLive.textContent = 'Unable to load releases right now.';
      return;
    }
    if (reqId !== relRequestSeq) return;
    const matching =
      relFilter === 'all' ? data : data.filter((r) => (r[4] || 'other') === relFilter);
    const visibleCount = relExpanded ? matching.length : Math.min(6, matching.length);
    relGrid.replaceChildren(...matching.slice(0, visibleCount).map(buildReleaseChip));
    if (relExpandBtn) {
      if (matching.length <= 6) {
        relExpandBtn.hidden = true;
      } else {
        relExpandBtn.hidden = false;
        relExpandBtn.setAttribute('aria-expanded', relExpanded ? 'true' : 'false');
        relExpandBtn.textContent = relExpanded ? 'Show fewer' : `Show all ${matching.length}`;
      }
    }
    if (relLive) {
      relLive.textContent = `Showing ${visibleCount} of ${matching.length} matching releases.`;
    }
  }

  if (relGroup) {
    const group = relGroup;
    group.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const btn = target?.closest('[data-rel-filter]');
      if (!btn) return;
      relFilter = btn.getAttribute('data-rel-filter') || 'all';
      relExpanded = false;
      group.querySelectorAll('[data-rel-filter]').forEach((b) => {
        const active = b.getAttribute('data-rel-filter') === relFilter;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      void updateReleases();
    });
  }

  if (relExpandBtn) {
    relExpandBtn.addEventListener('click', () => {
      relExpanded = !relExpanded;
      void updateReleases();
    });
  }

  // 2. What We Build — 8 Studio Areas roving-tabindex tablist (lazy panel rendering)
  const areaTablist = document.getElementById('area-tablist');
  const areaPanel = document.getElementById('area-panel');
  const areaCache = new Map<string, Node[]>();
  let areaRequestSeq = 0;

  if (areaPanel) {
    const initId = areaPanel.getAttribute('data-area-id');
    if (initId) {
      areaCache.set(initId, Array.from(areaPanel.childNodes));
    }
  }

  function buildAreaNodes(
    areaId: string,
    area: CompactAreaEntry,
    tools: Record<string, WorkbenchTool>,
  ): Node[] {
    const head = mk('div', 'area-panel-head');
    const headText = document.createElement('div');
    headText.appendChild(mk('h3', '', area.t));
    headText.appendChild(mk('p', 'area-desc', area.d));
    head.appendChild(headText);
    const viewAll = mk('a', 'see-all', `View all ${area.c} in ${area.t} \u2192`);
    viewAll.href = `/tools/?area=${encodeURIComponent(areaId)}`;
    head.appendChild(viewAll);

    const ul = mk('ul', 'area-inline-grid');
    for (const item of area.i || []) {
      const [repo, stability, desc, lang] = item;
      const tool = tools[repo];
      const name = tool?.name || repo;
      const install = tool?.install || '';
      const li = mk('li', 'area-inline-item');
      const top = mk('div', 'area-inline-top');
      const title = mk('a', 'area-inline-title', name);
      title.href = `/tools/${encodeURIComponent(repo)}/`;
      top.appendChild(title);
      if (stability) top.appendChild(mk('span', `badge badge-${stability}`, stability));
      li.appendChild(top);
      li.appendChild(mk('p', 'area-inline-desc', desc));
      const foot = mk('div', 'area-inline-foot');
      if (install) {
        foot.appendChild(mk('code', 'area-inline-cmd', install));
      } else {
        foot.appendChild(mk('span', 'area-inline-lang', lang || 'Source'));
      }
      const toggle = mk('button', 'wb-stack-toggle', '+ Add to Stack');
      toggle.type = 'button';
      toggle.setAttribute('data-stack-toggle', repo);
      toggle.setAttribute('data-stack-name', name);
      toggle.setAttribute('aria-pressed', 'false');
      toggle.setAttribute('aria-label', `Add to stack: ${name}`);
      foot.appendChild(toggle);
      li.appendChild(foot);
      ul.appendChild(li);
    }
    return [head, ul];
  }

  async function selectAreaTab(tab: Element) {
    const areaId = tab.getAttribute('data-area-id');
    if (!areaId || !areaTablist || !areaPanel) return;
    areaTablist.querySelectorAll('[role="tab"]').forEach((t) => {
      const active = t.getAttribute('data-area-id') === areaId;
      t.setAttribute('aria-selected', active ? 'true' : 'false');
      t.setAttribute('tabindex', active ? '0' : '-1');
      t.classList.toggle('is-active', active);
    });
    if (areaPanel.getAttribute('data-area-id') === areaId) return;

    const reqId = ++areaRequestSeq;
    let nodes = areaCache.get(areaId);
    if (!nodes) {
      let payload;
      try {
        payload = await loadHomeInteractiveData();
      } catch {
        return;
      }
      if (reqId !== areaRequestSeq) return;
      const area = payload.areas[areaId];
      if (!area) return;
      nodes = buildAreaNodes(areaId, area, payload.tools);
      areaCache.set(areaId, nodes);
    }
    if (reqId !== areaRequestSeq) return;
    areaPanel.setAttribute('data-area-id', areaId);
    areaPanel.setAttribute('aria-labelledby', `area-tab-${areaId}`);
    areaPanel.replaceChildren(...nodes);
    document.dispatchEvent(new CustomEvent('mcpt-sync-panel', { detail: { panel: areaPanel } }));
  }

  if (areaTablist) {
    const tablist = areaTablist;
    tablist.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      const tab = target?.closest('[role="tab"]');
      if (tab) void selectAreaTab(tab);
    });
    tablist.addEventListener('keydown', (e) => {
      const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
      const idx = document.activeElement instanceof HTMLElement ? tabs.indexOf(document.activeElement) : -1;
      if (idx === -1) return;
      let next = idx;
      if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      else return;
      e.preventDefault();
      tabs[next].focus();
      void selectAreaTab(tabs[next]);
    });
  }
}

initHomeInteractiveSections();
