export const h = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
};

export const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#8b949e';
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

let ctlSeq = 0;
export const nextId = (prefix: string) => `nw-${prefix}-${++ctlSeq}`;

export const announceFor = (root: HTMLElement, msg: string) => {
  const status = root.closest('.nw')?.querySelector<HTMLElement>('.nw-status');
  if (!status) return;
  status.textContent = '';
  requestAnimationFrame(() => {
    status.textContent = msg;
  });
};
