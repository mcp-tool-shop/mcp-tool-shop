import { h, cssVar, pct, announceFor } from './shared';

/* 2. Forgetting curve — Ebbinghaus 1885, MemoryBank 2023 */
export default function forgettingCurve(root: HTMLElement, p: any) {
  const ref: [number, number][] = p.points ?? [[0.0139, .58], [0.0417, .41], [0.375, .26], [1, .25], [2, .17], [6, .13], [31, .08]];
  let S = 0.72, t = 0, abs = 0, rehearsals = 0;
  const trace: [number, number][] = [[0, 1]];
  const cv = h('canvas', { width: 720, height: 260, role: 'img', 'aria-label': 'Interactive forgetting curve comparing current retention against Ebbinghaus 1885 savings data.' }) as HTMLCanvasElement;
  const stat = h('div', { class: 'nw-row' });
  root.append(cv, stat, h('div', { class: 'nw-row' },
    h('button', { type: 'button', class: 'nw-btn', onclick: () => { advance(1); } }, 'Wait a day'),
    h('button', { type: 'button', class: 'nw-btn', onclick: () => { advance(7); } }, 'Wait a week'),
    h('button', { type: 'button', class: 'nw-btn primary', onclick: rehearse }, 'Rehearse now'),
    h('button', { type: 'button', class: 'nw-btn', onclick: reset }, 'Reset'),
  ));
  function R(dt: number, s: number) { return Math.exp(-dt / s); }
  function advance(d: number) {
    for (let i = 0; i < d * 4; i++) { t += .25; abs += .25; trace.push([abs, R(t, S)]); }
    draw();
    const now = R(t, S);
    const state = now > .6 ? 'retrievable' : now > .3 ? 'fading' : 'evicted';
    announceFor(root, `Waited ${d} ${d === 1 ? 'day' : 'days'}. Retention ${pct(now)}, ${state}, ${abs} days elapsed.`);
  }
  function rehearse() {
    const r = R(t, S);
    // Bjork: a successful recall when retrieval strength is low earns the biggest stability gain.
    S = Math.min(120, S * (1.6 + 2.4 * (1 - r)));
    t = 0; rehearsals++; trace.push([abs, 1]); draw();
    announceFor(root, `Rehearsed. Retention reset to 100%, stability ${S.toFixed(1)} days after ${rehearsals} ${rehearsals === 1 ? 'rehearsal' : 'rehearsals'}.`);
  }
  function reset() {
    S = 0.72; t = 0; abs = 0; rehearsals = 0; trace.length = 0; trace.push([0, 1]); draw();
    announceFor(root, 'Forgetting curve reset to day 0, 100% retention.');
  }
  function draw() {
    const ctx = cv.getContext('2d')!; const W = cv.width, H = cv.height, L = 44, B = 30, T = 12, Rr = 12;
    const span = Math.max(31, abs + 4);
    const X = (d: number) => L + (d / span) * (W - L - Rr), Y = (r: number) => T + (1 - r) * (H - T - B);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = cssVar('--color-border-muted'); ctx.lineWidth = 1; ctx.font = '11px ' + cssVar('--font-mono'); ctx.fillStyle = cssVar('--color-fg-subtle');
    for (const g of [0, .25, .5, .75, 1]) { ctx.beginPath(); ctx.moveTo(L, Y(g)); ctx.lineTo(W - Rr, Y(g)); ctx.stroke(); ctx.fillText(pct(g), 4, Y(g) + 4); }
    const stepD = span > 60 ? 14 : 7;
    for (let d = 0; d <= span; d += stepD) { ctx.fillText(d + 'd', X(d) - 6, H - 10); }
    // Ebbinghaus reference dots (only meaningful on the first, un-rehearsed curve)
    ctx.fillStyle = cssVar('--color-attention-fg');
    for (const [d, r] of ref) { ctx.beginPath(); ctx.arc(X(d), Y(r), 3.5, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillText('● Ebbinghaus 1885 (savings)', W - 190, T + 12);
    // trace
    ctx.strokeStyle = cssVar('--color-accent-fg'); ctx.lineWidth = 2.5; ctx.beginPath();
    trace.forEach(([d, r], i) => { const x = X(d), y = Y(r); if (i === 0) ctx.moveTo(x, y); else if (r === 1 && trace[i - 1][1] < 1) { ctx.lineTo(x, y); } else ctx.lineTo(x, y); });
    ctx.stroke();
    // projection from now
    ctx.setLineDash([4, 4]); ctx.strokeStyle = cssVar('--color-accent-muted'); ctx.beginPath();
    for (let d = 0; abs + d <= span; d += .25) { const x = X(abs + d), y = Y(R(t + d, S)); d === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
    ctx.stroke(); ctx.setLineDash([]);
    const now = R(t, S);
    stat.replaceChildren(
      h('span', { class: 'nw-stat' }, 'retention now ', h('b', {}, pct(now))),
      h('span', { class: 'nw-stat' }, 'stability S ', h('b', {}, S.toFixed(1) + ' days')),
      h('span', { class: 'nw-stat' }, 'elapsed ', h('b', {}, abs + 'd')),
      h('span', { class: 'nw-stat' }, 'rehearsals ', h('b', {}, String(rehearsals))),
      h('span', { class: `nw-badge ${now > .6 ? 'ok' : now > .3 ? 'warn' : 'bad'}` }, now > .6 ? 'RETRIEVABLE' : now > .3 ? 'FADING' : 'EVICTED'),
    );
  }
  draw();
}
