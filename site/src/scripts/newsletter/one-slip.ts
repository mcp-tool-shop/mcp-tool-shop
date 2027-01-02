import { h, announceFor } from './shared';

/* 12. One slip — two copies of one strategy in a repeated prisoner's
 *     dilemma, and a single accidental defection. Payoffs are
 *     Axelrod's: 5 to exploit, 3 each to cooperate, 1 each to defect. */
export default function oneSlip(root: HTMLElement, p: any) {
  const N: number = p.rounds ?? 24;
  type Move = 'C' | 'D';
  const pay = (me: Move, you: Move) => (me === 'C' ? (you === 'C' ? 3 : 0) : you === 'C' ? 5 : 1);
  // Each rule sees the history so far and returns this round's intended move.
  const rules: { key: string; label: string; next: (mine: Move[], yours: Move[], t: number) => Move }[] = [
    { key: 'tft', label: 'Tit for tat', next: (_m, y, t) => (t === 0 ? 'C' : y[t - 1]) },
    { key: 'grim', label: 'Never forgive', next: (_m, y) => (y.includes('D') ? 'D' : 'C') },
    { key: 'gtft', label: 'Forgive every third time', next: (_m, y, t) => { if (t === 0 || y[t - 1] === 'C') return 'C'; return y.filter((x) => x === 'D').length % 3 === 0 ? 'C' : 'D'; } },
    { key: 'wsls', label: 'Win, stay. Lose, shift', next: (m, y, t) => { if (t === 0) return 'C'; const won = pay(m[t - 1], y[t - 1]) >= 3; return won ? m[t - 1] : m[t - 1] === 'C' ? 'D' : 'C'; } },
  ];
  let rule = rules[0]; let slip: number | null = null;
  function play() {
    const a: Move[] = []; const b: Move[] = []; let total = 0;
    for (let t = 0; t < N; t++) {
      let ma = rule.next(a, b, t); const mb = rule.next(b, a, t);
      if (t === slip) ma = 'D';                                 // the slip: A meant to cooperate
      a.push(ma); b.push(mb); total += pay(ma, mb) + pay(mb, ma);
    }
    return { a, b, total };
  }
  const board = h('div', {}); const stat = h('div', { class: 'nw-row' });
  const chips = rules.map((r, idx) => h('button', {
    type: 'button',
    class: 'nw-btn',
    'aria-pressed': idx === 0 ? 'true' : 'false',
    onclick: () => {
      rule = r;
      chips.forEach((c, ci) => {
        const active = ci === idx;
        c.classList.toggle('on', active);
        c.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const summary = paint();
      announceFor(root, `Strategy set to ${r.label}. ${summary}`);
    },
  }, r.label));
  chips[0].classList.add('on');
  function paint(focusRound: number | null = null) {
    const g = play(); const peace = N * 6;
    const row = (name: string, moves: Move[], clickable: boolean) => h('div', { class: 'nw-rounds', style: `--n:${N}` },
      h('span', {}, name),
      ...moves.map((m, t) => h('button', {
        type: 'button',
        class: `nw-round${m === 'D' ? ' d' : ''}${clickable && t === slip ? ' slip' : ''}`,
        ...(clickable ? {
          'data-round-idx': t,
          'aria-pressed': t === slip ? 'true' : 'false',
          'aria-label': `Round ${t + 1}: ${m === 'C' ? 'cooperated' : 'defected'}${t === slip ? ' (slip here)' : ''}. Make player A slip here.`,
          onclick: () => {
            slip = slip === t ? null : t;
            const summary = paint(t);
            announceFor(root, `${slip === null ? 'Cleared accidental slip.' : `Set accidental slip at round ${t + 1}.`} ${summary}`);
          },
        } : { disabled: true, 'aria-label': `Round ${t + 1}: ${m === 'C' ? 'cooperated' : 'defected'}` }),
      }, `${m}${clickable && t === slip ? '*' : ''}`)));
    board.replaceChildren(row('Player A', g.a, true), row('Player B', g.b, false));
    if (focusRound !== null) {
      (board.querySelector(`button[data-round-idx="${focusRound}"]`) as HTMLElement | null)?.focus();
    }
    const after = slip === null ? [] : g.a.slice(slip + 1).map((m, i) => m === 'C' && g.b[slip! + 1 + i] === 'C');
    const healed = after.length > 1 && after.slice(-2).every(Boolean);
    const late = slip !== null && N - 1 - slip < 8;             // too few rounds left to judge
    stat.replaceChildren(...[
      h('span', { class: 'nw-stat' }, 'points earned by the pair ', h('b', {}, `${g.total} of ${peace}`)),
      slip === null ? h('span', { class: 'nw-badge warn' }, 'CLICK A ROUND IN ROW A')
        : healed ? h('span', { class: 'nw-badge ok' }, 'TRUST REBUILT')
        : late ? h('span', { class: 'nw-badge warn' }, 'TOO LATE IN THE GAME TO TELL')
        : h('span', { class: 'nw-badge bad' }, 'NEVER RECOVERED'),
      slip !== null ? h('span', { class: 'nw-stat' }, 'cost of one slip ', h('b', {}, `${peace - g.total} points`)) : null,
    ].filter((x): x is HTMLElement => x !== null));
    if (slip === null) {
      return `Points earned: ${g.total} of ${peace}. Select a round in row A to insert a slip.`;
    }
    const verdict = healed ? 'Trust rebuilt' : late ? 'Too late in the game to tell' : 'Never recovered';
    return `${verdict}. Points earned: ${g.total} of ${peace}, cost of one slip ${peace - g.total} points.`;
  }
  root.append(h('div', { class: 'nw-row' }, ...chips), board, stat,
    h('div', { class: 'nw-legend' }, h('span', {}, h('i', { style: 'background:var(--color-success-emphasis)' }, 'C'), 'cooperated'), h('span', {}, h('i', { style: 'background:var(--color-danger-emphasis);border-style:dashed' }, 'D'), 'defected'), h('span', {}, '* accidental slip')));
  paint();
}
