import { h, prefersReducedMotion, announceFor } from './shared';

/* 8. Dream walk — a world that only remembers what it saw recently */
export default function dreamWalk(root: HTMLElement, p: any) {
  const presets: { label: string; seconds: number | null }[] = p.horizons ?? [{ label: 'short memory', seconds: 3 }, { label: 'game engine', seconds: null }];
  const COLS = 11, ROWS = 7, T = 48, CX = (COLS - 1) / 2, CY = (ROWS - 1) / 2;
  let px = 0, py = 0, clock = 0, redreamed = 0, horizon: number | null = presets[0].seconds;
  let running = !prefersReducedMotion();
  let flag: { x: number; y: number } | null = null, lost = false;
  const seen = new Map<string, { seed: number; last: number; flash: number }>();
  const cv = h('canvas', { width: COLS * T, height: ROWS * T, tabindex: 0, role: 'application', 'aria-label': 'Interactive generated world. Use the arrow keys, WASD, or the walk buttons to move.' }) as HTMLCanvasElement;
  const stat = h('div', { class: 'nw-row', style: 'margin-top:.75rem' });
  const hash = (x: number, y: number, s: number) => { let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const inView = (fn: (x: number, y: number, k: string) => void) => { for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const x = px + c - CX, y = py + r - CY; fn(x, y, `${x},${y}`); } };
  function observe() {
    inView((x, y, k) => {
      const rec = seen.get(k);
      if (!rec) { seen.set(k, { seed: 0, last: clock, flash: 0 }); return; }
      if (horizon !== null && clock - rec.last > horizon) { rec.seed++; rec.flash = performance.now(); redreamed++; if (flag && flag.x === x && flag.y === y) { flag = null; lost = true; } }
      rec.last = clock;
    });
  }
  function draw() {
    const ctx = cv.getContext('2d')!; const now = performance.now();
    inView((x, y, k) => {
      const rec = seen.get(k)!; const X = (x - px + CX) * T, Y = (y - py + CY) * T; const v = hash(x, y, rec.seed), w = hash(y, x, rec.seed + 7);
      ctx.fillStyle = v < .93 ? ((x + y) & 1 ? '#3c7a47' : '#417f4c') : '#2f6fa8'; ctx.fillRect(X, Y, T, T);
      if (v >= .93) { ctx.strokeStyle = '#8fc3ee'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X + 8, Y + 18 + w * 10); ctx.lineTo(X + 22, Y + 18 + w * 10); ctx.moveTo(X + 24, Y + 32 - w * 8); ctx.lineTo(X + 40, Y + 32 - w * 8); ctx.stroke(); }
      else if (v >= .80) { ctx.fillStyle = '#6b4a2b'; ctx.fillRect(X + 21, Y + 28, 6, 14); ctx.fillStyle = '#1f5a2e'; ctx.beginPath(); ctx.arc(X + 24, Y + 20, 13 + w * 3, 0, Math.PI * 2); ctx.fill(); }
      else if (v >= .72) { ctx.fillStyle = '#8b8f98'; ctx.beginPath(); ctx.ellipse(X + 24, Y + 30, 13 + w * 4, 9 + w * 3, 0, 0, Math.PI * 2); ctx.fill(); }
      else if (v >= .60) { ctx.fillStyle = ['#f4d35e', '#ee6c8a', '#f2f2f2'][Math.floor(w * 3)]; for (const [dx, dy] of [[12, 14], [30, 22], [18, 34]]) { ctx.beginPath(); ctx.arc(X + dx + w * 6, Y + dy, 3, 0, Math.PI * 2); ctx.fill(); } }
      const age = now - rec.flash;
      if (rec.flash && age < 1400) { ctx.strokeStyle = `rgba(255,255,255,${(1 - age / 1400).toFixed(2)})`; ctx.lineWidth = 3; ctx.strokeRect(X + 2, Y + 2, T - 4, T - 4); }
      if (flag && flag.x === x && flag.y === y) { ctx.fillStyle = '#e8e8e8'; ctx.fillRect(X + 14, Y + 8, 3, 32); ctx.fillStyle = '#e5484d'; ctx.beginPath(); ctx.moveTo(X + 17, Y + 8); ctx.lineTo(X + 37, Y + 15); ctx.lineTo(X + 17, Y + 22); ctx.fill(); }
    });
    const X = CX * T, Y = CY * T;                          // the walker, always centre
    ctx.fillStyle = '#1b1f24'; ctx.fillRect(X + 15, Y + 20, 18, 20); ctx.fillStyle = '#f1c27d'; ctx.beginPath(); ctx.arc(X + 24, Y + 14, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5a623'; ctx.fillRect(X + 15, Y + 24, 18, 8);
  }
  const clockText = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function paint() {
    draw();
    const rec = flag ? seen.get(`${flag.x},${flag.y}`) : null;
    const away = rec ? clock - rec.last : 0;
    const f = flag ? (away < .5 ? ['ok', 'FLAG IN SIGHT'] : ['warn', `FLAG UNSEEN FOR ${clockText(away)}`]) : lost ? ['bad', 'FLAG GONE: THE WORLD FORGOT IT'] : ['warn', 'NO FLAG PLANTED'];
    stat.replaceChildren(
      h('span', { class: 'nw-stat' }, 'world clock ', h('b', {}, clockText(clock))),
      h('span', { class: 'nw-stat' }, 'memory ', h('b', {}, horizon === null ? 'everything, forever' : horizon < 60 ? `${horizon} s` : `${horizon / 60} min`)),
      h('span', { class: 'nw-stat' }, 'tiles re-dreamed ', h('b', {}, String(redreamed))),
      h('span', { class: `nw-badge ${f[0]}` }, f[1]),
    );
  }
  const statusSummary = () => {
    const rec = flag ? seen.get(`${flag.x},${flag.y}`) : null;
    const away = rec ? clock - rec.last : 0;
    const flagState = flag ? (away < .5 ? 'Flag in sight.' : `Flag unseen for ${clockText(away)}.`) : lost ? 'Flag gone: the world forgot it.' : 'No flag planted.';
    return `World clock ${clockText(clock)}, tiles re-dreamed ${redreamed}. ${flagState}`;
  };
  const move = (dx: number, dy: number) => {
    px += dx;
    py += dy;
    observe();
    paint();
    announceFor(root, `Moved to ${px}, ${py}. ${statusSummary()}`);
  };
  const wait = (s: number) => {
    clock += s;
    inView((_x, _y, k) => { const rec = seen.get(k); if (rec) rec.last = clock; });
    paint();
    const label = s < 60 ? `${s} seconds` : `${s / 60} minute${s === 60 ? '' : 's'}`;
    announceFor(root, `Waited ${label}. ${statusSummary()}`);
  };
  cv.addEventListener('keydown', (e: KeyboardEvent) => {
    const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1] };
    const m = d[e.key]; if (m) { e.preventDefault(); move(m[0], m[1]); }
  });
  const pad = (label: string, name: string, dx: number, dy: number, col: number, row: number) => h('button', { type: 'button', class: 'nw-btn', 'aria-label': `Walk ${name}`, style: `grid-column:${col};grid-row:${row}`, onclick: () => move(dx, dy) }, label);
  const chips = presets.map((pr, idx) => h('button', {
    type: 'button',
    class: 'nw-btn',
    'aria-pressed': idx === 0 ? 'true' : 'false',
    onclick: () => {
      horizon = pr.seconds;
      chips.forEach((c, ci) => {
        const active = ci === idx;
        c.classList.toggle('on', active);
        c.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      paint();
      announceFor(root, `Memory horizon set to ${pr.label}.`);
    },
  }, pr.label));
  chips[0].classList.add('on');
  const toggle = h('button', {
    type: 'button',
    class: 'nw-btn',
    'aria-pressed': running ? 'false' : 'true',
    onclick: () => {
      running = !running;
      toggle.textContent = running ? 'Pause clock' : 'Play clock';
      toggle.setAttribute('aria-pressed', running ? 'false' : 'true');
      announceFor(root, running ? 'World clock running.' : 'World clock paused.');
    },
  }, running ? 'Pause clock' : 'Play clock');
  root.append(
    h('div', { class: 'nw-row' }, ...chips, toggle),
    h('div', { class: 'nw-dream' }, cv),
    stat,
    h('div', { class: 'nw-row' },
      h('div', { class: 'nw-pad' }, pad('↑', 'up', 0, -1, 2, 1), pad('←', 'left', -1, 0, 1, 2), pad('↓', 'down', 0, 1, 2, 2), pad('→', 'right', 1, 0, 3, 2)),
      h('button', { type: 'button', class: 'nw-btn primary', onclick: () => { flag = { x: px, y: py }; lost = false; paint(); announceFor(root, 'Flag planted here.'); } }, 'Plant a flag here'),
      h('button', { type: 'button', class: 'nw-btn', onclick: () => wait(10) }, 'Wait 10 s'),
      h('button', { type: 'button', class: 'nw-btn', onclick: () => wait(60) }, 'Wait 1 min'),
      h('button', { type: 'button', class: 'nw-btn', onclick: () => wait(600) }, 'Wait 10 min'),
    ),
  );
  observe(); paint();
  const timer = setInterval(() => {
    if (!root.isConnected) { clearInterval(timer); return; }
    if (!running) return;
    clock += .25;
    observe();
    paint();
  }, 250);
}
