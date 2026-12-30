import { INPUT } from '../core/config';
import type { PlayerInput } from '../gameplay/match';
import { idleInput } from '../gameplay/match';
import { clamp, lerp } from '../utils/math';
import { ACTIONS, AXES, DEFAULT_FOOTBALL_KEYS, DEFAULT_FOOTBALL_PAD, DEFAULT_KEYS, DEFAULT_PAD, FOOTBALL_AXES, FOOTBALL_BUTTONS, type Action, type Axis, type FootballAxis, type FootballButton, type FootballKeys, type FootballPad, type KeyMap, type PadMap } from './bindings';
import type { FootballInput } from '../football/human';
import { shapeStick, type StickTuning } from './stick';

export interface ControlSettings {
  pad: PadMap;
  keys: [KeyMap, KeyMap];
  footballPad: FootballPad;
  footballKeys: [FootballKeys, FootballKeys];
  /** The first controller belongs to the second player. */
  swapPads: boolean;
  stick: StickTuning;
  invertY: boolean;
  haptics: boolean;
  mouse: boolean;
}
export const defaultControls = (): ControlSettings => ({
  pad: { ...DEFAULT_PAD },
  keys: [{ ...DEFAULT_KEYS[0] }, { ...DEFAULT_KEYS[1] }],
  footballPad: { ...DEFAULT_FOOTBALL_PAD },
  footballKeys: [{ ...DEFAULT_FOOTBALL_KEYS[0] }, { ...DEFAULT_FOOTBALL_KEYS[1] }],
  swapPads: false,
  stick: { deadZone: INPUT.deadZone, outer: INPUT.outerDeadZone, curve: INPUT.curve, sensitivity: INPUT.sensitivity },
  invertY: false,
  haptics: true,
  mouse: true,
});

const KICKS: ReadonlySet<FootballButton> = new Set(['cross', 'circle', 'square', 'triangle']);

type Name = Action | Axis;
interface Edge {
  slot: number;
  name: Name;
  down: boolean;
  /** performance.now() time base, milliseconds. */
  t: number;
}

export interface PadInfo {
  index: number;
  id: string;
  isSony: boolean;
  standard: boolean;
}

/** The same two people in eleven-a-side play, with their own button names. */
class FieldSlot {
  readonly held = new Set<FootballButton>();
  readonly axes = new Set<FootballAxis>();
  readonly edges: { button: FootballButton; down: boolean; t: number }[] = [];
  /** A flick of the skill stick asked for by an on-screen button: direction and time left, seconds. */
  flick = { x: 0, y: 0, left: 0 };
  /** What right and up mean on the grass for the stick as it is held now, and how it was held when that was settled. */
  readonly frame = { right: { x: 0, z: -1 }, up: { x: -1, z: 0 }, x: 0, y: 0 };
  shape: FootballInput['shape'] = null;
}

class Slot {
  readonly held = new Set<Name>();
  readonly pressed = new Map<Name, number>();
  left = { x: 0, y: 0 };
  right = { x: 0, y: 0 };
  l2 = 0;
  r2 = 0;
  kx = 0;
  ky = 0;
  diveReady = true;
  pending: { x: number; y: number; t: number } | null = null;
}

/**
 * Collects every device into two player slots. Button changes are queued with their own timestamps and
 * replayed into the simulation tick they belong to, so input precision does not depend on frame rate.
 */
export class Devices {
  readonly slots = [new Slot(), new Slot()] as const;
  readonly field = [new FieldSlot(), new FieldSlot()] as const;
  readonly pads: PadInfo[] = [];
  /** Which pad index drives each player slot; null means keyboard only. */
  readonly assigned: [number | null, number | null] = [null, null];
  settings: ControlSettings;
  /** What was used last decides which interface is on the screen. */
  lastDevice: 'pad' | 'keyboard' | 'touch' = 'keyboard';
  /** Mouse aim as a stick deflection, provided by the view because it needs the camera. */
  pointer: { x: number; y: number } | null = null;
  onPadChange: (() => void) | null = null;
  /** While remapping, the next raw press goes here instead of into the game. */
  capture: ((src: 'pad' | 'key', code: number | string) => void) | null = null;
  /** True for the frame in which a pad press was consumed by remapping. */
  captured = false;
  private readonly queue: Edge[] = [];
  private readonly padButtons = new Map<number, boolean[]>();
  private readonly off: (() => void)[] = [];
  /** Two players share the keyboard only in local matches. */
  twoPlayers = false;

  constructor(settings: ControlSettings, target: Window = window) {
    this.settings = settings;
    const on = <K extends keyof WindowEventMap>(k: K, fn: (e: WindowEventMap[K]) => void) => {
      target.addEventListener(k, fn);
      this.off.push(() => target.removeEventListener(k, fn));
    };
    on('keydown', (e) => {
      if (this.capture) {
        // The key being bound must not also drive the menu.
        e.preventDefault();
        e.stopImmediatePropagation();
        const c = this.capture;
        this.capture = null;
        c('key', e.code);
        return;
      }
      if (e.repeat) return;
      if ((e.target as HTMLElement)?.matches?.('input,select')) return;
      if (this.key(e.code, true, e.timeStamp)) this.lastDevice = 'keyboard';
      if (['Space', 'ArrowUp', 'ArrowDown', 'Slash'].includes(e.code)) e.preventDefault();
    });
    on('keyup', (e) => this.key(e.code, false, e.timeStamp));
    on('blur', () => this.releaseAll());
    on('gamepadconnected', (e) => this.connect(e.gamepad));
    on('gamepaddisconnected', (e) => this.disconnect(e.gamepad.index));
  }

  /** On-screen controls act as player one's controller. */
  touchStick(side: 'left' | 'right', x: number, y: number, deadZone = this.settings.stick.deadZone): void {
    const t = { ...this.settings.stick, deadZone };
    this.slots[0][side] = shapeStick(x, side === 'left' && this.settings.invertY ? y : -y, side === 'left' ? t : { ...t, curve: 1, sensitivity: 1 });
  }
  touchButton(name: Action, down: boolean, t: number): void {
    this.queue.push({ slot: 0, name, down, t });
  }

  touchFootball(button: FootballButton, down: boolean, t: number): void {
    this.press(0, button, down, t);
  }
  touchFlick(x: number, y: number): void {
    this.field[0].flick = { x, y, left: 0.14 };
  }
  touchShape(shape: FootballInput['shape']): void {
    this.field[0].shape = shape;
  }
  private press(slot: number, button: FootballButton, down: boolean, t: number): void {
    this.field[slot]!.edges.push({ button, down, t });
  }

  /** Eleven-a-side input for the tick that ends at `t`. `right` and `up` are the picture's directions on the grass. */
  sampleField(slotIndex: 0 | 1, t: number, dt: number, right: { x: number; z: number }, up: { x: number; z: number }): FootballInput {
    const s = this.slots[slotIndex];
    const f = this.field[slotIndex];
    const edges: { button: FootballButton; down: boolean }[] = [];
    for (let i = 0; i < f.edges.length; ) {
      const e = f.edges[i]!;
      if (e.t > t) {
        i++;
        continue;
      }
      if (e.down !== f.held.has(e.button)) {
        edges.push(e);
        if (e.down) f.held.add(e.button);
        else f.held.delete(e.button);
      }
      f.edges.splice(i, 1);
    }
    const a = (n: FootballAxis) => +f.axes.has(n);
    let x = s.left.x || a('moveRight') - a('moveLeft');
    let y = (this.settings.invertY ? -s.left.y : s.left.y) || a('moveUp') - a('moveDown');
    const l = Math.hypot(x, y);
    if (l > 1) (x /= l), (y /= l);
    // The picture has cut to another side with the stick held: it goes on meaning the same way on the grass until it is moved.
    const was = f.frame;
    if (l < 0.2 || was.up.x * up.x + was.up.z * up.z > 0.7 || (x * was.x + y * was.y) / (Math.min(1, l) * Math.hypot(was.x, was.y) || 1) < 0.8) {
      Object.assign(was.right, right);
      Object.assign(was.up, up);
      was.x = x;
      was.y = y;
    }
    let u = s.right.x || a('skillRight') - a('skillLeft');
    let v = s.right.y || a('skillUp') - a('skillDown');
    if (f.flick.left > 0) {
      f.flick.left -= dt;
      u = f.flick.x;
      v = f.flick.y;
    }
    const { shape } = f;
    // It belongs to one press only.
    if (edges.some((e) => !e.down && KICKS.has(e.button))) f.shape = null;
    return { shape, mx: was.right.x * x + was.up.x * y, mz: was.right.z * x + was.up.z * y, rx: right.x * u + up.x * v, rz: right.z * u + up.z * v, held: f.held, edges };
  }

  pointerButton(down: boolean, t: number): void {
    if (this.settings.mouse) this.queue.push({ slot: 0, name: 'kick', down, t });
  }

  private key(code: string, down: boolean, t: number): boolean {
    let used = false;
    this.settings.footballKeys.forEach((map, i) => {
      if (i === 1 && !this.twoPlayers) return;
      const taken = i === 0 && this.twoPlayers && Object.values(this.settings.footballKeys[1]).includes(code);
      if (taken) return;
      for (const n of FOOTBALL_BUTTONS) if (map[n] === code) (used = true), this.press(i, n, down, t);
      for (const n of FOOTBALL_AXES) if (map[n] === code) (used = true), down ? this.field[i]!.axes.add(n) : this.field[i]!.axes.delete(n);
    });
    this.settings.keys.forEach((map, i) => {
      if (i === 1 && !this.twoPlayers) {
        // Playing alone, arrow keys are simply a second way to aim.
        const axis = AXES.find((a) => map[a] === code);
        if (axis) {
          this.queue.push({ slot: 0, name: axis, down, t });
          used = true;
        }
        return;
      }
      for (const n of [...ACTIONS, ...AXES]) if (map[n] === code) {
        this.queue.push({ slot: i, name: n, down, t });
        used = true;
      }
    });
    return used;
  }

  releaseAll(): void {
    this.queue.length = 0;
    for (const s of this.slots) {
      s.held.clear();
      s.pressed.clear();
    }
    for (const f of this.field) {
      f.held.clear();
      f.axes.clear();
      f.edges.length = 0;
      f.flick.left = 0;
      f.shape = null;
    }
  }

  private connect(p: Gamepad): void {
    if (this.pads.some((q) => q.index === p.index)) return;
    this.pads.push({ index: p.index, id: p.id, isSony: /054c|dualshock|dualsense|wireless controller|playstation/i.test(p.id), standard: p.mapping === 'standard' });
    this.assign();
  }
  private disconnect(index: number): void {
    const i = this.pads.findIndex((p) => p.index === index);
    if (i >= 0) this.pads.splice(i, 1);
    this.padButtons.delete(index);
    this.releaseAll();
    this.assign();
  }
  /** Hand controllers to players again, after a change of settings or number of players. */
  assign(): void {
    const [a, b] = this.pads;
    const swap = this.settings.swapPads && this.twoPlayers;
    this.assigned[swap ? 1 : 0] = a?.index ?? null;
    this.assigned[swap ? 0 : 1] = b?.index ?? null;
    if (a) this.lastDevice = 'pad';
    this.onPadChange?.();
  }

  /** Read pads once per frame. Button changes are stamped with the driver's own time when it provides one. */
  poll(now: number): void {
    this.captured = false;
    const list = navigator.getGamepads?.() ?? [];
    for (const p of list) if (p && !this.pads.some((q) => q.index === p.index)) this.connect(p);
    for (const info of [...this.pads]) {
      const p = list[info.index];
      if (!p || !p.connected) {
        this.disconnect(info.index);
        continue;
      }
      const slot = this.assigned.indexOf(info.index);
      const before = this.padButtons.get(info.index) ?? [];
      const after = p.buttons.map((b, i) => (i === 6 || i === 7 ? b.value > INPUT.triggerThreshold : b.pressed));
      this.padButtons.set(info.index, after);
      const stamp = p.timestamp > now - 100 && p.timestamp <= now ? p.timestamp : now;
      after.forEach((down, i) => {
        if (down === !!before[i]) return;
        this.lastDevice = 'pad';
        if (down && this.capture) {
          const c = this.capture;
          this.capture = null;
          this.captured = true;
          c('pad', i);
          return;
        }
        if (slot < 0) return;
        for (const a of ACTIONS) if (this.settings.pad[a] === i) this.queue.push({ slot, name: a, down, t: stamp });
        for (const b of FOOTBALL_BUTTONS) if (this.settings.footballPad[b] === i) this.press(slot, b, down, stamp);
      });
      if (slot < 0) continue;
      const s = this.slots[slot as 0 | 1];
      const t = this.settings.stick;
      const inv = this.settings.invertY ? 1 : -1;
      s.left = shapeStick(p.axes[0] ?? 0, (p.axes[1] ?? 0) * inv, t);
      s.right = shapeStick(p.axes[2] ?? 0, -(p.axes[3] ?? 0), { ...t, curve: 1, sensitivity: 1 });
      s.l2 = p.buttons[6]?.value ?? 0;
      s.r2 = p.buttons[7]?.value ?? 0;
      if (Math.hypot(s.left.x, s.left.y) > 0.5) this.lastDevice = 'pad';
    }
  }

  /**
   * Input for the simulation tick that ends at real time `t` (ms).
   * `mirror` is true when the camera faces out from the goal, so screen-right is world -x.
   */
  sample(slotIndex: 0 | 1, t: number, dt: number, mirror: boolean): PlayerInput {
    const s = this.slots[slotIndex];
    s.pressed.clear();
    for (let i = 0; i < this.queue.length; ) {
      const e = this.queue[i]!;
      if (e.slot !== slotIndex || e.t > t) {
        i++;
        continue;
      }
      if (e.down) {
        s.held.add(e.name);
        if (!s.pressed.has(e.name)) s.pressed.set(e.name, Math.max(0, (t - e.t) / 1000));
      } else s.held.delete(e.name);
      this.queue.splice(i, 1);
    }
    const out = idleInput();
    const h = (n: Name) => s.held.has(n);
    // Keys ramp like a thumb on a stick.
    const kx = +h('right') - +h('left');
    const ky = +h('up') - +h('down');
    const step = INPUT.keyboardRamp * dt;
    const toward = (v: number, w: number) => (w === 0 ? v * Math.exp(-6 * dt) : v + clamp(w - v, -step * 0.55, step * 0.55));
    s.kx = toward(s.kx, kx);
    s.ky = toward(s.ky, ky);
    let ax = Math.abs(s.left.x) + Math.abs(s.left.y) > 0 ? s.left.x : Math.abs(s.kx) > 0.01 ? s.kx : 0;
    let ay = Math.abs(s.left.x) + Math.abs(s.left.y) > 0 ? s.left.y : Math.abs(s.ky) > 0.01 ? s.ky : 0;
    if (slotIndex === 0 && this.pointer && this.settings.mouse && ax === 0 && ay === 0 && this.assigned[0] === null) {
      ax = this.pointer.x;
      ay = this.pointer.y;
    }
    const c = out.shoot;
    c.aimX = ax;
    c.aimY = ay;
    c.startX = clamp(s.right.x + +h('startRight') - +h('startLeft'), -1, 1);
    c.kick = h('kick');
    c.kickPressedAgo = s.pressed.get('kick') ?? null;
    c.finesse = h('finesse');
    c.chip = h('chip');
    c.slow = Math.max(s.l2, +h('slow'));
    c.fast = Math.max(s.r2, +h('fast'));

    const side = mirror ? -1 : 1;
    const k = out.keep;
    k.move = side * (s.left.x || kx);
    k.raise = h('raise');
    k.point = h('point') ? Math.sign(k.move) || 1 : 0;
    k.distract = h('distract');
    k.intimidate = h('intimidate');
    k.dive = this.diveFrom(s, slotIndex, t, side, kx, ky);
    out.confirm = s.pressed.has('confirm');
    out.nextTaker = s.pressed.has('nextTaker');
    return out;
  }

  /** Right-stick flick, or direction plus kick on keys, or a mouse click at a spot in the goal. */
  private diveFrom(s: Slot, slot: number, t: number, side: number, kx: number, ky: number): { x: number; y: number } | null {
    const m = Math.hypot(s.right.x, s.right.y);
    if (m < 0.3) {
      s.diveReady = true;
      s.pending = null;
    } else if (s.diveReady) {
      // Wait a few milliseconds for the flick to finish so a diagonal is not read as its first component.
      s.pending ??= { x: 0, y: 0, t };
      s.pending.x = s.right.x;
      s.pending.y = s.right.y;
      if (m > 0.92 || t - s.pending.t > 45) {
        s.diveReady = false;
        return diveTarget(s.pending.x * side, s.pending.y);
      }
    }
    if (s.pressed.has('kick') && this.assigned[slot] === null) {
      if (kx === 0 && ky === 0 && slot === 0 && this.pointer && this.settings.mouse) return diveTarget(this.pointer.x * side * 1.25, this.pointer.y * 1.2);
      return diveTarget(kx * side, ky);
    }
    return null;
  }

  rumble(slot: 0 | 1, strong: number, weak: number, ms: number): void {
    if (!this.settings.haptics) return;
    const i = this.assigned[slot];
    const p = i === null ? null : navigator.getGamepads()[i];
    // Browsers differ in what they expose, and some throw instead of rejecting.
    try {
      p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch(() => undefined);
    } catch {
      // No vibration here; the game does not need it.
    }
  }

  dispose(): void {
    this.off.forEach((f) => f());
  }
}

/** Stick direction to a spot in the goal. A vertical flick stays central; any sideways lean commits to a dive. */
export function diveTarget(x: number, y: number): { x: number; y: number } {
  const ax = Math.abs(x);
  const height = y > 0.25 ? lerp(1.2, 2.15, clamp((y - 0.25) / 0.6, 0, 1)) : y < -0.25 ? lerp(0.7, 0.22, clamp((-y - 0.25) / 0.6, 0, 1)) : 0.9;
  if (ax < 0.28) return { x: 0, y: y < -0.25 ? 0.25 : y > 0.25 ? 2.3 : 1.1 };
  return { x: Math.sign(x) * lerp(1.5, 3.05, clamp((ax - 0.28) / 0.6, 0, 1)), y: height };
}
