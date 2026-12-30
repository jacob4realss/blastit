type Child = Node | string | null | undefined | false;
/** el('div.name', {title:''}, ...children) */
export function el<K extends keyof HTMLElementTagNameMap>(spec: K | `${K}.${string}`, props: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...cls] = spec.split('.');
  const n = document.createElement(tag as K);
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') n.style.cssText = v as string;
    else if (v !== false && v !== undefined) n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) n.append(c);
  return n;
}
export function fill(n: Element, ...kids: Child[]): void {
  n.replaceChildren(...kids.filter((k): k is Node | string => Boolean(k)));
}

/**
 * Makes sure a finger's tap on a button counts. After a drag browsers can take the next tap for the end of a scroll and send no click;
 * then this sends it. A tap that stops a list still rolling is left alone, and a click the browser sends late is not counted twice.
 */
export function sureTaps(root: Document = document): void {
  let down: { b: HTMLElement; id: number; x: number; y: number } | null = null;
  let timer = 0;
  let sent = -Infinity;
  let rolled = -Infinity;
  const button = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null);
  root.addEventListener('scroll', () => (rolled = performance.now()), { capture: true, passive: true });
  root.addEventListener('pointerdown', (e) => {
    sent = -Infinity;
    const b = e.pointerType === 'touch' && performance.now() - rolled > 160 ? button(e) : null;
    down = b && { b, id: e.pointerId, x: e.clientX, y: e.clientY };
  }, true);
  root.addEventListener('pointercancel', () => (down = null), true);
  root.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || d.id !== e.pointerId || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!d.b.isConnected) return;
      sent = performance.now();
      d.b.click();
    }, 80);
  }, true);
  root.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    clearTimeout(timer);
    if (performance.now() - sent < 500 && e.detail > 0) (e.preventDefault(), e.stopPropagation());
    sent = -Infinity;
  }, true);
}
