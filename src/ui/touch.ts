import type { Action } from '../controls/bindings';
import type { Devices } from '../controls/devices';
import { el } from './dom';
import { FieldPad, type TouchSettings } from './fieldPad';
import { thumbstick } from './thumbstick';

export type TouchMode = 'shoot' | 'keep' | 'replay' | 'taker' | 'skip' | 'field' | 'fieldSkip' | 'none';
export const isTouch = (): boolean => matchMedia('(pointer: coarse)').matches;

/** On-screen controls. They feed the same two sticks and button edges as a controller. */
export class Touch {
  readonly root = el('div.touch', { hidden: true });
  used = isTouch();
  private mode: TouchMode = 'none';
  readonly field: FieldPad;
  private readonly releases: (() => void)[] = [];

  constructor(
    devices: Devices,
    settings: TouchSettings,
    on: { pause: () => void; angle: () => void; skip: () => void },
  ) {
    this.field = new FieldPad(devices, settings);
    const stick = (side: 'left' | 'right', zone: string, hint = '') => {
      const s = thumbstick({ zone, hint, radius: () => 56, move: (x, y) => devices.touchStick(side, x, y) });
      this.releases.push(s.release);
      return s.zone;
    };
    this.releases.push(() => this.field.release());
    const button = (cls: string, label: string, a: Action, latch = false) => {
      const b = el('button', { type: 'button', class: `tb ${cls}`, tabindex: -1 }, label);
      let down = false;
      const set = (v: boolean, t: number) => {
        if (v === down) return;
        down = v;
        b.classList.toggle('held', v);
        devices.touchButton(a, v, t);
      };
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        set(latch ? !down : true, e.timeStamp);
      });
      if (!latch) for (const k of ['pointerup', 'pointercancel'] as const) b.addEventListener(k, (e) => set(false, e.timeStamp));
      this.releases.push(() => set(false, performance.now()));
      return b;
    };
    this.root.append(
      stick('left', 'move'),
      this.field.root,
      stick('right', 'dive', 'Swipe to dive'),
      button('kick', 'Kick', 'kick'),
      button('finesse', 'Finesse', 'finesse', true),
      button('panenka', 'Panenka', 'chip', true),
      button('next', 'Next taker', 'nextTaker'),
      button('skip', 'Skip', 'confirm'),
      button('ok', 'Choose', 'confirm'),
      el('button', { type: 'button', class: 'tb angle', tabindex: -1, onclick: on.angle }, 'Angle'),
      el('button', { type: 'button', class: 'tb fskip', tabindex: -1, onclick: on.skip }, 'Skip'),
      el('button', { type: 'button', class: 'tb pause', tabindex: -1, 'aria-label': 'Pause', onclick: on.pause }, el('i'), el('i')),
    );
  }

  show(mode: TouchMode): void {
    if (this.field.arranging) mode = 'field';
    const m = this.used ? mode : 'none';
    if (m === this.mode) return;
    this.mode = m;
    this.releases.forEach((f) => f());
    this.root.hidden = m === 'none';
    this.root.dataset.mode = m;
  }
}
