import { h, cssVar, pct, prefersReducedMotion, nextId, announceFor } from './shared';

/* 1. Working set / thrashing — Denning 1968 */
export default function workingSet(root: HTMLElement) {
  let window_ = 24, ws = 12, junk = 2, running = !prefersReducedMotion();
  let resident: string[] = [];         // LRU order: index 0 = least recent
  let junkSeq = 0;
  const history: number[] = [];
  const grid = h('div', { class: 'nw-grid' });
  const status = h('span', { class: 'nw-badge ok' }, 'COMFORTABLE');
  const faults = h('span', { class: 'nw-stat' });
  const useful = h('span', { class: 'nw-stat' });
  const mk = (label: string, min: number, max: number, val: number, on: (v: number) => void) => {
    const id = nextId('ws');
    const out = h('span', {}, String(val));
    const inp = h('input', {
      id,
      type: 'range',
      min,
      max,
      value: val,
      oninput: (e: Event) => { const v = +(e.target as HTMLInputElement).value; out.textContent = String(v); on(v); },
      onchange: (e: Event) => {
        const v = +(e.target as HTMLInputElement).value;
        announceFor(root, `${label} set to ${v}. ${status.textContent}: ${faults.textContent}, ${useful.textContent}.`);
      },
    });
    return h('div', { class: 'nw-ctl' }, h('label', { for: id }, label, ' ', out), inp);
  };
  const toggle = h('button', {
    type: 'button',
    class: 'nw-btn',
    'aria-pressed': running ? 'false' : 'true',
    onclick: () => {
      running = !running;
      toggle.textContent = running ? 'Pause' : 'Play';
      toggle.setAttribute('aria-pressed', running ? 'false' : 'true');
      announceFor(root, running ? 'Working set simulation running.' : 'Working set simulation paused.');
    },
  }, running ? 'Pause' : 'Play');
  root.append(
    h('div', { class: 'nw-row' },
      mk('context window (slots)', 8, 64, window_, v => { window_ = v; }),
      mk('working set (facts the step needs)', 2, 64, ws, v => { ws = v; }),
      mk('junk per step (tool noise)', 0, 12, junk, v => { junk = v; }),
    ),
    grid,
    h('div', { class: 'nw-legend' },
      h('span', {}, h('i', { style: `background:${cssVar('--color-success-emphasis')}` }, '✓'), 'needed & resident'),
      h('span', {}, h('i', { style: `background:${cssVar('--color-border-default')};border-style:dashed;color:#e6edf3` }, '·'), 'junk still resident'),
      h('span', {}, h('i', { style: `background:${cssVar('--color-danger-emphasis')}` }, '!'), 'fault: had to fetch'),
    ),
    h('div', { class: 'nw-row', style: 'margin-top:.75rem' }, status, faults, useful, toggle),
  );
  function runStep() {
    const needed = Array.from({ length: ws }, (_, i) => `f${i}`);
    const touched = [...needed, ...Array.from({ length: junk }, () => `j${junkSeq++}`)];
    let f = 0; const faulted = new Set<string>();
    for (const id of touched) {
      const i = resident.indexOf(id);
      if (i >= 0) { resident.splice(i, 1); resident.push(id); }
      else { f++; faulted.add(id); resident.push(id); if (resident.length > window_) resident.shift(); }
    }
    while (resident.length > window_) resident.shift();
    history.push(f); if (history.length > 12) history.shift();
    const avg = history.reduce((a, b) => a + b, 0) / history.length;
    const factFaults = Math.max(0, avg - junk);
    const ratio = ws ? factFaults / ws : 0;
    faults.replaceChildren('faults/step ', h('b', {}, avg.toFixed(1)));
    useful.replaceChildren('useful work ', h('b', {}, pct(Math.max(0, 1 - (avg * 2) / (ws + avg * 2)))));
    const s = ratio < 0.05 ? ['ok', 'COMFORTABLE'] : ratio < 0.5 ? ['warn', 'TIGHT'] : ['bad', 'THRASHING'];
    status.className = `nw-badge ${s[0]}`; status.textContent = s[1];
    const cells: HTMLElement[] = [];
    for (let i = 0; i < window_; i++) {
      const id = resident[i];
      const cls = !id ? '' : faulted.has(id) ? 'fault' : id.startsWith('f') ? 'hot' : 'junk';
      const glyph = !id ? '' : faulted.has(id) ? '!' : id.startsWith('f') ? '✓' : '·';
      const stateLabel = !id ? 'empty' : faulted.has(id) ? `fault: ${id}` : id.startsWith('f') ? `resident: ${id}` : `junk: ${id}`;
      cells.push(h('div', { class: `nw-cell ${cls}`, title: stateLabel, role: 'img', 'aria-label': stateLabel }, glyph));
    }
    grid.replaceChildren(...cells);
  }
  runStep();
  const timer = setInterval(() => {
    if (!root.isConnected) { clearInterval(timer); return; }
    if (running) runStep();
  }, 350);
}
