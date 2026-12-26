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
