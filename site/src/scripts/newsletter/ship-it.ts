import { h, cssVar, pct, nextId, announceFor } from './shared';

/* 7. Ship it — more tickets, same lottery (the Red Queen shelf) */
export default function shipIt(root: HTMLElement, p: any) {
  // Toy model, one assumption: players' hours are fixed, so the number of games that find an
  // audience each year does not grow when the shelf does. A title's odds divide by the field's leverage.
  const base: number = p.gamesPerDecade ?? 4, shelf: number = p.shelfPerYear ?? 20000;
  const tiers: { key: string; label: string; p: number }[] = p.tiers ?? [];
  const pAny = tiers.reduce((a, t) => a + t.p, 0);
  let you = 1, field = 1;
  const odds = (y: number, f: number) => 1 - Math.pow(1 - Math.min(1, pAny / f), Math.round(base * y));
  const baseline = odds(1, 1);
  const stat = h('div', { class: 'nw-row' });
  const strip = h('div', { class: 'nw-shelf' });
  const story = h('div', { class: 'nw-reveal', style: 'min-height:2.6em' }, 'Set the two sliders, then play a decade.');
  const mk = (label: string, val: number, on: (v: number) => void) => {
    const id = nextId('ship');
    const out = h('span', {}, val + '×');
    return h('div', { class: 'nw-ctl' }, h('label', { for: id }, label, ' ', out), h('input', {
      id,
      type: 'range',
      min: 1,
      max: 10,
      step: 1,
      value: val,
      'aria-label': label,
      oninput: (e: Event) => { const v = +(e.target as HTMLInputElement).value; out.textContent = v + '×'; on(v); paint(); },
      onchange: (e: Event) => {
        const v = +(e.target as HTMLInputElement).value;
        const o = odds(you, field);
        const d = o - baseline;
        const verdict = d > 0.03 ? 'ahead' : d < -0.03 ? 'behind' : 'running in place';
        announceFor(root, `${label} ${v}x: ${pct(o)} odds of finding an audience, ${verdict}.`);
      },
    }));
  };
  function paint() {
    const o = odds(you, field); const d = o - baseline;
    const b = d > 0.03 ? ['ok', 'AHEAD'] : d < -0.03 ? ['bad', 'BEHIND'] : ['warn', 'RUNNING IN PLACE'];
    stat.replaceChildren(
      h('span', { class: 'nw-stat' }, 'you ship ', h('b', {}, String(Math.round(base * you))), ' games a decade'),
      h('span', { class: 'nw-stat' }, 'the shelf takes ', h('b', {}, Math.round(shelf * field).toLocaleString('en-US')), ' a year'),
      h('span', { class: 'nw-stat' }, 'odds one of yours finds an audience ', h('b', {}, pct(o))),
      h('span', { class: `nw-badge ${b[0]}` }, b[1]),
    );
  }
  function play() {
    const games: string[] = [];
    for (let g = 0; g < Math.round(base * you); g++) {
      let r = Math.random(), tier = '';
      for (const t of tiers) { const q = Math.min(1, t.p / field); if (r < q) { tier = t.key; break; } r -= q; }
      games.push(tier);
    }
    const found = games.filter(Boolean).length;
    strip.replaceChildren(...games.map(g => {
      const lbl = tiers.find(t => t.key === g)?.label ?? 'sank without a trace';
      const glyph = g === 'hit' ? '★' : g === 'mid' ? '•' : '×';
      return h('div', { class: `nw-game ${g}`, title: lbl, role: 'img', 'aria-label': lbl }, glyph);
    }));
    story.replaceChildren(`Shipped ${games.length}. `, ...tiers.map(t => `${games.filter(g => g === t.key).length} ${t.label}. `), `${games.length - found} sank. `, h('span', { class: `nw-badge ${found ? 'ok' : 'bad'}` }, found ? 'STILL A STUDIO' : 'OUT OF RUNWAY'));
    announceFor(root, `Played a decade: shipped ${games.length} games, ${found} found an audience, ${games.length - found} sank. ${found ? 'Still a studio.' : 'Out of runway.'}`);
  }
  root.append(
    h('div', { class: 'nw-row' }, mk('your leverage', you, v => { you = v; }), mk('everyone else’s leverage', field, v => { field = v; })),
    stat, strip, story,
    h('div', { class: 'nw-legend' },
      h('span', {}, h('i', { style: `background:${cssVar('--color-border-default')};color:#e6edf3` }, '×'), 'sank'),
      ...tiers.map(t => h('span', {}, h('i', { style: `background:${cssVar(t.key === 'hit' ? '--color-success-fg' : '--color-attention-fg')};color:#0d1117` }, t.key === 'hit' ? '★' : '•'), t.label))),
    h('div', { class: 'nw-row', style: 'margin:.75rem 0 0' }, h('button', { type: 'button', class: 'nw-btn primary', onclick: play }, 'Play a decade')),
  );
  paint();
}
