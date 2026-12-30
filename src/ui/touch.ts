import type { Action, FootballButton } from '../controls/bindings';
import type { Devices } from '../controls/devices';
import { el } from './dom';

export type TouchMode = 'shoot' | 'keep' | 'replay' | 'taker' | 'skip' | 'field' | 'fieldSkip' | 'none';
export const isTouch = (): boolean => matchMedia('(pointer: coarse)').matches;

/** On-screen controls. They feed the same two sticks and button edges as a controller. */
export class Touch {
  readonly root = el('div.touch', { hidden: true });
  used = isTouch();
  private mode: TouchMode = 'none';
  private readonly releases: (() => void)[] = [];

  constructor(
    private readonly devices: Devices,
    private readonly on: { pause: () => void; angle: () => void; skip: () => void },
  ) {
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
      this.stick('left', 'zone move'),
      ...this.fieldButtons(),
      this.stick('right', 'zone dive', 'Swipe to dive'),
      button('kick', 'Kick', 'kick'),
      button('finesse', 'Finesse', 'finesse', true),
      button('panenka', 'Panenka', 'chip', true),
      button('next', 'Next taker', 'nextTaker'),
      button('skip', 'Skip', 'confirm'),
      button('ok', 'Choose', 'confirm'),
      el('button', { type: 'button', class: 'tb angle', tabindex: -1, onclick: () => this.on.angle() }, 'Angle'),
      el('button', { type: 'button', class: 'tb pause', tabindex: -1, 'aria-label': 'Pause', onclick: () => this.on.pause() }, 'II'),
    );
  }

  private readonly labels: { b: HTMLElement; attack: string; defend: string }[] = [];
  private fieldButtons(): HTMLElement[] {
    const make = (name: FootballButton, attack: string, defend: string) => {
      const b = el('button', { type: 'button', class: `tb fb ${name}`, tabindex: -1 }, attack);
      let down = false;
      const set = (v: boolean, t: number) => {
        if (v === down) return;
        down = v;
        b.classList.toggle('held', v);
        this.devices.touchFootball(name, v, t);
      };
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        set(true, e.timeStamp);
      });
      for (const k of ['pointerup', 'pointercancel'] as const) b.addEventListener(k, (e) => set(false, e.timeStamp));
      this.releases.push(() => set(false, performance.now()));
      this.labels.push({ b, attack, defend });
      return b;
    };
    const skill = el('button', { type: 'button', class: 'tb fb skill', tabindex: -1 }, 'Skill');
    skill.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      // The way the thumb is pushing, or a step to the side when it rests.
      const { x, y } = this.devices.slots[0].left;
      const l = Math.hypot(x, y);
      this.devices.touchFlick(l > 0.3 ? x / l : 1, l > 0.3 ? y / l : 0);
    });
    return [make('cross', 'Pass', 'Contain'), make('circle', 'Shoot', 'Tackle'), make('square', 'Lob', 'Slide'), make('triangle', 'Through', 'Keeper'), make('l1', 'Run', 'Switch'), skill, el('button', { type: 'button', class: 'tb fskip', tabindex: -1, onclick: () => this.on.skip() }, 'Skip')];
  }
  /** The held button fills up with the strength of the kick. */
  power(v: number): void {
    this.root.style.setProperty('--pw', v.toFixed(2));
  }
  /** Button names follow whether we have the ball. */
  attacking(v: boolean): void {
    for (const l of this.labels) {
      const t = v ? l.attack : l.defend;
      if (l.b.textContent !== t) l.b.textContent = t;
    }
  }

  /** A stick that appears wherever the thumb lands. */
  private stick(side: 'left' | 'right', cls: string, hint = ''): HTMLElement {
    const knob = el('i');
    const base = el('div.base', {}, knob);
    const zone = el('div', { class: cls }, base, hint ? el('span', {}, hint) : null);
    let id = -1;
    let ox = 0;
    let oy = 0;
    const R = 56;
    // Dragging well past the rim sprints: one thumb runs, the other plays.
    let fast = false;
    const sprint = (v: boolean) => {
      if (v === fast || side !== 'left') return;
      fast = v;
      base.classList.toggle('fast', v);
      this.devices.touchFootball('r2', v, performance.now());
    };
    const end = () => {
      id = -1;
      base.classList.remove('on');
      this.devices.touchStick(side, 0, 0);
      sprint(false);
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id >= 0) return;
      e.preventDefault();
      id = e.pointerId;
      zone.setPointerCapture(id);
      const r = zone.getBoundingClientRect();
      ox = e.clientX;
      oy = e.clientY;
      base.style.left = `${ox - r.left}px`;
      base.style.top = `${oy - r.top}px`;
      knob.style.transform = '';
      base.classList.add('on');
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      let x = (e.clientX - ox) / R;
      let y = (e.clientY - oy) / R;
      const far = Math.hypot(x, y);
      sprint(far > (fast ? 1.15 : 1.4));
      const m = Math.max(1, far);
      x /= m;
      y /= m;
      knob.style.transform = `translate(${x * R}px, ${y * R}px)`;
      this.devices.touchStick(side, x, y);
    });
    for (const k of ['pointerup', 'pointercancel'] as const) zone.addEventListener(k, (e) => e.pointerId === id && end());
    this.releases.push(end);
    return zone;
  }

  show(mode: TouchMode): void {
    const m = this.used ? mode : 'none';
    if (m === this.mode) return;
    this.mode = m;
    this.releases.forEach((f) => f());
    this.root.hidden = m === 'none';
    this.root.dataset.mode = m;
  }
}
