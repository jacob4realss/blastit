import type { FootballButton } from '../controls/bindings';
import type { Devices } from '../controls/devices';
import { el } from './dom';
import { thumbstick, type Thumbstick } from './thumbstick';

export const SPOTS = ['stick', 'run', 'pass', 'shoot', 'through', 'extra'] as const;
export type Spot = (typeof SPOTS)[number];
/** On-screen controls of the match. Places are centres in hundredths of the shorter side of the screen, from the nearer bottom corner. */
export interface TouchSettings {
  stick: 'floating' | 'fixed';
  size: number;
  opacity: number;
  deadZone: number;
  at: Record<Spot, [number, number]>;
}
export const defaultTouch = (): TouchSettings => ({ stick: 'floating', size: 1, opacity: 0.62, deadZone: 0.08, at: { stick: [27, 29], run: [15, 15.5], pass: [37, 13.5], shoot: [13.5, 39.5], through: [34.5, 35.5], extra: [12, 60.5] } });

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
  runner: 'M4 19c2-6 6-9 13-10M12.5 5.5 17.5 9l-3 5M4 9.5V5h4.5',
  glove: 'M7 20v-5l-2.5-4 1.8-1L8.5 12V5h2v5-6h2.2v6-5h2v5.5-4h1.8V15l-1.5 5z',
  dive: 'M3 19h18M4 15.5 13 9l5-1M13 9l1.5 5 5 1M17.8 5.3a1.4 1.4 0 1 0 .1 0',
  drop: 'M12 4v10M8 10.5l4 4 4-4M5 19.5h14',
  throw: 'M5 19 14 10M9.5 9.5H14.5V14.5M18.2 3.6a2.2 2.2 0 1 0 .1 0',
};

type Swipe = 'up' | 'down' | 'left' | 'right';
interface Role {
  label: string;
  icon: keyof typeof ICON;
  /** What the button holds down on the pad it stands in for. */
  hold?: FootballButton;
  /** The moment the finger lands. */
  down?: (t: number) => void;
  /** A quick press without a swipe. */
  tap?: (t: number) => void;
  swipe?: (d: Swipe, t: number, x: number, y: number) => void;
}

/** What the person is doing: on the ball, without it, being the goalkeeper, or holding the ball as one. */
export const DUTIES = ['attack', 'defend', 'goalie', 'hands'] as const;
export type Duty = (typeof DUTIES)[number];

/** Five buttons and a stick over the match. They speak to the game as a controller would, and every finger is followed by itself. */
export class FieldPad {
  readonly root = el('div.fieldpad');
  private readonly stick: Thumbstick;
  private readonly buttons = new Map<Spot, { b: HTMLButtonElement; roles: Record<Duty, Role>; release: () => void }>();
  private settings: TouchSettings;
  private duty: Duty = 'attack';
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
    const tap = (b: FootballButton) => (t: number) => (press(b, true, t), press(b, false, t + 40));
    const switching: Role = { label: 'Switch', icon: 'switch', tap: tap('l1'), hold: 'l2', swipe: (_d, _t, x, y) => flick(x, y) };
    this.add('run', {
      attack: { label: 'Sprint', icon: 'sprint', hold: 'r2', tap: () => flick(...lean()), swipe: (_d, _t, x, y) => flick(x, y) },
      defend: { label: 'Tackle', icon: 'sprint', hold: 'r2', tap: tap('circle') },
      goalie: { label: 'Sprint', icon: 'sprint', hold: 'r2' },
      hands: { label: 'Sprint', icon: 'sprint', hold: 'r2' },
    });
    this.add('pass', {
      attack: { label: 'Pass', icon: 'pass', hold: 'cross', swipe: shape({ up: 'lift', down: 'drive', left: 'drive' }) },
      defend: switching,
      // Back to a player with a tap; held, the goalkeeper finds the place alone.
      goalie: { label: 'Player', icon: 'switch', hold: 'l1' },
      hands: { label: 'Throw', icon: 'throw', hold: 'cross', swipe: shape({ down: 'drive', left: 'drive', up: 'drive' }) },
    });
    this.add('shoot', {
      attack: { label: 'Shoot', icon: 'shoot', hold: 'circle', swipe: shape({ up: 'lift', left: 'bend', right: 'bend', down: 'drive' }) },
      defend: { label: 'Slide', icon: 'slide', hold: 'square' },
      // Where the thumb leans, or whatever can get in the way of the ball.
      goalie: { label: 'Dive', icon: 'dive', down: (t) => (Math.hypot(devices.slots[0].left.x, devices.slots[0].left.y) > 0.3 ? flick(...lean()) : tap('circle')(t)) },
      hands: { label: 'Kick', icon: 'shoot', hold: 'circle', swipe: shape({ down: 'drive', left: 'drive' }) },
    });
    this.add('through', {
      attack: { label: 'Through', icon: 'through', hold: 'triangle', swipe: shape({ up: 'lift', down: 'drive', left: 'drive' }) },
      defend: { label: 'Press', icon: 'press', hold: 'r1' },
      goalie: { label: 'Rush', icon: 'press', hold: 'triangle' },
      hands: { label: 'Drop', icon: 'drop', hold: 'triangle' },
    });
    this.add('extra', {
      attack: { label: 'Run', icon: 'runner', hold: 'l1', swipe: (_d, _t, x, y) => flick(x, y) },
      defend: { label: 'Keeper', icon: 'glove', hold: 'triangle', swipe: (d, t) => d === 'up' && (press('triangle', false, t), tap('pad')(t)) },
      goalie: { label: 'Grab', icon: 'glove', down: (t) => tap('square')(t) },
      hands: { label: 'Short', icon: 'runner', hold: 'l1' },
    });
    this.apply(settings);
  }

  private add(spot: Spot, roles: Record<Duty, Role>): void {
    const b = el('button', { type: 'button', class: `fbtn ${spot}`, tabindex: -1 });
    let finger = -1;
    let role: Role = roles.attack;
    let t0 = 0;
    let x0 = 0;
    let y0 = 0;
    let swiped = false;
    const release = (t = performance.now(), cancelled = true) => {
      if (finger < 0) return;
      finger = -1;
      b.classList.remove('held');
      if (role.hold) this.devices.touchFootball(role.hold, false, t);
      if (!cancelled && !swiped && t - t0 < 220) role.tap?.(t);
    };
    b.addEventListener('pointerdown', (e) => {
      if (this.editing || finger >= 0) return;
      e.preventDefault();
      finger = e.pointerId;
      b.setPointerCapture(finger);
      // What it means is settled now: winning or losing the ball does not change a press under way.
      role = roles[this.duty];
      t0 = e.timeStamp;
      x0 = e.clientX;
      y0 = e.clientY;
      swiped = false;
      if (this.duty === 'attack' || this.duty === 'hands') this.devices.touchShape(null);
      b.classList.add('held');
      if (role.hold) this.devices.touchFootball(role.hold, true, e.timeStamp);
      role.down?.(e.timeStamp);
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
    this.buttons.set(spot, { b, roles, release: () => release() });
    this.root.append(b);
    this.draw(spot);
  }

  private draw(spot: Spot): void {
    const q = this.buttons.get(spot)!;
    const r = q.roles[this.duty];
    q.b.replaceChildren(icon(ICON[r.icon]), el('span', {}, r.label));
    q.b.setAttribute('aria-label', r.label);
  }

  /** The buttons say what they do just now. */
  doing(d: Duty): void {
    if (d === this.duty) return;
    this.duty = d;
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
