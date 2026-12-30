import { clamp, damp, lerp } from '../utils/math';
import { MOVE, PITCH, STAMINA, STRIDE } from './config';
import type { Slot } from './formations';
import type { Attribute, SquadPlayer } from './squads';

export type Side = 0 | 1;
export type SkillName = 'ballRoll' | 'stepOver' | 'reverseStepOver' | 'bodyFeint' | 'dragBack' | 'roulette' | 'heelFlick' | 'lateralTouch' | 'stopTurn' | 'fakeShot' | 'fakePass' | 'knockOn' | 'ballLift';
export type ActKind = 'kick' | 'header' | 'throw' | 'tackle' | 'slide' | 'stumble' | 'fall' | 'dive' | 'rise' | 'skill' | 'control' | 'celebrate' | 'dejected' | 'gather' | 'signal';

export interface Act {
  kind: ActKind;
  t: number;
  dur: number;
  /** When boot, head or hands meet the ball. */
  at: number;
  /** Direction of the action, radians round +y. */
  yaw: number;
  foot: 'L' | 'R';
  done: boolean;
  power: number;
  style: string;
  /** Height of the ball where it is met. */
  y: number;
  /** How a kick is made: along the ground, with the heel, out of the air, or falling sideways. */
  way: 'ground' | 'heel' | 'volley' | 'scissor';
}

export type KickType = 'pass' | 'driven' | 'through' | 'loftedThrough' | 'lob' | 'highCross' | 'cross' | 'drivenCross' | 'lowCross' | 'shot' | 'finesse' | 'chip' | 'powerShot' | 'clear' | 'throw';
export interface Order {
  type: KickType;
  power: number;
  /** World direction the kicker means, unit length. */
  dx: number;
  dz: number;
  target: Footballer | null;
  /** Point meant, when the kicker has picked one (computer players and crosses). */
  spot: { x: number; z: number } | null;
  /** Shot aim across and up the goal: -1..1 from the shooter's left to right, 0..1 height. */
  aim: { x: number; y: number } | null;
  human: boolean;
  /** Seconds the order stays good while the ball is still on its way. */
  life: number;
  /** Sideways spin, -1 bends to the left, 1 to the right. */
  curl?: number;
  /** Thrown hard and flat. */
  flat?: boolean;
}

/** Where the mind of a computer-controlled player is. */
export interface Job {
  kind: 'shape' | 'press' | 'cover' | 'mark' | 'chase' | 'support' | 'run' | 'receive' | 'keep' | 'set' | 'carry';
  x: number;
  z: number;
  speed: number;
}

/** Seconds per stride (two steps) at a speed, measured from recorded gaits; `facing` is the cosine between body and travel. */
export function cadence(speed: number, facing = 1): number {
  const at = (t: readonly (readonly [number, number])[]) => {
    let i = 1;
    while (i < t.length - 1 && speed > t[i]![0]) i++;
    const [a, b] = [t[i - 1]!, t[i]!];
    return lerp(a[1], b[1], clamp((speed - a[0]) / (b[0] - a[0]), 0, 1));
  };
  const fwd = at(STRIDE.forward);
  if (facing > 0.9) return fwd;
  return facing > 0 ? lerp(at(STRIDE.side), fwd, clamp((facing - 0.45) / 0.45, 0, 1)) : lerp(at(STRIDE.side), at(STRIDE.back), clamp((-facing - 0.4) / 0.45, 0, 1));
}

export const angleDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** One footballer's body: where it is, how it moves, what it is in the middle of. No drawing and no decisions. */
export class Footballer {
  x = 0;
  z = 0;
  vx = 0;
  vz = 0;
  yaw = 0;
  /** Wanted velocity direction (unit) and speed. */
  wx = 0;
  wz = 0;
  wish = 0;
  /** Where the player means to go, before running after the ball bends the path: touches go this way. */
  readonly aim = { x: 0, z: 1, speed: 0 };
  sprint = false;
  /** World point to keep facing, for jockeying and keepers. */
  face: { x: number; z: number } | null = null;
  jockey = false;
  shield = false;
  close = false;
  stamina = 1;
  act: Act | null = null;
  order: Order | null = null;
  job: Job = { kind: 'shape', x: 0, z: 0, speed: 0 };
  /** Not on the pitch: sent off, substituted, or not needed in this drill. */
  out = false;
  /** Seconds before this player may touch the ball again. */
  cool = 0;
  touchCool = 0;
  /** Which foot last touched the ball, how long ago, for the animation. */
  touch = { foot: 'R' as 'L' | 'R', age: 9, x: 0, z: 0 };
  /** Phase of the stride, 0..1: the left foot lands at 0, the right at 0.5. Touches and pictures both follow it. */
  stride = 0;
  stepping = false;
  cards = 0;
  think = 0;
  /** Run in behind: seconds left. */
  run = 0;
  holding = false;
  /** Told to let a ball go by. */
  leave = false;
  readonly tally = { goals: 0, assists: 0, shots: 0, onTarget: 0, passes: 0, completed: 0, tackles: 0, interceptions: 0, saves: 0, fouls: 0, dribbles: 0, lost: 0, distance: 0, conceded: 0 };

  constructor(
    readonly team: Side,
    readonly index: number,
    public info: SquadPlayer,
    public slot: Slot,
  ) {}

  get keeper(): boolean {
    return this.slot.role === 'GK';
  }
  /** Rating as 0..1, dulled by tiredness. */
  skill(k: Attribute): number {
    return (this.info.attributes[k] / 99) * (1 - STAMINA.penalty * (1 - this.stamina) ** 2);
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }
  get top(): number {
    return lerp(MOVE.sprint[0], MOVE.sprint[1], this.info.attributes.sprintSpeed / 99) * (1 - STAMINA.penalty * (1 - this.stamina) ** 1.5);
  }
  /** Lighter than most, -1..1, and taller than most, -1..1: quick feet against long levers. */
  get light(): number {
    return clamp((75 - this.info.weight) / 13, -1, 1);
  }
  get tall(): number {
    return clamp((this.info.height - 1.82) / 0.12, -1, 1);
  }
  /** How hard this player is to move off the ball: strength, balance and the weight behind them. */
  get hold(): number {
    return this.skill('strength') + this.skill('balance') * 0.6 + (this.info.weight - 75) * 0.006;
  }
  /** Free to start something new. */
  get free(): boolean {
    return !this.act || this.act.kind === 'control' || (this.act.kind === 'kick' && this.act.done && this.act.t > this.act.at + 0.16);
  }
  get down(): boolean {
    const a = this.act;
    const k = a?.kind;
    if (a && (a.style === 'diving' || a.way === 'scissor')) return a.t > a.at + 0.05;
    return k === 'fall' || k === 'slide' || k === 'dive' || k === 'rise' || k === 'stumble';
  }

  start(kind: ActKind, dur: number, at: number, yaw: number, more: Partial<Act> = {}): Act {
    return (this.act = { kind, t: 0, dur, at, yaw, foot: this.info.foot, done: false, power: 0.5, style: '', y: 0.11, way: 'ground', ...more });
  }

  toward(x: number, z: number, speed: number, stop = 0.35): void {
    const dx = x - this.x;
    const dz = z - this.z;
    const d = Math.hypot(dx, dz);
    if (d < stop) {
      this.wish = 0;
      return;
    }
    this.wx = dx / d;
    this.wz = dz / d;
    // Ease in: never faster than can be stopped in the distance left.
    this.wish = Math.min(speed, Math.sqrt(2 * 5 * d));
  }

  place(x: number, z: number, yaw: number): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = this.vz = this.wish = 0;
    this.act = null;
    this.order = null;
    this.face = null;
    this.holding = this.jockey = this.shield = this.sprint = this.leave = false;
    this.cool = this.touchCool = this.run = 0;
  }

  private pace(dt: number, v: number): void {
    const kicking = this.act?.kind === 'kick' && this.act.t < this.act.at + 0.4;
    if (v < STRIDE.still && !kicking && this.wish < 1) {
      this.stepping = false;
      return;
    }
    if (!this.stepping) {
      this.stepping = true;
      // Set off with the foot on the side one is going to; straight ahead, the kicking foot's partner pushes.
      const left = this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
      const lead = Math.abs(left) > v * 0.35 ? (left > 0 ? 'L' : 'R') : this.info.foot;
      if (!kicking) this.stride = lead === 'L' ? 0.62 : 0.12;
    }
    const facing = v > 0.1 ? (this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw)) / v : 1;
    const T = kicking ? Math.min(STRIDE.kick, cadence(v, facing)) : cadence(v, facing);
    this.stride = (this.stride + dt / T) % 1;
  }

  /** Time the run-up so that the standing foot lands just before the ball is struck. */
  plant(foot: 'L' | 'R', at: number): void {
    const T = Math.min(STRIDE.kick, cadence(this.speed));
    const lands = foot === 'R' ? 0 : 0.5;
    this.stride = (((lands - Math.max(0.02, at - STRIDE.plant) / T) % 1) + 1) % 1;
    this.stepping = true;
  }

  /** One movement step. Speed is earned by accelerating and lost by braking; direction is bought with grip. */
  move(dt: number): void {
    const a = this.info.attributes;
    let wish = Math.min(this.wish, this.top);
    let grip = 1;
    const act = this.act;
    if (act) {
      act.t += dt;
      if (act.kind === 'slide' || act.kind === 'fall') {
        const v = this.speed;
        const k = v > 0 ? Math.max(0, 1 - (dt * (act.kind === 'slide' && act.t < 0.6 ? 6.5 : 12)) / v) : 0;
        this.vx *= k;
        this.vz *= k;
        wish = -1;
      } else if (act.kind === 'dive' || act.kind === 'rise') wish = -1;
      else if (act.style === 'diving' || act.way === 'scissor') {
        // In the air, then sliding on the grass.
        const v = this.speed;
        const k = v > 0 ? Math.max(0, 1 - (dt * (act.t < act.at + 0.15 ? 0.4 : 9)) / v) : 0;
        this.vx *= k;
        this.vz *= k;
        wish = -1;
      }
      else if (act.kind === 'stumble') {
        wish *= 0.35;
        grip = 0.45;
      } else if (act.kind === 'kick' || act.kind === 'header' || act.kind === 'throw') {
        wish = act.t < act.at ? Math.min(wish, Math.max(2.4, this.speed)) : wish * 0.75;
      } else if (act.kind === 'tackle') wish = Math.min(wish, 3.2);
      if (act.t >= act.dur) this.act = null;
    }
    if (wish >= 0) {
      const v = this.speed;
      const acc = lerp(MOVE.accel[0], MOVE.accel[1], a.acceleration / 99) * (1 - 0.8 * Math.pow(Math.min(1, v / this.top), 1.6)) * grip * (1 + 0.05 * this.light);
      const brake = lerp(MOVE.brake[0], MOVE.brake[1], (a.balance + a.strength) / 198) * grip * (1 + 0.05 * this.light);
      const turn = lerp(MOVE.turn[0], MOVE.turn[1], a.agility / 99) * grip * (1 + 0.06 * this.light - 0.05 * this.tall);
      const dx = this.wx * wish - this.vx;
      const dz = this.wz * wish - this.vz;
      if (v > 0.4) {
        const tx = this.vx / v;
        const tz = this.vz / v;
        const along = dx * tx + dz * tz;
        const nx = dx - along * tx;
        const nz = dz - along * tz;
        const n = Math.hypot(nx, nz);
        const l = clamp(along, -brake * dt, acc * dt);
        const m = n > 0 ? Math.min(1, (turn * dt) / n) : 0;
        this.vx += tx * l + nx * m;
        this.vz += tz * l + nz * m;
      } else {
        const d = Math.hypot(dx, dz);
        const m = d > 0 ? Math.min(1, (acc * 1.15 * dt) / d) : 0;
        this.vx += dx * m;
        this.vz += dz * m;
      }
    }
    this.x = clamp(this.x + this.vx * dt, -PITCH.halfWidth - 3.4, PITCH.halfWidth + 3.4);
    this.z = clamp(this.z + this.vz * dt, -3.8, PITCH.length + 3.8);
    const v = this.speed;
    this.tally.distance += v * dt;
    this.pace(dt, v);

    let want = this.yaw;
    if (act && this.act && (['slide', 'fall', 'dive', 'rise'].includes(act.kind) || (act.done && act.way === 'scissor'))) want = this.yaw;
    else if (act && this.act && act.kind !== 'control' && act.kind !== 'stumble' && act.kind !== 'skill') want = act.yaw;
    else if (this.face) want = Math.atan2(this.face.x - this.x, this.face.z - this.z);
    else if (v > 0.7) want = Math.atan2(this.vx, this.vz);
    else if (this.wish > 0.3) want = Math.atan2(this.wx, this.wz);
    const rate = lerp(13, 6, v / 9) * (0.8 + 0.4 * (a.agility / 99));
    this.yaw += clamp(angleDiff(want, this.yaw) * damp(14, dt), -rate * dt, rate * dt);

    // Tiredness: sprinting costs, easy movement gives a little back.
    const effort = v / this.top;
    if (effort > 0.45) this.stamina -= (dt * (effort - 0.4) * 3.2) / (STAMINA.sprintSeconds * (0.55 + 0.9 * (a.stamina / 99)));
    else if (effort < 0.35) this.stamina += dt * STAMINA.recover * (1 - effort);
    this.stamina = clamp(this.stamina, 0.05, 1);
    this.cool = Math.max(0, this.cool - dt);
    this.touchCool = Math.max(0, this.touchCool - dt);
    this.touch.age += dt;
    this.run = Math.max(0, this.run - dt);
  }
}
