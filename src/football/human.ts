import { clamp, lerp } from '../utils/math';
import { ATTACKING, DEFENDING, KICK, MOVE, PITCH, type Mentality } from './config';
import { angleDiff, type Footballer, type KickType, type Order, type Side, type SkillName } from './footballer';
import type { FootballMatch } from './match';

/** Buttons by their place on a PlayStation pad. Keyboard and touch are translated to the same names. */
export const BUTTONS = ['cross', 'circle', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2', 'l3', 'r3', 'up', 'down', 'left', 'right'] as const;
export type Button = (typeof BUTTONS)[number];
export interface FootballInput {
  /** Left stick in world axes, length up to 1: the picture's directions are already worked out. */
  mx: number;
  mz: number;
  rx: number;
  rz: number;
  held: ReadonlySet<Button>;
  /** Presses and releases since the last tick, in order. */
  edges: readonly { button: Button; down: boolean }[];
  /** A finger slid while it held a kick: up in the air, round the corner, or hard and low. Pads use L1 and R1 for the same. */
  shape?: 'lift' | 'bend' | 'drive' | null;
}
const NONE: ReadonlySet<Button> = new Set();
export const idleFootball = (): FootballInput => ({ mx: 0, mz: 0, rx: 0, rz: 0, held: NONE, edges: [] });
export type PassHelp = 'assisted' | 'semi' | 'manual';

type Charge = { button: 'cross' | 'circle' | 'square' | 'triangle'; t: number; l1: boolean; r1: boolean };
/** A press or a stick shape that came a moment too early to mean anything yet. */
type Waiting = { at: number; charge?: Charge; up?: boolean; shape?: FootballInput['shape']; skill?: { name: SkillName; side: number }; tackle?: boolean; slide?: boolean };

/** One person's control of one side: who they control and what their buttons mean right now. */
export class Human {
  player: Footballer;
  charge: Charge | null = null;
  private lastSwitch = 0;
  private idle = 0;
  private lastSquare = -9;
  private gesture: string[] = [];
  private gestureT = 0;
  /** Suggestion for the marker of the player L1 would pick. */
  next: Footballer | null = null;
  private lastOpp = false;
  private tacticT = 0;
  private waiting: Waiting | null = null;

  constructor(
    private readonly m: FootballMatch,
    readonly slot: 0 | 1,
    readonly team: Side,
  ) {
    this.player = m.teams[team][10] ?? m.teams[team][1]!;
  }

  /** Bar for the HUD, 0..1. */
  get power(): number {
    return this.charge ? clamp(this.charge.t / this.full(this.charge.button), 0, 1) : (this.player.order?.power ?? 0);
  }
  private full(b: Charge['button']): number {
    return b === 'circle' ? KICK.charge.shot : b === 'square' ? KICK.charge.lob : KICK.charge.pass;
  }

  reset(): void {
    this.charge = null;
    this.waiting = null;
    this.gesture = [];
    this.m.guards[this.team].rush = false;
    this.m.brains[this.team].second = false;
  }
  lost(p: Footballer): void {
    if (this.player === p) this.take(this.best(null) ?? this.m.active(this.team)[1]!);
  }

  take(p: Footballer): void {
    if (p === this.player || p.out) return;
    this.player = p;
    this.lastSwitch = this.m.time;
    p.wish = 0;
    this.m.events.emit('switched', { slot: this.slot, player: p });
  }

  /** The most useful player to have next: quick to the ball, goal side, not on the ground. */
  private best(not: Footballer | null, dir?: { x: number; z: number }): Footballer | null {
    const { m } = this;
    const b = m.path.at(0.5);
    const from = this.player;
    let out: Footballer | null = null;
    let s = Infinity;
    for (const p of m.active(this.team)) {
      if (p === not || p.keeper) continue;
      const d = Math.hypot(p.x - b.x, p.z - b.z);
      let v = d + (p.down ? 8 : 0) + (m.possession !== this.team && m.ahead(this.team, p.z) > m.ahead(this.team, b.z) + 1 ? 6 : 0) - 0.4 * (p.vx * (b.x - p.x) + p.vz * (b.z - p.z)) / (d + 0.5);
      if (dir) {
        const dx = p.x - from.x;
        const dz = p.z - from.z;
        const l = Math.hypot(dx, dz) || 1;
        const cos = (dx * dir.x + dz * dir.z) / l;
        if (cos < 0.5) continue;
        v = l * (2.2 - cos * 1.4);
      }
      if (v < s) (s = v), (out = p);
    }
    return out;
  }

  update(i: FootballInput, dt: number): void {
    const { m } = this;
    const { held } = i;
    const setPiece = m.setPiece;
    this.tacticT = Math.max(0, this.tacticT - dt);
    for (const e of i.edges) if (e.down) this.tactics(e.button);
    this.follow();
    const p = this.player;
    this.next = m.possession === this.team && m.carrier ? null : this.best(p);
    const attack = this.attacking();
    const stick = Math.min(1, Math.hypot(i.mx, i.mz));
    const mx = stick > 0 ? i.mx / Math.max(stick, 1e-6) : 0;
    const mz = stick > 0 ? i.mz / Math.max(stick, 1e-6) : 0;
    this.idle = stick > 0.2 ? 0 : this.idle + dt;

    if (setPiece) {
      if (m.restart?.taker === p) m.setup.steer(i);
      this.buttons(i, attack, mx, mz, stick);
      if (this.charge) this.charge.t += dt;
      if (m.restart?.taker !== p) this.run(p, stick * 0.6, mx, mz, held, false);
      return;
    }
    this.run(p, stick, mx, mz, held, attack);
    if (attack) this.gestures(i, dt);
    else if (Math.hypot(i.rx, i.rz) > 0.7 && this.gestureT <= 0) {
      // Right stick in defence: the player in that direction.
      const l = Math.hypot(i.rx, i.rz);
      const q = this.best(p, { x: i.rx / l, z: i.rz / l });
      if (q) this.take(q);
      this.gestureT = 0.35;
    } else if (Math.hypot(i.rx, i.rz) < 0.4) this.gestureT = 0;
    else this.gestureT -= dt;
    this.early(i, attack, mx, mz, stick);
    this.buttons(i, attack, mx, mz, stick);
    if (this.charge) {
      this.charge.t += dt;
      if (this.charge.t > this.full(this.charge.button) * 1.35) this.release(this.charge, i, mx, mz, stick);
    }
    const defend = !attack && m.live;
    m.guards[this.team].rush = defend && held.has('triangle');
    m.brains[this.team].second = defend && held.has('r1');
    // Contain: stay between the ball and the goal without having to steer.
    if (defend && held.has('cross') && m.carrier && m.carrier.team !== this.team) this.contain(p, stick);
  }

  /** What was pressed just before it could count is done now, as if it had been pressed in time. */
  private early(i: FootballInput, attack: boolean, mx: number, mz: number, stick: number): void {
    const { m } = this;
    const w = this.waiting;
    if (!w) return;
    if (m.time - w.at > m.options.buffer) {
      this.waiting = null;
      return;
    }
    const p = this.player;
    if (w.charge && attack && !this.charge) {
      this.waiting = null;
      w.charge.t += m.time - w.at;
      if (w.up) this.release(w.charge, { ...i, shape: w.shape ?? i.shape ?? null }, mx, mz, stick);
      else if (i.held.has(w.charge.button)) this.charge = w.charge;
    } else if (w.skill && m.carrier === p && p.free) {
      if (m.play.skill(p, w.skill.name, w.skill.side)) this.waiting = null;
    } else if (w.tackle && !attack && p.free) {
      this.waiting = null;
      m.play.tackle(p, !!w.slide);
    }
  }

  /** Buttons mean passing and shooting while our side has the ball, or is first to a loose one. */
  attacking(): boolean {
    const { m } = this;
    if (m.setPiece) return m.restart?.team === this.team;
    if (m.carrier) return m.carrier.team === this.team;
    if (this.player.holding) return true;
    const s = m.play.pass;
    if (s) return s.team === this.team;
    if (m.possession === this.team) return true;
    const b = m.ball;
    return Math.hypot(b.x - this.player.x, b.z - this.player.z) < 5 && m.lastTouch?.team === this.team;
  }

  /** Automatic changes: to the player on the ball, or the one a pass is meant for. */
  private follow(): void {
    const { m } = this;
    const since = m.time - this.lastSwitch;
    if (m.setPiece) {
      const t = m.restart?.taker;
      if (m.restart?.team === this.team && t) this.take(t);
      else if (this.player.keeper) this.take(this.best(null)!);
      return;
    }
    const keeper = m.keeperOf(this.team);
    if (keeper.holding) return this.take(keeper);
    const c = m.carrier;
    if (c?.team === this.team) {
      this.lastOpp = false;
      if (c !== this.player) this.take(c);
      return;
    }
    const s = m.play.pass;
    if (!c && s && s.team === this.team && s.to && s.to !== this.player && since > 0.15 && !m.play.offside.has(s.to) && !s.to.keeper) return this.take(s.to);
    // Just lost it: once, to whoever can do something about it.
    if (c && c.team !== this.team && !this.lastOpp) {
      this.lastOpp = true;
      const q = this.best(null);
      if (q && since > 0.4) this.take(q);
    } else if (this.player.keeper && since > 0.8) this.take(this.best(null)!);
    else if (this.idle > 1.6 && since > 1.6) {
      const q = this.best(null);
      if (q && q !== this.player && Math.hypot(this.player.x - m.ball.x, this.player.z - m.ball.z) > 14) this.take(q);
    }
  }

  private run(p: Footballer, stick: number, mx: number, mz: number, held: ReadonlySet<Button>, attack: boolean): void {
    const { m } = this;
    p.face = null;
    p.sprint = held.has('r2') && stick > 0.4;
    p.jockey = p.shield = p.close = false;
    if (p.down) return;
    const mine = m.carrier === p;
    // Whoever a pass is meant for goes to meet it; the stick bends that run. With manual passing help only while the stick rests.
    if (attack && !mine && !m.carrier && m.play.pass?.to === p && !p.holding && (stick < 0.25 || m.options.passHelp !== 'manual')) {
      for (const s of m.path.points) {
        const d = Math.hypot(s.x - p.x, s.z - p.z);
        if (s.y < 1.8 && d <= Math.max(0, s.t - 0.1) * p.top * 0.85 + 0.6) {
          p.toward(s.x + mx * stick * 0.5, s.z + mz * stick * 0.5, p.top, 0.2);
          if (d < 1) p.face = { x: m.ball.x, z: m.ball.z };
          return;
        }
      }
    }
    if (stick > 0.12) {
      p.wx = mx;
      p.wz = mz;
    }
    const full = p.sprint ? p.top : lerp(MOVE.walk, MOVE.run, clamp((stick - 0.12) / 0.88, 0, 1));
    p.wish = stick > 0.12 ? full : 0;
    if (p.holding) p.wish = Math.min(p.wish, 3.6);
    else if (mine) {
      p.close = held.has('r1');
      p.shield = held.has('l2') && !p.sprint;
    } else if (!attack && held.has('l2')) {
      p.jockey = true;
      p.face = { x: m.ball.x, z: m.ball.z };
      p.wish = Math.min(p.wish, held.has('r2') ? MOVE.fastJockey : MOVE.jockey);
    } else if (stick < 0.12 && Math.hypot(m.ball.x - p.x, m.ball.z - p.z) < 25) p.face = { x: m.ball.x, z: m.ball.z };
  }

  private contain(p: Footballer, stick: number): void {
    const { m } = this;
    const b = m.ball;
    const v = m.world.ballVel;
    const own = m.zAt(this.team, 0);
    const gx = -b.x;
    const gz = own - b.z;
    const g = Math.hypot(gx, gz) || 1;
    if (stick > 0.6) return;
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    p.toward(b.x + v.x * 0.3 + (gx / g) * 1.9, b.z + v.z * 0.3 + (gz / g) * 1.9, d > 6 ? p.top : MOVE.fastJockey, 0.1);
    p.face = { x: b.x, z: b.z };
    p.jockey = d < 5;
  }

  private buttons(i: FootballInput, attack: boolean, mx: number, mz: number, stick: number): void {
    const { m } = this;
    const p = this.player;
    const taking = m.setPiece && m.restart?.taker === p;
    for (const { button, down } of i.edges) {
      if (button === 'cross' || button === 'circle' || button === 'square' || button === 'triangle') {
        if (!down) {
          if (this.charge?.button === button) this.release(this.charge, i, mx, mz, stick);
          else if (this.waiting?.charge?.button === button) (this.waiting.up = true), (this.waiting.shape = i.shape ?? null);
          continue;
        }
        if (m.setPiece && !taking) continue;
        if (attack || taking) {
          // Another button during the backlift cancels it: a fake.
          if (this.charge && button === 'cross' && this.charge.button !== 'cross') {
            const fake: SkillName = this.charge.button === 'circle' ? 'fakeShot' : 'fakePass';
            this.charge = null;
            if (m.carrier === p) m.play.skill(p, fake, Math.sign(mx * Math.cos(p.yaw) - mz * Math.sin(p.yaw)) || 1);
            continue;
          }
          if (p.act?.kind === 'kick' && !p.act.done && button === 'cross' && (p.act.style === 'shot' || p.act.style === 'lob') && p.act.t < 0.12 && m.carrier === p) {
            const fake: SkillName = p.act.style === 'shot' ? 'fakeShot' : 'fakePass';
            p.act = null;
            p.order = null;
            m.play.skill(p, fake, Math.sign(mx * Math.cos(p.yaw) - mz * Math.sin(p.yaw)) || 1);
            continue;
          }
          if (button === 'square') {
            if (m.time - this.lastSquare < 0.32 && p.order && (p.order.type === 'cross' || p.order.type === 'lob')) {
              p.order.type = 'lowCross';
              continue;
            }
            this.lastSquare = m.time;
          }
          this.charge = { button, t: 0, l1: i.held.has('l1'), r1: i.held.has('r1') };
        } else if (button === 'circle' || button === 'square') {
          if (p.free) m.play.tackle(p, button === 'square');
          else this.waiting = { at: m.time, tackle: true, slide: button === 'square' };
        }
        // Pressed in the moment the ball is being won: kept until it is.
        else this.waiting = { at: m.time, charge: { button, t: 0, l1: i.held.has('l1'), r1: i.held.has('r1') } };
        continue;
      }
      if (!down) continue;
      if (button === 'l1') {
        if (attack && m.live && !p.keeper) this.sendRunner(mx, mz, stick);
        else if (!attack || !m.live) {
          const q = this.best(p);
          if (q && !(m.setPiece && taking)) this.take(q);
        } else if (p.holding) this.call(mx, mz, stick);
      } else if (button === 'r3' && attack && m.carrier === p) m.play.skill(p, 'ballLift', 1);
    }
    if (!attack && this.charge && !taking) this.charge = null;
  }

  /** L1: somebody ahead sets off behind the defence. */
  private sendRunner(mx: number, mz: number, stick: number): void {
    const { m } = this;
    const p = this.player;
    const o = { type: 'through' as KickType, dx: stick > 0.2 ? mx : 0, dz: stick > 0.2 ? mz : m.dir[this.team], power: 0.5 };
    const q = m.play.pickMate(p, o, 1.3);
    if (q && !q.keeper) {
      q.run = 2.2;
      m.brains[this.team].send(q);
    }
  }
  /** The keeper calls somebody short. */
  private call(mx: number, mz: number, stick: number): void {
    const { m } = this;
    const q = m.play.pickMate(this.player, { type: 'pass', dx: stick > 0.2 ? mx : 0, dz: stick > 0.2 ? mz : m.dir[this.team], power: 0.4 }, 1.4);
    if (q) m.brains[this.team].send(q, { x: lerp(q.x, this.player.x, 0.35), z: lerp(q.z, this.player.z, 0.35) });
  }

  private release(c: Charge, i: FootballInput, mx: number, mz: number, stick: number): void {
    const { m } = this;
    const p = this.player;
    this.charge = null;
    const { shape } = i;
    // A short pass that is lifted is a lob, or a cross from the wing.
    if (shape === 'lift' && c.button === 'cross') c = { ...c, button: 'square' };
    const shot = c.button === 'circle';
    const power = clamp(c.t / this.full(c.button), 0.04, 1);
    const l1 = c.l1 || i.held.has('l1') || (shape === 'lift' && c.button !== 'square') || (shape === 'drive' && shot);
    const r1 = c.r1 || i.held.has('r1') || (shape === 'bend' && shot) || shape === 'drive';
    const taking = m.setPiece && m.restart?.taker === p;
    let dx = Math.sin(p.yaw);
    let dz = Math.cos(p.yaw);
    if (taking) {
      dx = Math.sin(m.restart!.yaw);
      dz = Math.cos(m.restart!.yaw);
    } else if (stick > 0.2) (dx = mx), (dz = mz);
    const ahead = m.ahead(this.team, p.z);
    const wing = ahead > 68 && Math.abs(p.x) > 11;
    let type: KickType;
    if (c.button === 'cross') type = r1 ? 'driven' : 'pass';
    else if (c.button === 'triangle') type = l1 ? 'loftedThrough' : 'through';
    else if (c.button === 'square') type = wing || taking ? (l1 ? 'highCross' : r1 ? 'drivenCross' : 'cross') : l1 ? 'highCross' : r1 ? 'drivenCross' : 'lob';
    else type = l1 && r1 ? 'powerShot' : l1 ? 'chip' : r1 ? 'finesse' : 'shot';
    const o: Order = { type, power, dx, dz, target: null, spot: null, aim: null, human: true, life: 1.15 };
    const kind = m.restart?.kind;
    if (taking && kind === 'throwIn') {
      o.type = 'throw';
      o.power = c.button === 'cross' ? power * 0.5 : 0.5 + power * 0.5;
    } else if (p.holding) {
      o.type = c.button === 'cross' ? 'throw' : c.button === 'triangle' ? 'loftedThrough' : c.button === 'circle' ? 'clear' : 'lob';
      if (o.type === 'lob') o.power = Math.max(0.35, power);
    } else if (c.button === 'circle') {
      if (taking && kind === 'corner') o.type = 'drivenCross';
      else if (taking && kind === 'indirect') o.type = 'driven';
      else {
        if (taking && type === 'shot') o.type = 'finesse';
        o.aim = this.aim(p, dx, dz, taking ? 0 : mx * stick, power);
      }
    }
    if (taking) {
      const l = Math.hypot(i.rx, i.rz);
      // Right stick sideways to the direction of the kick bends it that way.
      o.curl = l > 0.2 ? clamp(-(i.rx * Math.cos(m.restart!.yaw) - i.rz * Math.sin(m.restart!.yaw)), -1, 1) : 0;
      o.life = 6;
    }
    if (!o.aim && o.type !== 'clear') this.address(p, o);
    p.order = o;
    // Pass and move.
    if (l1 && c.button === 'cross' && !shape && !taking) {
      p.run = 2;
      m.brains[this.team].send(p);
    }
  }

  /** Where in the goal a person means: the way the player faces, moved by the stick; height from the power. */
  private aim(p: Footballer, dx: number, dz: number, sx: number, power: number): { x: number; y: number } {
    const { m } = this;
    const gz = m.goalZ(this.team) - p.z;
    const hit = dz * gz > 0 ? p.x + (dx / dz) * gz : p.x + Math.sign(dx) * 9;
    const x = m.setPiece ? hit / 3.4 : clamp(hit / 9, -0.6, 0.6) + sx * 0.8;
    return { x: clamp(m.xAt(this.team, x), -1.05, 1.05), y: lerp(0.04, 0.88, Math.pow(power, 1.25)) };
  }

  /** Pass help: full assistance finds the player, half only the distance, none neither. */
  private address(p: Footballer, o: Order): void {
    const { m } = this;
    const help = m.options.passHelp;
    if (help === 'manual') {
      const d = lerp(6, o.type === 'pass' || o.type === 'driven' || o.type === 'through' || o.type === 'throw' ? 34 : 52, o.power);
      o.spot = { x: clamp(p.x + o.dx * d, -PITCH.halfWidth + 0.5, PITCH.halfWidth - 0.5), z: clamp(p.z + o.dz * d, 1, PITCH.length - 1) };
      return;
    }
    const cross = o.type === 'cross' || o.type === 'highCross' || o.type === 'drivenCross' || o.type === 'lowCross';
    if (cross && (m.setPiece || Math.abs(m.goalZ(this.team) - p.z) < 38)) {
      // Into the area, further across with more power.
      const gz = m.goalZ(this.team);
      const side = Math.sign(p.x || 1);
      const spot = { x: side * lerp(5.5, -9, o.power), z: gz - m.dir[this.team] * lerp(6.5, 10, o.power) };
      const q = m.active(this.team).filter((k) => k !== p && !k.keeper && Math.hypot(k.x - spot.x, k.z - spot.z) < 7).sort((a, b) => Math.hypot(a.x - spot.x, a.z - spot.z) - Math.hypot(b.x - spot.x, b.z - spot.z))[0];
      o.target = q ?? null;
      o.spot = q ? { x: lerp(spot.x, q.x + q.vx * 0.6, 0.6), z: lerp(spot.z, q.z + q.vz * 0.6, 0.6) } : spot;
      return;
    }
    const q = m.play.pickMate(p, o, help === 'semi' ? 0.55 : 1.05);
    o.target = q;
    if (q && help === 'semi') {
      const d = Math.hypot(q.x - p.x, q.z - p.z) + (o.type === 'through' || o.type === 'loftedThrough' ? 7 : 0);
      o.spot = { x: p.x + o.dx * d, z: p.z + o.dz * d };
    }
  }

  /** Right stick shapes, read relative to the way the player faces. */
  private gestures(i: FootballInput, dt: number): void {
    const { m } = this;
    const p = this.player;
    const l = Math.hypot(i.rx, i.rz);
    if (l > 0.6) {
      const a = angleDiff(Math.atan2(i.rx, i.rz), p.yaw);
      const q = Math.abs(a) < Math.PI / 4 ? 'F' : Math.abs(a) > (3 * Math.PI) / 4 ? 'B' : a > 0 ? 'L' : 'R';
      if (this.gesture[this.gesture.length - 1] !== q) this.gesture.push(q);
      this.gestureT = 0.09;
      if (this.gesture.length < 5) return;
    } else if (this.gesture.length) {
      this.gestureT -= dt;
      if (this.gestureT > 0) return;
    } else return;
    const s = this.gesture.join('');
    this.gesture = [];
    const side = s.includes('L') && !(s.includes('R') && s.indexOf('R') < s.indexOf('L')) ? 1 : -1;
    const r1 = i.held.has('r1');
    let name: SkillName;
    if (s.length >= 4) name = 'roulette';
    else if (s === 'F') name = 'knockOn';
    else if (s === 'B') name = 'dragBack';
    else if (s === 'L' || s === 'R') name = r1 ? 'lateralTouch' : 'ballRoll';
    else if (s === 'FL' || s === 'FR') name = 'stepOver';
    else if (s === 'LF' || s === 'RF') name = 'reverseStepOver';
    else if (s === 'LB' || s === 'RB' || s === 'FB') name = 'stopTurn';
    else if (s === 'BL' || s === 'BR') name = 'bodyFeint';
    else if (s.startsWith('B') && s.endsWith('F')) name = 'heelFlick';
    else name = 'bodyFeint';
    // Not quite there yet, or still busy with the last touch: it comes with the next one.
    if (!m.play.skill(p, name, side)) this.waiting = { at: m.time, skill: { name, side } };
  }

  private tactics(b: Button): void {
    const { m } = this;
    if (this.tacticT > 0) return;
    const t = this.team;
    if (b === 'left') m.mentality[t] = Math.max(0, m.mentality[t] - 1) as Mentality;
    else if (b === 'right') m.mentality[t] = Math.min(4, m.mentality[t] + 1) as Mentality;
    else if (b === 'up' || b === 'down') {
      const list = b === 'up' ? ATTACKING : DEFENDING;
      m.tactic[t] = list[(list.indexOf(m.tactic[t]) + 1) % list.length]!;
    } else return;
    this.tacticT = 0.15;
    m.events.emit('tactic', { team: t });
  }
}
