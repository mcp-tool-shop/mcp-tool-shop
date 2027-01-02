import { h, pct, announceFor } from './shared';

/* 3. Needle placement — Liu et al. 2023 "Lost in the Middle" */
export default function needle(root: HTMLElement, p: any) {
  const curve: number[] = p.curve ?? [];
  const baseline: number = p.baseline ?? 0.561;
  let pos = 9; const tally: { hit: number; n: number }[] = curve.map(() => ({ hit: 0, n: 0 }));
  const slots = h('div', { class: 'nw-slots' });
  const tries = h('div', { class: 'nw-tries' });
  const stat = h('div', { class: 'nw-row' });
  const ask = h('button', { type: 'button', class: 'nw-btn primary', onclick: () => run(10) }, 'Ask the model ×10');
  const ask100 = h('button', { type: 'button', class: 'nw-btn', onclick: () => run(100) }, '×100');
  root.append(h('p', { class: 'nw-stat', style: 'margin-bottom:.5rem' }, 'Click a document slot to put the one fact that answers the question there. Then ask.'), slots, stat, tries, h('div', { class: 'nw-row' }, ask, ask100));
  function paint(restoreFocus = false) {
    const hadFocusInSlots = restoreFocus || slots.contains(document.activeElement);
    slots.replaceChildren(...curve.map((c, i) => h('button', {
      type: 'button',
      class: `nw-slot ${i === pos ? 'needle' : ''}`,
      'aria-label': `Document slot ${i + 1} of ${curve.length}: ${pct(c)} expected recall`,
      'aria-pressed': i === pos ? 'true' : 'false',
      onclick: () => { pos = i; paint(true); announceFor(root, `Moved needle to slot ${i + 1}, ${pct(c)} expected recall.`); },
    },
      h('span', { class: 'bar', 'aria-hidden': 'true', style: `height:${Math.round(c * 60)}%` }), String(i + 1))));
    if (hadFocusInSlots) {
      (slots.children[pos] as HTMLElement | undefined)?.focus();
    }
    const t = tally[pos];
    stat.replaceChildren(
      h('span', { class: 'nw-stat' }, 'needle at ', h('b', {}, `#${pos + 1} of ${curve.length}`)),
      h('span', { class: 'nw-stat' }, 'expected recall ', h('b', {}, pct(curve[pos]))),
      h('span', { class: 'nw-stat' }, 'no documents at all ', h('b', {}, pct(baseline))),
      t.n ? h('span', { class: 'nw-stat' }, 'your runs here ', h('b', {}, `${t.hit}/${t.n}`)) : null,
      curve[pos] < baseline ? h('span', { class: 'nw-badge bad' }, 'WORSE THAN CLOSED-BOOK') : h('span', { class: 'nw-badge ok' }, 'BETTER THAN CLOSED-BOOK'),
    );
  }
  function run(n: number) {
    const out: HTMLElement[] = [];
    let batchHits = 0;
    for (let i = 0; i < n; i++) {
      const hit = Math.random() < curve[pos];
      tally[pos].n++;
      if (hit) {
        tally[pos].hit++;
        batchHits++;
      }
      out.push(h('div', { class: `nw-try ${hit ? 'hit' : 'miss'}`, role: 'img', 'aria-label': hit ? 'hit' : 'miss', title: hit ? 'hit' : 'miss' }, hit ? '✓' : '×'));
    }
    tries.replaceChildren(...out);
    paint();
    announceFor(root, `Asked ${n} times at slot ${pos + 1}: ${batchHits} of ${n} hits. Total here ${tally[pos].hit} of ${tally[pos].n}.`);
  }
  paint();
}
