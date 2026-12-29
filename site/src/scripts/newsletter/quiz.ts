import { h, announceFor } from './shared';

/* 5. Then or now? quiz */
export default function quiz(root: HTMLElement, p: any) {
  const items: { text: string; answer: string; source: string }[] = p.items ?? [];
  const labels: string[] = p.labels ?? ['Before 1995', 'After 2020'];
  let i = 0, score = 0, answered = false;
  const q = h('div', { class: 'nw-q', tabindex: -1 });
  const reveal = h('div', { class: 'nw-reveal' });
  const prog = h('span', { class: 'nw-stat' });
  const btns = labels.map(l => h('button', { type: 'button', class: 'nw-btn', onclick: () => pick(l) }, l));
  const next = h('button', { type: 'button', class: 'nw-btn primary', onclick: () => { i++; answered = false; render(true, 'advance'); } }, 'Next');
  root.append(q, h('div', { class: 'nw-row' }, ...btns, next, prog), reveal);
  function pick(l: string) {
    if (answered || i >= items.length) return; answered = true;
    const it = items[i]; const ok = l === it.answer; if (ok) score++;
    reveal.replaceChildren(h('span', { class: `nw-badge ${ok ? 'ok' : 'bad'}` }, ok ? 'RIGHT' : 'WRONG'), ' ', h('b', {}, it.answer), ' — ', it.source);
    announceFor(root, `${ok ? 'Right' : 'Wrong'}. ${it.answer}. ${it.source}`);
    render(false, 'answered');
  }
  function render(clear = true, reason: 'init' | 'answered' | 'advance' = 'init') {
    if (i >= items.length) {
      const [perfect, good, low] = p.endings ?? ['You have read Denning. Or you cheated. Either is fine.', 'Solid. The overlap is the point.', 'Which is the point: you cannot tell the decades apart.'];
      q.textContent = `${score} of ${items.length}. ` + (score === items.length ? perfect : score >= items.length * .7 ? good : low);
      btns.forEach(b => (b.hidden = true)); next.hidden = true; prog.textContent = ''; if (clear) reveal.replaceChildren();
      if (reason === 'advance') {
        q.focus();
        announceFor(root, q.textContent);
      }
      return;
    }
    q.textContent = `“${items[i].text}”`;
    prog.textContent = `${i + 1} / ${items.length} · score ${score}`;
    btns.forEach(b => { b.hidden = false; (b as HTMLButtonElement).disabled = answered; });
    next.hidden = !answered; if (clear) reveal.replaceChildren();
    if (reason === 'answered') next.focus();
    else if (reason === 'advance') btns[0]?.focus();
  }
  render();
}
