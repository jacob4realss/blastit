import type { FootballButton } from '../controls/bindings';
import type { Devices } from '../controls/devices';
import { el } from './dom';
import { thumbstick, type Thumbstick } from './thumbstick';

export const SPOTS = ['stick', 'run', 'pass', 'shoot', 'through'] as const;
export type Spot = (typeof SPOTS)[number];
/** On-screen controls of the match. Places are centres in hundredths of the shorter side of the screen, from the nearer bottom corner. */
export interface TouchSettings {
  stick: 'floating' | 'fixed';
  size: number;
  opacity: number;
  deadZone: number;
  at: Record<Spot, [number, number]>;
}
export const defaultTouch = (): TouchSettings => ({ stick: 'floating', size: 1, opacity: 0.62, deadZone: 0.08, at: { stick: [27, 29], run: [15, 15.5], pass: [37, 13.5], shoot: [13.5, 39.5], through: [34.5, 35.5] } });

const icon = (d: string) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
};
const ICON = {
  pass: 'M3 12h11M10 7l5 5-5 5M20 9.2v5.6',
  shoot: 'M4 19V6h16v13M8.5 13.5l3.5-3.6 3.5 3.6M12 10v9',
  through: 'M3 17 9 11M12.5 7.5 19 5l-2 6.7M9 5v14',
  sprint: 'M4 6l6 6-6 6M11 6l6 6-6 6',
  switch: 'M4 9h13M13 5l4 4-4 4M20 15H7M11 11l-4 4 4 4',
  press: 'M3 12h6M6 8.5 9.5 12 6 15.5M21 12h-6M18 8.5 14.5 12l3.5 3.5M12 5v14',
  slide: 'M3 18h18M4 13l8 2.5L20 9M15.5 8.6 20 9l-.4 4.4',
};

type Swipe = 'up' | 'down' | 'left' | 'right';
interface Role {
  label: string;
  icon: keyof typeof ICON;
  /** What the button holds down on the pad it stands in for. */
  hold?: FootballButton;
  /** A quick press without a swipe. */
  tap?: (t: number) => void;
  swipe?: (d: Swipe, t: number, x: number, y: number) => void;
}

/** Four buttons and a stick over the match. They speak to the game as a controller would, and every finger is followed by itself. */
export class FieldPad {
  readonly root = el('div.fieldpad');
  private readonly stick: Thumbstick;
  private readonly buttons = new Map<Spot, { b: HTMLButtonElement; attack: Role; defend: Role; release: () => void }>();
  private settings: TouchSettings;
  private attack = true;
  private editing: ((done: boolean) => void) | null = null;

  constructor(
    private readonly devices: Devices,
    settings: TouchSettings,
  ) {
    this.settings = settings;
    const press = (b: FootballButton, down: boolean, t = performance.now()) => devices.touchFootball(b, down, t);
    /** The kick already being charged becomes another kind of kick when the finger slides. */
    const shape = (map: Partial<Record<Swipe, 'lift' | 'bend' | 'drive'>>) => (d: Swipe) => {
      const s = map[d];
      if (s) devices.touchShape(s);
    };
    this.stick = thumbstick({
      zone: 'fieldstick',
      radius: () => this.stick.base.clientWidth / 2,
      fixed: () => this.settings.stick === 'fixed',
      move: (x, y) => devices.touchStick('left', x, y, this.settings.deadZone),
      past: (on) => press('r2', on),
    });
    this.root.append(this.stick.zone);
    const flick = (x: number, y: number) => devices.touchFlick(x, y);
    const lean = () => {
      const { x, y } = devices.slots[0].left;
      const l = Math.hypot(x, y);
      return l > 0.3 ? ([x / l, y / l] as const) : ([1, 0] as const);
    };
    this.add('run', { label: 'Sprint', icon: 'sprint', hold: 'r2', tap: () => flick(...lean()), swipe: (_d, _t, x, y) => flick(x, y) }, { label: 'Tackle', icon: 'sprint', hold: 'r2', tap: (t) => (press('circle', true, t), press('circle', false, t + 40)) });
    this.add('pass', { label: 'Pass', icon: 'pass', hold: 'cross', swipe: shape({ up: 'lift', down: 'drive', left: 'drive' }) }, { label: 'Switch', icon: 'switch', tap: (t) => (press('l1', true, t), press('l1', false, t + 40)), hold: 'l2', swipe: (_d, _t, x, y) => flick(x, y) });
    this.add('shoot', { label: 'Shoot', icon: 'shoot', hold: 'circle', swipe: shape({ up: 'lift', left: 'bend', right: 'bend', down: 'drive' }) }, { label: 'Slide', icon: 'slide', hold: 'square' });
    this.add('through', { label: 'Through', icon: 'through', hold: 'triangle', swipe: shape({ up: 'lift', down: 'drive', left: 'drive' }) }, { label: 'Press', icon: 'press', hold: 'r1', swipe: (d) => d === 'up' && press('triangle', true) });
    this.apply(settings);
  }

  private add(spot: Spot, attack: Role, defend: Role): void {
    const b = el('button', { type: 'button', class: `fbtn ${spot}`, tabindex: -1 });
    let finger = -1;
    let role: Role = attack;
    let t0 = 0;
    let x0 = 0;
    let y0 = 0;
    let swiped = false;
    const release = (t = performance.now(), cancelled = true) => {
      if (finger < 0) return;
      finger = -1;
      b.classList.remove('held');
      if (role.hold) this.devices.touchFootball(role.hold, false, t);
      if (role.hold === 'r1') this.devices.touchFootball('triangle', false, t);
      if (!cancelled && !swiped && t - t0 < 220) role.tap?.(t);
    };
    b.addEventListener('pointerdown', (e) => {
      if (this.editing || finger >= 0) return;
      e.preventDefault();
      finger = e.pointerId;
      b.setPointerCapture(finger);
      // What it means is settled now: winning or losing the ball does not change a press under way.
      role = this.attack ? attack : defend;
      t0 = e.timeStamp;
      x0 = e.clientX;
      y0 = e.clientY;
      swiped = false;
      if (role === attack) this.devices.touchShape(null);
      b.classList.add('held');
      if (role.hold) this.devices.touchFootball(role.hold, true, e.timeStamp);
    });
    b.addEventListener('pointermove', (e) => {
      if (e.pointerId !== finger || swiped || !role.swipe) return;
      const x = e.clientX - x0;
      const y = e.clientY - y0;
      const l = Math.hypot(x, y);
      if (l < Math.max(18, b.clientWidth * 0.34)) return;
      swiped = true;
      role.swipe(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up', e.timeStamp, x / l, -y / l);
    });
    b.addEventListener('pointerup', (e) => e.pointerId === finger && release(e.timeStamp, false));
    b.addEventListener('pointercancel', (e) => e.pointerId === finger && release(e.timeStamp));
    this.buttons.set(spot, { b, attack, defend, release: () => release() });
    this.root.append(b);
    this.draw(spot);
  }

  private draw(spot: Spot): void {
    const q = this.buttons.get(spot)!;
    const r = this.attack ? q.attack : q.defend;
    q.b.replaceChildren(icon(ICON[r.icon]), el('span', {}, r.label));
    q.b.setAttribute('aria-label', r.label);
  }

  attacking(v: boolean): void {
    if (v === this.attack) return;
    this.attack = v;
    for (const s of this.buttons.keys()) this.draw(s);
  }
  /** The held button fills up with the strength of the kick. */
  power(v: number): void {
    this.root.style.setProperty('--pw', v.toFixed(2));
  }
  release(): void {
    this.stick.release();
    this.buttons.forEach((b) => b.release());
  }

  apply(s: TouchSettings): void {
    this.settings = s;
    const st = this.root.style;
    st.setProperty('--size', String(s.size));
    st.setProperty('--opacity', String(s.opacity));
    this.root.classList.toggle('fixed', s.stick === 'fixed');
    const put = (n: HTMLElement, spot: Spot) => (n.style.setProperty('--x', String(s.at[spot][0])), n.style.setProperty('--y', String(s.at[spot][1])));
    put(this.stick.base, 'stick');
    this.buttons.forEach((q, spot) => put(q.b, spot));
  }

  /** Drag every control to where it suits the hands. */
  arrange(done: () => void): void {
    if (this.editing) return;
    this.release();
    const s = this.settings;
    const key = (label: string, cls: string, run: () => void) => el('button', { type: 'button', class: cls, onclick: run }, label);
    const bar = el('div.arrange', {}, el('p', {}, 'Drag the controls to where your thumbs rest.'), key('Reset', 'tb', () => (Object.assign(s.at, defaultTouch().at), this.apply(s))), key('Done', 'tb go', () => finish()));
    const nodes: [Spot, HTMLElement][] = [['stick', this.stick.base], ...[...this.buttons].map(([k, v]) => [k, v.b] as [Spot, HTMLElement])];
    const off = new AbortController();
    for (const [spot, n] of nodes) {
      let id = -1;
      n.addEventListener('pointerdown', (e) => ((id = e.pointerId), n.setPointerCapture(id), e.preventDefault(), e.stopPropagation()), { signal: off.signal });
      n.addEventListener('pointerup', () => (id = -1), { signal: off.signal });
      n.addEventListener('pointermove', (e) => {
        if (e.pointerId !== id) return;
        const r = this.root.getBoundingClientRect();
        const u = Math.min(r.width, r.height) / 100;
        const half = n.offsetWidth / u / 2 + 1;
        const wide = r.width / u;
        const x = (spot === 'stick' ? e.clientX - r.left : r.right - e.clientX) / u;
        s.at[spot] = [Math.round(Math.min(wide * 0.62, Math.max(half, x)) * 10) / 10, Math.round(Math.min(100 - half - 12, Math.max(half, (r.bottom - e.clientY) / u)) * 10) / 10];
        this.apply(s);
      }, { signal: off.signal });
    }
    const finish = (): void => {
      off.abort();
      bar.remove();
      this.root.classList.remove('editing');
      this.editing = null;
      done();
    };
    this.editing = finish;
    this.root.classList.add('editing');
    this.root.append(bar);
  }
  get arranging(): boolean {
    return this.editing !== null;
  }
}
