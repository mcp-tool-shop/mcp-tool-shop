import { h, announceFor } from './shared';

/* 10. The tie that wasn't — GSM8K vs GSM8K-Platinum (Vendrow et al.) */
export default function tie(root: HTMLElement, p: any) {
  const models: { name: string; raw: number; clean: number }[] = p.models ?? [];
  const set: { raw: number; clean: number; broken: number } = p.set ?? { raw: 1319, clean: 1209, broken: 120 };
  let cleaned = false;
  const bars = h('div', { class: 'nw-notes' });
  const stat = h('div', { class: 'nw-row' });
  const btn = h('button', {
    type: 'button',
    class: 'nw-btn primary',
    onclick: () => {
      cleaned = !cleaned;
      const summary = paint();
      announceFor(root, summary);
    },
  }, '');
  root.append(bars, stat, h('div', { class: 'nw-row' }, btn));
  const max = Math.max(...models.map((m) => Math.max(m.raw, m.clean)), 1);
  function paint() {
    bars.replaceChildren(...models.map((m) => {
      const v = cleaned ? m.clean : m.raw;
      return h('div', { class: 'nw-note' },
        h('span', {}, m.name),
        h('span', { class: 'nw-bet-ctl', style: 'grid-template-columns:1fr;margin:0' }, h('span', { class: 'track' }, h('i', { class: 'house', style: `width:${(v / max) * 100}%` }))),
        h('span', { class: 'score' }, `${v} errors`));
    }));
    const lo = Math.max(1, Math.min(...models.map((m) => m.clean))); const hi = Math.max(...models.map((m) => m.clean));
    stat.replaceChildren(...[
      h('span', { class: 'nw-stat' }, 'test questions ', h('b', {}, String(cleaned ? set.clean : set.raw))),
      cleaned ? h('span', { class: 'nw-stat' }, 'broken questions removed or corrected ', h('b', {}, String(set.broken))) : h('span', { class: 'nw-badge warn' }, 'A TIE?'),
      cleaned ? h('span', { class: 'nw-badge bad' }, `${(hi / lo).toFixed(1)}x APART`) : null,
    ].filter((x): x is HTMLElement => x !== null));
    btn.textContent = cleaned ? 'Put the broken questions back' : 'Fix the answer key';
    return cleaned
      ? `Answer key fixed: ${set.clean} questions, ${set.broken} broken questions removed or corrected, models ${(hi / lo).toFixed(1)}x apart.`
      : `Raw benchmark restored: ${set.raw} questions, showing an apparent tie.`;
  }
  paint();
}
