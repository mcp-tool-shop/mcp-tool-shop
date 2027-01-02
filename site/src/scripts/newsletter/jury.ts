import { h, pct, nextId, announceFor } from './shared';

/* 9. Jury — Kish effective sample size under correlated judge errors
 *    n_eff = k / (1 + (k-1) * phi); Kohli 2026: phi = 0.391, k=9 -> 2.18 */
export default function jury(root: HTMLElement, p: any) {
  const phi0: number = p.phi ?? 0.391;
  let k: number = p.k ?? 9; let phi = phi0;
  const neff = (kk: number, ph: number) => kk / (1 + (kk - 1) * ph);
  const kId = nextId('jury-k');
  const pId = nextId('jury-p');
  const kIn = h('input', { id: kId, type: 'range', min: 1, max: 20, step: 1, value: k, 'aria-label': 'number of judges' }) as HTMLInputElement;
  const pIn = h('input', { id: pId, type: 'range', min: 0, max: 80, step: 1, value: Math.round(phi * 100), 'aria-label': 'how often their mistakes line up' }) as HTMLInputElement;
  const kLab = h('label', { for: kId }); const pLab = h('label', { for: pId });
  const judges = h('div', { class: 'nw-shelf' });
  const votes = h('div', { class: 'nw-shelf' });
  const stat = h('div', { class: 'nw-row' });
  kIn.addEventListener('input', () => { k = +kIn.value; paint(); });
  pIn.addEventListener('input', () => { phi = +pIn.value / 100; paint(); });
  kIn.addEventListener('change', () => {
    const n = neff(k, phi);
    announceFor(root, `${k} judges: ${n.toFixed(2)} effective votes, ${pct(1 - n / k)} lost to shared blind spots.`);
  });
  pIn.addEventListener('change', () => {
    const n = neff(k, phi);
    announceFor(root, `Overlap ${phi.toFixed(2)}: ${n.toFixed(2)} effective votes from ${k} judges.`);
  });
  const resetBtn = h('button', {
    type: 'button',
    class: 'nw-btn',
    onclick: () => {
      phi = phi0;
      pIn.value = String(Math.round(phi0 * 100));
      paint();
      const n = neff(k, phi);
      announceFor(root, `Reset to measured overlap ${phi.toFixed(2)}: ${n.toFixed(2)} effective votes.`);
    },
  }, 'Use the measured overlap');
  root.append(
    h('div', { class: 'nw-row' }, h('div', { class: 'nw-ctl' }, kLab, kIn), h('div', { class: 'nw-ctl' }, pLab, pIn)),
    h('p', { class: 'nw-stat', style: 'margin:.25rem 0' }, 'Judges on the panel'), judges,
    h('p', { class: 'nw-stat', style: 'margin:.25rem 0' }, 'What they are worth as independent votes'), votes,
    stat, h('div', { class: 'nw-row' }, resetBtn),
  );
  function paint() {
    const n = neff(k, phi); const cap = phi > 0 ? 1 / phi : Infinity;
    kLab.textContent = `judges: ${k}`;
    pLab.textContent = `how often their mistakes line up: ${phi.toFixed(2)}${Math.abs(phi - phi0) < 0.005 ? ' (measured)' : ''}`;
    judges.replaceChildren(...Array.from({ length: k }, () => h('div', { class: 'nw-game mid', title: 'one judge', role: 'img', 'aria-label': 'one judge' }, 'J')));
    const whole = Math.floor(n + 1e-9); const frac = n - whole;
    votes.replaceChildren(...Array.from({ length: whole }, () => h('div', { class: 'nw-game hit', role: 'img', 'aria-label': 'one independent vote' }, '✓')),
      ...(frac > 0.05 ? [h('div', { class: 'nw-game hit', role: 'img', 'aria-label': `${Math.round(frac * 100)}% of an independent vote`, style: `opacity:${(0.25 + 0.75 * frac).toFixed(2)}` }, '✓')] : []));
    stat.replaceChildren(
      h('span', { class: 'nw-stat' }, 'effective votes ', h('b', {}, n.toFixed(2))),
      h('span', { class: 'nw-stat' }, 'lost to shared blind spots ', h('b', {}, pct(1 - n / k))),
      h('span', { class: 'nw-stat' }, 'ceiling with infinite judges ', h('b', {}, isFinite(cap) ? cap.toFixed(2) : 'none')),
    );
  }
  paint();
}
