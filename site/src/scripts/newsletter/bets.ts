import { h, announceFor } from './shared';

/* 6. Place your bets — the reader's odds against the house's */
type Bets = { first?: Record<string, number>; after?: Record<string, number> };
const betMem: Record<string, Bets> = {};                 // fallback when localStorage is blocked

export default function bets(root: HTMLElement, p: any) {
  const claims: { id: string; text: string; house?: number; why?: string }[] = p.claims ?? [];
  const key = `nw-bets-${p.id ?? 'issue'}`;
  const load = (): Bets => { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? betMem[key] ?? {}; } catch { return betMem[key] ?? {}; } };
  const save = (s: Bets, notify = true) => { betMem[key] = s; try { localStorage.setItem(key, JSON.stringify(s)); } catch {} if (notify) window.dispatchEvent(new CustomEvent('nw-bets', { detail: key })); };
  const draft: Record<string, number> = {};
  let peek = false;
  const bar = (label: string, v: number, cls: string) => h('div', { class: 'nw-bet-ctl' }, h('span', {}, label), h('span', { class: 'track' }, h('i', { class: cls, style: `width:${v}%` })), h('span', { class: 'val' }, v + '%'));
  function place() {
    const s = load(); const locked = !!s.first;
    const rows = claims.map(c => {
      const v = locked ? s.first![c.id] ?? 50 : (draft[c.id] ??= 50);
      const out = h('span', { class: 'val' }, v + '%');
      const inp = h('input', {
        type: 'range',
        min: 0,
        max: 100,
        step: 5,
        value: v,
        'aria-label': c.text,
        oninput: (e: Event) => { draft[c.id] = +(e.target as HTMLInputElement).value; out.textContent = draft[c.id] + '%'; },
        onchange: (e: Event) => { announceFor(root, `Your odds for ${c.text}: ${+(e.target as HTMLInputElement).value}%.`); },
      }) as HTMLInputElement;
      inp.disabled = locked;
      return h('div', { class: 'nw-bet' }, h('div', { class: 'nw-bet-text' }, c.text), h('div', { class: 'nw-bet-ctl' }, h('span', {}, 'your odds'), inp, out));
    });
    const restoreTo = root.contains(document.activeElement);
    const lockBtn = h('button', { type: 'button', class: 'nw-btn primary', onclick: () => { save({ first: { ...draft } }); announceFor(root, 'Your bets are locked in.'); } }, 'Lock in my bets');
    const resetBtn = h('button', { type: 'button', class: 'nw-btn', onclick: () => { save({}); announceFor(root, 'Bets reset.'); } }, 'Start over');
    root.replaceChildren(...rows, h('div', { class: 'nw-row', style: 'margin:.75rem 0 0' },
      locked ? h('span', { class: 'nw-badge ok' }, 'LOCKED IN') : lockBtn,
      locked ? h('span', { class: 'nw-stat' }, 'The house shows its odds at the bottom of the issue.') : null,
      locked ? resetBtn : null,
    ));
    if (restoreTo) {
      if (locked) resetBtn.focus();
      else (root.querySelector('input[type="range"]') as HTMLElement | null)?.focus();
    }
  }
  function reveal() {
    const restoreTo = root.contains(document.activeElement);
    const s = load(); const first = s.first;
    if (!first && !peek) {
      const peekBtn = h('button', { type: 'button', class: 'nw-btn', onclick: () => { peek = true; reveal(); announceFor(root, 'Showing house odds without your bets.'); } }, 'Show me the house odds anyway');
      root.replaceChildren(
        h('p', { class: 'nw-stat' }, 'You have not placed your bets. The first widget in this issue takes thirty seconds, and the comparison only means something if you commit before you look.'),
        h('div', { class: 'nw-row', style: 'margin:.75rem 0 0' }, peekBtn));
      if (restoreTo) peekBtn.focus();
      return;
    }
    const after: Record<string, number> = { ...(first ?? {}), ...(s.after ?? {}) };
    const summary = h('div', { class: 'nw-row', style: 'margin:.75rem 0 0' });
    const sum = () => {
      if (!first) { summary.replaceChildren(h('span', { class: 'nw-stat' }, 'House odds only. Bet first next time.')); return; }
      const house = (c: any) => Math.round((c.house ?? .5) * 100);
      const gap = claims.reduce((a, c) => a + Math.abs((first[c.id] ?? 50) - house(c)), 0) / claims.length;
      const moved = claims.reduce((a, c) => a + Math.abs((after[c.id] ?? 50) - (first[c.id] ?? 50)), 0) / claims.length;
      const far = claims.reduce((a, c) => (Math.abs((after[c.id] ?? 50) - house(c)) > Math.abs((after[a.id] ?? 50) - house(a)) ? c : a), claims[0]);
      summary.replaceChildren(
        h('span', { class: 'nw-stat' }, 'you started ', h('b', {}, gap.toFixed(0) + ' pts'), ' from the house'),
        h('span', { class: 'nw-stat' }, 'reading moved you ', h('b', {}, moved.toFixed(0) + ' pts')),
        h('span', { class: 'nw-stat' }, 'we disagree most on #', h('b', {}, String(claims.indexOf(far) + 1))),
      );
    };
    const rows = claims.map((c, i) => {
      const kids: any[] = [h('div', { class: 'nw-bet-text' }, `${i + 1}. ${c.text}`)];
      if (first) kids.push(bar('you, before', first[c.id] ?? 50, 'you'));
      kids.push(bar('the house', Math.round((c.house ?? .5) * 100), 'house'));
      if (first) {
        const out = h('span', { class: 'val' }, (after[c.id] ?? 50) + '%');
        kids.push(h('div', { class: 'nw-bet-ctl' }, h('span', {}, 'you, now'), h('input', {
          type: 'range',
          min: 0,
          max: 100,
          step: 5,
          value: after[c.id] ?? 50,
          'aria-label': `Your odds now: ${c.text}`,
          oninput: (e: Event) => { after[c.id] = +(e.target as HTMLInputElement).value; out.textContent = after[c.id] + '%'; save({ first, after }, false); sum(); },
          onchange: (e: Event) => { announceFor(root, `Updated your odds for ${c.text} to ${+(e.target as HTMLInputElement).value}%.`); },
        }), out));
      }
      if (c.why) kids.push(h('div', { class: 'nw-reveal' }, c.why));
      return h('div', { class: 'nw-bet' }, ...kids);
    });
    root.replaceChildren(...rows, summary); sum();
    if (restoreTo) {
      const nextFocus = (root.querySelector('input[type="range"], .nw-bet') as HTMLElement | null);
      if (nextFocus) {
        if (nextFocus.tagName !== 'INPUT') nextFocus.setAttribute('tabindex', '-1');
        nextFocus.focus();
      }
    }
  }
  const render = p.mode === 'reveal' ? reveal : place;
  window.addEventListener('nw-bets', (e: Event) => { if ((e as CustomEvent).detail === key) render(); });
  render();
}
