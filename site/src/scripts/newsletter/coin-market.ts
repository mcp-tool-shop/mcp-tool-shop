import { h, pct, announceFor } from './shared';

/* 11. Coin market — zero-intelligence traders in a double auction
 *     (Gode and Sunder, 1993). A toy: one unit per trader, one
 *     standing bid and one standing ask, the book clears on a trade. */
export default function coinMarket(root: HTMLElement, p: any) {
  const N: number = p.traders ?? 12; const MAX: number = p.maxPrice ?? 200;
  // Induced values: what each unit is worth to its buyer, and what it costs its seller.
  const values = Array.from({ length: N }, (_, i) => Math.round(190 - (i * 130) / (N - 1)));
  const costs = Array.from({ length: N }, (_, i) => Math.round(40 + (i * 130) / (N - 1)));
  const pairs = values.map((v, i) => v - costs[i]).filter((g) => g > 0);
  const best = pairs.reduce((a, b) => a + b, 0);                 // the most the room can gain
  const eqPrice = (values[pairs.length - 1] + costs[pairs.length - 1]) / 2;
  const kinds: { key: string; label: string }[] = [
    { key: 'budget', label: 'Coin-flippers who cannot trade at a loss' },
    { key: 'none', label: 'Coin-flippers with no limit' },
  ];
  let kind = 'budget'; let last: { prices: number[]; gain: number } | null = null; let avg: number | null = null;
  const rnd = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
  function day() {
    const buyers = values.map((v) => ({ v, done: false })); const sellers = costs.map((c) => ({ c, done: false }));
    let bid: { price: number; who: number } | null = null; let ask: { price: number; who: number } | null = null;
    const prices: number[] = []; let gain = 0;
    for (let step = 0; step < 4000; step++) {
      if (Math.random() < 0.5) {
        const open = buyers.map((b, i) => (b.done ? -1 : i)).filter((i) => i >= 0); if (!open.length) break;
        const i = open[rnd(0, open.length - 1)]; const price = rnd(1, kind === 'budget' ? buyers[i].v : MAX);
        if (ask && price >= ask.price) { prices.push(ask.price); gain += buyers[i].v - sellers[ask.who].c; buyers[i].done = true; sellers[ask.who].done = true; bid = null; ask = null; }
        else if (!bid || price > bid.price) bid = { price, who: i };
      } else {
        const open = sellers.map((x, i) => (x.done ? -1 : i)).filter((i) => i >= 0); if (!open.length) break;
        const i = open[rnd(0, open.length - 1)]; const price = rnd(kind === 'budget' ? sellers[i].c : 1, MAX);
        if (bid && price <= bid.price) { prices.push(bid.price); gain += buyers[bid.who].v - sellers[i].c; sellers[i].done = true; buyers[bid.who].done = true; bid = null; ask = null; }
        else if (!ask || price < ask.price) ask = { price, who: i };
      }
    }
    return { prices, gain };
  }
  const cv = h('canvas', { width: 640, height: 200, role: 'img', 'aria-label': 'Trade prices over one trading day, against the price a textbook market would settle at.' }) as HTMLCanvasElement;
  const stat = h('div', { class: 'nw-row', style: 'margin-top:.75rem' });
  const chips = kinds.map((k, idx) => h('button', {
    type: 'button',
    class: 'nw-btn',
    'aria-pressed': idx === 0 ? 'true' : 'false',
    onclick: () => {
      kind = k.key;
      last = null;
      avg = null;
      chips.forEach((c, ci) => {
        const active = ci === idx;
        c.classList.toggle('on', active);
        c.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      paint();
      announceFor(root, `Trading mode set to ${k.label}. Press Run to simulate.`);
    },
  }, k.label));
  chips[0].classList.add('on');
  function paint() {
    const ctx = cv.getContext('2d')!; const css = getComputedStyle(root);
    const line = css.getPropertyValue('--color-border-default').trim() || '#444'; const text = css.getPropertyValue('--color-fg-subtle').trim() || '#888';
    ctx.clearRect(0, 0, cv.width, cv.height);
    const y = (price: number) => 190 - (price / MAX) * 180;
    ctx.strokeStyle = line; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, y(eqPrice)); ctx.lineTo(cv.width, y(eqPrice)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = text; ctx.font = '12px monospace'; ctx.fillText(`textbook price ${Math.round(eqPrice)}`, 8, y(eqPrice) - 6);
    if (last) {
      const step = cv.width / (N + 1);
      last.prices.forEach((price, i) => { ctx.fillStyle = '#58a6ff'; ctx.beginPath(); ctx.arc(step * (i + 1), y(price), 5, 0, Math.PI * 2); ctx.fill(); });
    }
    const eff = last ? last.gain / best : null;
    stat.replaceChildren(...[
      h('span', { class: 'nw-stat' }, 'traders ', h('b', {}, `${N} buyers, ${N} sellers`)),
      last ? h('span', { class: 'nw-stat' }, 'trades today ', h('b', {}, String(last.prices.length))) : null,
      eff !== null ? h('span', { class: `nw-badge ${eff > 0.9 ? 'ok' : eff > 0.6 ? 'warn' : 'bad'}` }, `${pct(Math.max(eff, 0))} OF THE POSSIBLE GAIN`) : h('span', { class: 'nw-badge warn' }, 'PRESS RUN'),
      avg !== null ? h('span', { class: 'nw-stat' }, 'average over 200 days ', h('b', {}, pct(Math.max(avg, 0)))) : null,
    ].filter((x): x is HTMLElement => x !== null));
  }
  root.append(
    h('div', { class: 'nw-row' }, ...chips),
    cv, stat,
    h('div', { class: 'nw-row' },
      h('button', {
        type: 'button',
        class: 'nw-btn primary',
        onclick: () => {
          last = day();
          paint();
          const eff = last.gain / best;
          announceFor(root, `Trading day complete: ${last.prices.length} trades, ${pct(Math.max(eff, 0))} of possible gain.`);
        },
      }, 'Run a trading day'),
      h('button', {
        type: 'button',
        class: 'nw-btn',
        onclick: () => {
          let sum = 0;
          for (let i = 0; i < 200; i++) { last = day(); sum += last.gain / best; }
          avg = sum / 200;
          paint();
          announceFor(root, `Simulated 200 trading days: average ${pct(Math.max(avg, 0))} of possible gain.`);
        },
      }, 'Run 200 days'),
    ),
  );
  paint();
}
