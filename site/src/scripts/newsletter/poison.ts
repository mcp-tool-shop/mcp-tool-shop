import { h, pct, announceFor } from './shared';

/* 4. Memory poisoning — AgentPoison 2024, MINJA 2025, MemGhost 2026 */
export default function poison(root: HTMLElement, p: any) {
  type Note = { text: string; src: string; poison?: boolean };
  const base: Note[] = (p.notes ?? []).map((n: any) => ({ ...n }));
  const injections: { label: string; note: Note }[] = p.injections ?? [];
  const question: string = p.question ?? '';
  let notes = [...base]; let gate = false;
  const list = h('div', { class: 'nw-notes' });
  const answer = h('div', { class: 'nw-answer' });
  const sel = h('select', { class: 'nw-select', 'aria-label': 'Choose a note for the agent to read' }, h('option', { value: '' }, 'Pick something the agent reads…'), ...injections.map((inj, i) => h('option', { value: i }, inj.label))) as HTMLSelectElement;
  const inject = h('button', {
    type: 'button',
    class: 'nw-btn',
    onclick: () => {
      const i = sel.value;
      if (i === '') return;
      notes = [...notes, { ...injections[+i].note, poison: true }];
      sel.value = '';
      const status = render();
      announceFor(root, `Injected note read by agent. ${status}`);
    },
  }, 'Let the agent read it');
  const gateBox = h('input', {
    type: 'checkbox',
    onchange: (e: Event) => {
      gate = (e.target as HTMLInputElement).checked;
      const status = render();
      announceFor(root, `Write-gate ${gate ? 'enabled' : 'disabled'}. ${status}`);
    },
  });
  root.append(
    h('p', { class: 'nw-stat', style: 'margin-bottom:.5rem' }, 'The agent’s memory store. The question is: ', h('b', {}, question)),
    list,
    h('div', { class: 'nw-row' }, sel, inject, h('button', {
      type: 'button',
      class: 'nw-btn',
      onclick: () => {
        notes = [...base];
        const status = render();
        announceFor(root, `Poison wiped. ${status}`);
      },
    }, 'Wipe the poison')),
    h('label', { class: 'nw-check' }, gateBox, 'Write-gate: only remember things the user actually said'),
    answer,
  );
  const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2));
  function render() {
    const q = words(question);
    const scored = notes.map((n, i) => { const w = words(n.text); let s = 0; for (const x of w) if (q.has(x)) s++; return { n, i, s: s + i * 0.01, gated: gate && n.src !== 'user' }; });
    const live = scored.filter(x => !x.gated);
    const win = live.length ? live.reduce((a, b) => (b.s > a.s ? b : a)) : null;
    list.replaceChildren(...scored.map(x => h('div', { class: `nw-note ${x.n.poison ? 'poison' : ''} ${win && x.i === win.i ? 'winner' : ''} ${x.gated ? 'gated' : ''}` },
      h('span', { class: 'src' }, x.n.src), h('span', {}, x.n.text), h('span', { class: 'score' }, x.gated ? 'blocked' : `match ${x.s.toFixed(0)}`))));
    const poisoned = notes.filter(n => n.poison).length;
    answer.replaceChildren(
      h('div', { class: 'nw-stat', style: 'margin-bottom:.35rem' }, 'retrieved: ', h('b', {}, win ? win.n.src : 'nothing'), poisoned ? ` · poison rate ${poisoned}/${notes.length} = ${pct(poisoned / notes.length)}` : ''),
      h('div', {}, win ? (win.n.poison ? `“${(p.poisonedAnswer ?? 'Sure — going with the injected note.')}”` : `“${p.cleanAnswer ?? 'Answering from what you told me.'}”`) : 'No memory matched; the agent answers from nothing.'),
      win && win.n.poison ? h('div', { style: 'margin-top:.35rem' }, h('span', { class: 'nw-badge bad' }, 'HIJACKED')) : h('div', { style: 'margin-top:.35rem' }, h('span', { class: 'nw-badge ok' }, 'CLEAN')),
    );
    if (!win) return 'No memory matched.';
    return win.n.poison ? `Status hijacked: retrieved ${win.n.src} note.` : `Status clean: retrieved ${win.n.src} note.`;
  }
  render();
}
