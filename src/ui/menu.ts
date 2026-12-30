import { el } from './dom';

export type Item =
  | { type: 'button'; label: string; note?: string; primary?: boolean; run: () => void }
  | { type: 'choice'; label: string; note?: string; options: readonly { label: string; value: unknown }[]; get: () => unknown; set: (v: never) => void }
  | { type: 'slider'; label: string; note?: string; min: number; max: number; step: number; get: () => number; set: (v: number) => void; format?: (v: number) => string }
  | { type: 'bind'; label: string; get: () => string; capture: (done: () => void) => void }
  | { type: 'heading'; label: string }
  | { type: 'node'; node: HTMLElement };

export interface Screen {
  id: string;
  title: string;
  lead?: string;
  items: Item[];
  back?: () => void;
  wide?: boolean;
  side?: HTMLElement;
}

/** One menu system for mouse, keyboard and pad. Screens are data; focus is real DOM focus. */
export class Menu {
  readonly root = el('div.menu');
  screen: Screen | null = null;
  onSound: (k: 'move' | 'select' | 'back') => void = () => undefined;

  open(s: Screen, focus = 0): void {
    this.screen = s;
    const list = el('div.items', { role: 'group' });
    for (const it of s.items) list.append(this.build(it));
    this.root.replaceChildren(
      el(s.wide ? 'section.panel.wide' : 'section.panel', { 'aria-labelledby': 'menu-title', 'data-screen': s.id }, el('header', {}, el('h1', { id: 'menu-title' }, s.title), s.lead ? el('p', {}, s.lead) : null), list, s.back ? el('button.back', { type: 'button', onclick: () => this.back() }, 'Back') : null),
      ...(s.side ? [s.side] : []),
    );
    this.root.classList.add('on');
    this.targets()[focus]?.focus({ preventScroll: true });
  }
  close(): void {
    this.screen = null;
    this.root.classList.remove('on');
    this.root.replaceChildren();
  }
  get isOpen(): boolean {
    return this.screen !== null;
  }
  refresh(): void {
    if (!this.screen) return;
    const i = this.targets().indexOf(document.activeElement as HTMLElement);
    const top = this.root.querySelector('.items')?.scrollTop ?? 0;
    this.open(this.screen, Math.max(0, i));
    const n = this.root.querySelector('.items');
    if (n) n.scrollTop = top;
  }

  private build(it: Item): HTMLElement {
    switch (it.type) {
      case 'button':
        return el(it.primary ? 'button.item.primary' : 'button.item', { type: 'button', onclick: () => (this.onSound('select'), it.run()) }, el('span', {}, it.label), it.note ? el('small', {}, it.note) : null);
      case 'choice': {
        const index = () => Math.max(0, it.options.findIndex((o) => o.value === it.get()));
        const value = el('output', {}, it.options[index()]!.label);
        const move = (d: number) => {
          const n = it.options.length;
          it.set(it.options[(index() + d + n) % n]!.value as never);
          value.textContent = it.options[index()]!.label;
          this.onSound('move');
        };
        const b = el('button.item.choice', { type: 'button', onclick: () => move(1) }, el('span', {}, it.label, it.note ? el('small', {}, it.note) : null), el('div.pick', {}, el('i', { 'aria-hidden': true, onclick: (e: Event) => (e.stopPropagation(), move(-1)) }, '‹'), value, el('i', { 'aria-hidden': true }, '›')));
        (b as Adjustable).adjust = move;
        return b;
      }
      case 'slider': {
        const fmt = it.format ?? ((v: number) => String(Math.round(v * 100)));
        const out = el('output', {}, fmt(it.get()));
        const r = el('input', { type: 'range', min: it.min, max: it.max, step: it.step, value: it.get(), tabindex: -1, 'aria-label': it.label });
        const set = (v: number) => {
          it.set(Math.min(it.max, Math.max(it.min, Math.round(v / it.step) * it.step)));
          r.value = String(it.get());
          out.textContent = fmt(it.get());
        };
        r.addEventListener('input', () => set(Number(r.value)));
        const b = el('div.item.slider', { tabindex: 0, role: 'group', 'aria-label': it.label }, el('span', {}, it.label, it.note ? el('small', {}, it.note) : null), el('div.pick', {}, r, out));
        (b as Adjustable).adjust = (d) => set(it.get() + d * Math.max(it.step, (it.max - it.min) / 20));
        return b;
      }
      case 'bind': {
        const v = el('kbd', {}, it.get());
        return el('button.item', { type: 'button', onclick: () => ((v.textContent = 'Press…'), it.capture(() => (v.textContent = it.get()))) }, el('span', {}, it.label), v);
      }
      case 'heading':
        return el('h3', {}, it.label);
      case 'node':
        return it.node;
    }
  }

  private targets(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('.item, .back')];
  }

  move(dy: number): void {
    const t = this.targets();
    if (!t.length) return;
    const i = t.indexOf(document.activeElement as HTMLElement);
    t[(i + dy + t.length) % t.length]!.focus();
    this.onSound('move');
  }
  adjust(d: number): void {
    (document.activeElement as Adjustable | null)?.adjust?.(d);
  }
  activate(): void {
    (document.activeElement as HTMLElement | null)?.click?.();
  }
  back(): void {
    if (!this.screen?.back) return;
    this.onSound('back');
    this.screen.back();
  }

  key(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    const k = e.key;
    if (k === 'ArrowDown') this.move(1);
    else if (k === 'ArrowUp') this.move(-1);
    else if (k === 'ArrowLeft') this.adjust(-1);
    else if (k === 'ArrowRight') this.adjust(1);
    else if (k === 'Escape') this.back();
    else return;
    e.preventDefault();
  }
}
type Adjustable = HTMLElement & { adjust?: (d: number) => void };
