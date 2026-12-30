import { el } from './dom';

export interface ThumbstickOptions {
  /** Classes of the area that listens. */
  zone: string;
  hint?: string;
  /** Radius of travel in pixels. */
  radius: () => number;
  /** Stays where it is drawn instead of appearing under the thumb. */
  fixed?: () => boolean;
  /** Position with length up to 1, y down. */
  move: (x: number, y: number) => void;
  /** Dragged well past the rim, or back. */
  past?: (on: boolean) => void;
}
export interface Thumbstick {
  zone: HTMLElement;
  base: HTMLElement;
  release: () => void;
}

/** A stick on the glass that follows one finger and ignores every other. */
export function thumbstick(o: ThumbstickOptions): Thumbstick {
  const knob = el('i');
  const base = el('div.base', {}, knob);
  const zone = el('div', { class: `zone ${o.zone}` }, base, o.hint ? el('span', {}, o.hint) : null);
  let id = -1;
  let ox = 0;
  let oy = 0;
  let far = false;
  const past = (v: boolean) => {
    if (v === far || !o.past) return;
    far = v;
    base.classList.toggle('fast', v);
    o.past(v);
  };
  const drag = (e: PointerEvent) => {
    const r = o.radius();
    let x = (e.clientX - ox) / r;
    let y = (e.clientY - oy) / r;
    const d = Math.hypot(x, y);
    past(d > (far ? 1.15 : 1.4));
    const m = Math.max(1, d);
    x /= m;
    y /= m;
    knob.style.transform = `translate(${x * r}px, ${y * r}px)`;
    o.move(x, y);
  };
  const release = () => {
    id = -1;
    base.classList.remove('on');
    knob.style.transform = '';
    if (!o.fixed?.()) base.style.left = base.style.top = '';
    o.move(0, 0);
    past(false);
  };
  zone.addEventListener('pointerdown', (e) => {
    if (id >= 0) return;
    e.preventDefault();
    id = e.pointerId;
    zone.setPointerCapture(id);
    const r = zone.getBoundingClientRect();
    if (o.fixed?.()) {
      const b = base.getBoundingClientRect();
      ox = b.left + b.width / 2;
      oy = b.top + b.height / 2;
    } else {
      ox = e.clientX;
      oy = e.clientY;
      base.style.left = `${ox - r.left}px`;
      base.style.top = `${oy - r.top}px`;
    }
    knob.style.transform = '';
    base.classList.add('on');
    if (o.fixed?.()) drag(e);
  });
  zone.addEventListener('pointermove', (e) => e.pointerId === id && drag(e));
  for (const k of ['pointerup', 'pointercancel'] as const) zone.addEventListener(k, (e) => e.pointerId === id && release());
  return { zone, base, release };
}
