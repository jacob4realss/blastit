import { Vector3 } from 'three';
import { BALL, GOAL } from '../core/config';
import { flyToPlane } from '../physics/trajectory';
import { clamp, lerp } from '../utils/math';
import { KICK, MOVE, PITCH, STAMINA, TOUCH } from './config';
import { groundPass, solveLob, solveShot } from './flight';
import { angleDiff, Footballer, type KickType, type Order, type Side, type SkillName } from './footballer';
import type { FootballMatch } from './match';

const SHOTS: KickType[] = ['shot', 'finesse', 'chip', 'powerShot'];
export const isShot = (t: KickType): boolean => SHOTS.includes(t);
const LOFT: Partial<Record<KickType, number>> = { loftedThrough: 0.4, lob: 0.55, cross: 0.5, highCross: 0.8, drivenCross: 0.24, clear: 0.72 };
const windup = (t: KickType): number => (t === 'throw' ? KICK.windup.throw : isShot(t) ? KICK.windup.shot : LOFT[t] ? KICK.windup.lob : KICK.windup.pass);

export interface PassRecord {
  by: Footballer;
  to: Footballer | null;
  team: Side;
  t: number;
  type: KickType;
  /** Where it is meant to arrive. */
  x: number;
  z: number;
}
export interface ShotRecord {
  by: Footballer;
  t: number;
  /** Heading for the frame when struck; decides on or off target if somebody stops it. */
  framed: boolean;
  settled?: 'goal' | 'saved' | 'blocked' | 'off';
}

/** Everything that happens between players and the ball. */
export class Play {
  /** The ball's motion was changed by somebody in the last tick. */
  kicked = false;
  pass: PassRecord | null = null;
  shot: ShotRecord | null = null;
  /** The last shot until somebody has the ball under control again: a deflected goal is still the shooter's. */
  struck: ShotRecord | null = null;
  /** Who gave the ball to the side now attacking: the assist, if a goal follows. */
  passer: Footballer | null = null;
  /** Took a throw-in or an indirect free kick that nobody else has touched yet. */
  noGoalFrom: Footballer | null = null;
  readonly offside = new Set<Footballer>();
  private readonly v = new Vector3();
  private readonly w = new Vector3();

  constructor(private readonly m: FootballMatch) {}

  // --- Actions, once per movement step -------------------------------------------------------------

  act(): void {
    const { m } = this;
    const dt = MOVE.every / 120;
    for (const p of m.all) {
      if (p.out) continue;
      const a = p.act;
      if (a && !a.done) {
        if ((a.kind === 'kick' || a.kind === 'header' || a.kind === 'throw') && a.t >= a.at) {
          a.done = true;
          const o = p.order;
          p.order = null;
          if (o && this.meets(p)) this.strike(p, o);
        } else if (a.kind === 'tackle' && a.t >= a.at) this.challenge(p, false);
        else if (a.kind === 'slide' && a.t >= a.at) this.challenge(p, true);
      }
      if (p.order && p.free && (m.live || m.restart?.taker === p)) this.prepare(p, dt);
      if (m.carrier === p) this.follow(p);
    }
  }

  /** The boot, head or hands can actually get to the ball at this moment. */
  private meets(p: Footballer): boolean {
    const b = this.m.ball;
    if (p.holding || this.m.restart?.taker === p) return true;
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    return p.act!.kind === 'header' ? d < 0.85 && b.y > 1.25 && b.y < p.info.height + 0.35 + 0.45 * p.skill('jumping') : d < 1.3 && b.y < 1.35;
  }

  /** Begin the swing so that the foot arrives when the ball does. */
  private prepare(p: Footballer, dt: number): void {
    const o = p.order!;
    const { m } = this;
    o.life -= dt;
    const w = windup(o.type);
    const near = (t: number) => {
      const q = m.path.at(t);
      return { d: Math.hypot(q.x - p.x - p.vx * t, q.z - p.z - p.vz * t), y: q.y };
    };
    const dir = Math.atan2(o.dx, o.dz);
    if (p.holding || m.restart?.taker === p) {
      if (!p.holding && Math.hypot(m.ball.x - p.x, m.ball.z - p.z) > 1.05) return;
      p.start(o.type === 'throw' ? 'throw' : 'kick', w + KICK.recover, w, dir, { power: o.power, style: o.type, y: m.ball.y, foot: p.info.foot });
      if (o.type !== 'throw') p.plant(p.info.foot, w);
      return;
    }
    const at = near(w);
    if (at.d < 1.12 && at.y < 1.15) {
      const side = (m.ball.x - p.x) * Math.cos(p.yaw) - (m.ball.z - p.z) * Math.sin(p.yaw);
      // +side is the body's left. Use the better foot unless the ball is clearly on the other one.
      const foot = side > 0.22 ? 'L' : side < -0.22 ? 'R' : p.info.foot;
      p.start('kick', w + KICK.recover, w, dir, { power: o.power, style: o.type, y: at.y, foot });
      p.plant(foot, w);
      return;
    }
    const h = near(KICK.windup.header);
    if (h.d < 0.75 && h.y > 1.35 && h.y < p.info.height + 0.35 + 0.45 * p.skill('jumping')) {
      p.start('header', 0.75, KICK.windup.header, dir, { power: o.power, style: o.type, y: h.y });
      return;
    }
    if (o.life <= 0) p.order = null;
  }

  /** The player in possession runs at the ball when it is due for another touch, and where they please in between. */
  private follow(p: Footballer): void {
    const { m } = this;
    const b = m.ball;
    if (m.world.held) return;
    p.aim.x = p.wx;
    p.aim.z = p.wz;
    p.aim.speed = p.wish;
    const wish = Math.min(p.wish, p.top * lerp(MOVE.withBall - 0.06, MOVE.withBall + 0.04, p.skill('dribbling')));
    p.wish = p.shield ? Math.min(wish, MOVE.shield) : p.close ? Math.min(wish, MOVE.run * 0.85) : wish;
    const v = m.world.ballVel;
    const tx = b.x + v.x * 0.12 - p.x;
    const tz = b.z + v.z * 0.12 - p.z;
    const d = Math.hypot(tx, tz);
    if (d < 0.5 || (p.touchCool > 0.12 && d < 1.2)) return;
    if (p.wish < 0.4) {
      if (d < 0.75) return;
      p.wx = tx / d;
      p.wz = tz / d;
      p.wish = 2.6;
      return;
    }
    const k = clamp((d - 0.4) / 0.8, 0.3, 1);
    const x = lerp(p.wx, tx / d, k);
    const z = lerp(p.wz, tz / d, k);
    const n = Math.hypot(x, z) || 1;
    p.wx = x / n;
    p.wz = z / n;
    // The ball is running away: go after it.
    if (d > 0.85) p.wish = Math.max(p.wish, Math.min(p.top * 0.96, Math.hypot(v.x, v.z) + 1.4));
  }

  /** Bodies take up room. Nobody passes through anybody. */
  separate(dt: number): void {
    const { m } = this;
    const all = m.all;
    for (let i = 0; i < all.length; i++) {
      const a = all[i]!;
      if (a.out) continue;
      for (let j = i + 1; j < all.length; j++) {
        const b = all[j]!;
        if (b.out) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const r = MOVE.radius * 2;
        const d2 = dx * dx + dz * dz;
        if (d2 > r * r || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        const lying = a.down || b.down;
        const push = (r - d) * (lying ? 0.12 : 0.5);
        const wa = b.info.weight / (a.info.weight + b.info.weight);
        a.x -= nx * push * wa * 2;
        a.z -= nz * push * wa * 2;
        b.x += nx * push * (1 - wa) * 2;
        b.z += nz * push * (1 - wa) * 2;
        const close = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (close <= 0 || lying) continue;
        a.vx -= nx * close * wa * 0.8;
        a.vz -= nz * close * wa * 0.8;
        b.vx += nx * close * (1 - wa) * 0.8;
        b.vz += nz * close * (1 - wa) * 0.8;
        if (a.team === b.team || !m.live) continue;
        // Shoulder to shoulder: the weaker one is knocked off balance when it is hard enough.
        if (close > 1.6) m.events.emit('bump', { x: a.x + nx * 0.3, z: a.z + nz * 0.3, strength: close });
        const sa = a.skill('strength') + a.skill('balance') * 0.6 + (a.shield ? 0.35 : 0);
        const sb = b.skill('strength') + b.skill('balance') * 0.6 + (b.shield ? 0.35 : 0);
        const loser = sa < sb ? a : b;
        if (loser.free && m.rng.chance(clamp((close - 1) * 0.5, 0, 0.7) * clamp(Math.abs(sa - sb) * 2, 0.12, 0.8) * dt * 24)) loser.start('stumble', 0.4 + close * 0.06, 0, loser.yaw);
      }
    }
  }

  // --- The ball, every tick ------------------------------------------------------------------------

  contest(_dt: number, dead = false): void {
    const { m } = this;
    const { world } = m;
    if (dead || world.held) return;
    if (this.shot && m.time - this.shot.t > 2.6) this.settleShot('off');
    const b = world.ballPos;
    const v = world.ballVel;
    let best: Footballer | null = null;
    let bestD = Infinity;
    const owner = m.carrier && !m.carrier.down ? m.carrier : null;
    const guarded = owner ? Math.hypot(b.x - owner.x, b.z - owner.z) - 0.45 - (owner.shield ? 0.3 * owner.skill('strength') : 0) : 0;
    for (const p of m.all) {
      if (p.out) continue;
      const dx = b.x - p.x;
      const dz = b.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 1.3) continue;
      const act = p.act;
      if (act && !act.done && (act.kind === 'kick' || act.kind === 'header' || act.kind === 'tackle' || act.kind === 'slide')) continue;
      const tall = p.info.height + (act?.kind === 'header' ? 0.3 : 0);
      // Struck by a ball too quick or too awkward to play: it comes off the body.
      if (d < TOUCH.body && b.y < tall && p.cool === 0 && !(p.keeper && m.guards[p.team].busy)) {
        const rel = Math.hypot(v.x - p.vx, v.y, v.z - p.vz);
        const toward = -(v.x - p.vx) * dx - (v.z - p.vz) * dz;
        if (toward > 0 && (rel > this.hardest(p) * 0.8 || p.down || b.y > 1.5) && !this.lets(p)) {
          this.deflect(p, dx / (d || 1), dz / (d || 1), rel);
          return;
        }
      }
      if (p.down || p.touchCool > 0 || p.cool > 0 || (p.keeper && (m.guards[p.team].busy || m.guards[p.team].mayHandle()))) continue;
      const reach = b.y < 0.6 ? TOUCH.reach + (p === m.carrier ? 0.12 : 0) : b.y < 1.05 ? 0.55 : b.y < 1.6 ? 0.42 : 0;
      if (d > reach || this.lets(p)) continue;
      // Cutting out a firm pass takes a ball close to the body: a leg stuck out at full stretch rarely holds it.
      if (this.pass && this.pass.team !== p.team && !p.keeper && d > reach * lerp(1, TOUCH.cutOut, clamp((Math.hypot(v.x - p.vx, v.z - p.vz) - 5) / 8, 0, 1))) continue;
      // A ball at somebody's feet is theirs: others need a tackle, or a touch that has run away from them.
      if (owner && p !== owner && p.team !== owner.team && d > guarded) continue;
      const eff = d;
      if (eff < bestD) (bestD = eff), (best = p);
    }
    const c = m.carrier;
    if (c && c !== best) {
      const far = Math.hypot(b.x - c.x, b.z - c.z);
      if (far > 2.6 + c.speed * 0.22 || c.down) m.carrier = null;
    }
    if (!best) return;
    if (best === c) return this.dribble(best);
    this.control(best);
  }

  /** Team-mates leave a pass meant for somebody else. */
  private lets(p: Footballer): boolean {
    const s = this.pass;
    if (this.shot && this.shot.by.team === p.team && this.m.time - this.shot.t < 1.2) return true;
    if (!s || s.team !== p.team || s.to === null || s.to === p || p.order || this.m.controlled(p)) return false;
    // Only while it really is on its way there.
    const b = this.m.ball;
    const v = this.m.world.ballVel;
    const dx = s.to.x - b.x;
    const dz = s.to.z - b.z;
    return Math.hypot(v.x, v.z) > 4 && v.x * dx + v.z * dz > 0;
  }

  private hardest(p: Footballer): number {
    return lerp(TOUCH.hardest[0], TOUCH.hardest[1], p.skill('ballControl')) - clamp(2.5 - this.m.pressure(p), 0, 2.5) * (1.4 - p.skill('composure'));
  }

  private setBall(p: Footballer, v: Vector3, spin: Vector3, type: Order['type'] | 'touch' | 'control' | 'deflection'): void {
    const { m } = this;
    const b = m.ball;
    m.world.deflect(v, spin);
    this.kicked = true;
    m.lastTouch = p;
    if (p !== this.noGoalFrom) this.noGoalFrom = null;
    const left = (b.x - p.x) * Math.cos(p.yaw) - (b.z - p.z) * Math.sin(p.yaw) > 0;
    p.touch.foot = p.act?.kind === 'kick' ? p.act.foot : left ? 'L' : 'R';
    p.touch.age = 0;
    p.touch.x = b.x;
    p.touch.z = b.z;
    m.events.emit('kick', { x: b.x, y: b.y, z: b.z, speed: v.length(), by: p, type });
  }

  private deflect(p: Footballer, nx: number, nz: number, rel: number): void {
    const { m } = this;
    if (this.offside.has(p)) return m.offside(p);
    const { world, rng } = m;
    const v = this.v.copy(world.ballVel);
    const into = (v.x - p.vx) * nx + (v.z - p.vz) * nz;
    v.x -= nx * into * 1.38;
    v.z -= nz * into * 1.38;
    v.multiplyScalar(0.72);
    v.y += rng.range(0, 0.12) * rel;
    if (this.shot && this.shot.by.team !== p.team) this.settleShot('blocked');
    p.cool = 0.25;
    if (m.carrier !== p) m.carrier = null;
    if (this.pass) this.pass.to = null;
    this.setBall(p, v, this.w.copy(world.ballSpin).multiplyScalar(0.4), 'deflection');
    if (rel > 17 && p.free) p.start('stumble', 0.35, 0, p.yaw);
  }

  /** First touch: bring a moving ball under control, or fail to. */
  control(p: Footballer): void {
    const { m } = this;
    if (this.offside.has(p)) return m.offside(p);
    const { world, rng } = m;
    const bv = world.ballVel;
    const b = world.ballPos;
    const rel = Math.hypot(bv.x - p.vx, bv.y, bv.z - p.vz);
    const load = rel / this.hardest(p);
    const from = m.carrier;
    if (this.shot && this.shot.by.team !== p.team) this.settleShot('blocked');
    if (load > 1.15 && b.y < 1.2) {
      const d = Math.hypot(b.x - p.x, b.z - p.z) || 1;
      return this.deflect(p, (b.x - p.x) / d, (b.z - p.z) / d, rel);
    }
    if (from && from.team !== p.team) from.cool = 0.45;
    this.take(p, from);
    if (!m.live) return;
    // A computer player already knows which way to turn; a person's stick says it.
    const want = m.controlled(p) ? { x: p.wx, z: p.wz, speed: p.wish } : m.brains[p.team].turn(p);
    const run = want.speed > 0.4;
    const dx = run ? want.x : Math.sin(p.yaw);
    const dz = run ? want.z : Math.cos(p.yaw);
    p.aim.x = dx;
    p.aim.z = dz;
    p.aim.speed = want.speed;
    const gap = 0.34;
    const speed = Math.min(p.speed, want.speed) * 0.8 + 0.6;
    const err = load * load * (1.15 - p.skill('ballControl')) * 3.4;
    const v = this.v.set((p.x + p.vx * gap * 0.7 + dx * (0.42 + speed * gap * 0.6) - b.x) / gap + rng.gauss(2) * err, b.y > 0.4 ? -0.6 : 0, (p.z + p.vz * gap * 0.7 + dz * (0.42 + speed * gap * 0.6) - b.z) / gap + rng.gauss(2) * err);
    p.touchCool = gap * 0.75;
    if (p.free && (b.y > 0.5 || load > 0.35)) p.start('control', 0.32, 0.05, p.yaw, { y: b.y, style: b.y > 1.05 ? 'chest' : b.y > 0.5 ? 'thigh' : 'foot' });
    this.setBall(p, v, this.w.set(v.z, 0, -v.x).multiplyScalar(1 / BALL.radius), 'control');
  }

  /** Bookkeeping when somebody wins the ball. */
  take(p: Footballer, from: Footballer | null): void {
    const { m } = this;
    const s = this.pass;
    if (s) {
      if (s.team === p.team) {
        if (p !== s.by) {
          m.stats[p.team].completed++;
          s.by.tally.completed++;
          this.passer = s.by;
        }
      } else {
        m.stats[p.team].interceptions++;
        p.tally.interceptions++;
        this.passer = null;
      }
      this.pass = null;
    } else if (m.possession !== null && m.possession !== p.team) this.passer = null;
    if (from && from.team !== p.team) from.tally.lost++;
    this.offside.clear();
    this.struck = null;
    m.carrier = p;
    m.possession = p.team;
    m.lastTouch = p;
    m.brains[p.team].won(p);
  }

  private dribble(p: Footballer): void {
    const { m } = this;
    const { world, rng } = m;
    const b = world.ballPos;
    const v = world.ballVel;
    if (b.y > 0.45) return;
    const speed = p.speed;
    const run = p.aim.speed > 0.4;
    let dx = run ? p.aim.x : Math.sin(p.yaw);
    let dz = run ? p.aim.z : Math.cos(p.yaw);
    const rx = b.x - p.x;
    const rz = b.z - p.z;
    if (p.shield) {
      const q = m.nearest((1 - p.team) as Side, p.x, p.z, false);
      if (q) {
        const d = Math.hypot(p.x - q.x, p.z - q.z) || 1;
        if (d < 4) (dx = (p.x - q.x) / d), (dz = (p.z - q.z) / d);
      }
    }
    const ahead = rx * dx + rz * dz;
    const aside = Math.abs(rx * dz - rz * dx);
    if (!run && !p.shield) {
      // Standing on it: only stop it from rolling away.
      if (v.length() < 0.35 && Math.hypot(rx, rz) < 0.62) return;
    } else {
      const along = v.x * dx + v.z * dz;
      const drift = Math.abs(v.x * dz - v.z * dx);
      const caught = ahead < 0.62;
      if (!caught && drift < 0.7 && aside < 0.35 && along > p.wish * 0.6) return;
    }
    // No further ahead than the legs can follow before the next touch.
    const soon = Math.min(p.wish, speed + 1.9);
    const pace = clamp((Math.max(speed, soon) - 2) / 6, 0, 1);
    let gap = pace < 0.5 ? lerp(TOUCH.gap[0]!, TOUCH.gap[1]!, pace * 2) : lerp(TOUCH.gap[1]!, TOUCH.gap[2]!, pace * 2 - 1);
    let lead = run ? lerp(0.42, 0.95, pace * pace) : 0.42;
    if (p.close || p.order || p.shield) {
      gap *= 0.72;
      lead = Math.min(lead, 0.45);
    }
    const vx = lerp(p.vx, dx * soon, 0.55);
    const vz = lerp(p.vz, dz * soon, 0.55);
    const loose = (1.05 - p.skill('dribbling')) * (0.3 + pace * 1.1) * (1 + 0.4 * clamp(2 - m.pressure(p), 0, 2));
    const t = this.v.set((p.x + vx * gap + dx * lead - b.x) / gap, 0, (p.z + vz * gap + dz * lead - b.z) / gap);
    // What the grass and the air will take off on the way.
    const roll = Math.hypot(t.x, t.z);
    if (roll > 0.1) t.multiplyScalar(1 + (0.5 * gap) / roll);
    t.x += rng.gauss(2) * loose;
    t.z += rng.gauss(2) * loose;
    p.touchCool = gap * 0.7;
    this.setBall(p, t, this.w.set(t.z, 0, -t.x).multiplyScalar(1 / BALL.radius), 'touch');
  }

  // --- Skill moves ---------------------------------------------------------------------------------

  /** `side` is +1 toward the body's left, -1 toward its right. Returns whether the move began. */
  skill(p: Footballer, name: SkillName, side: number): boolean {
    const { m } = this;
    const b = m.ball;
    if (m.carrier !== p || !p.free || m.world.held || b.y > 0.5 || Math.hypot(b.x - p.x, b.z - p.z) > 1.15) return false;
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const lx = Math.cos(p.yaw);
    const lz = -Math.sin(p.yaw);
    const quality = p.skill('dribbling') * 0.7 + p.skill('agility') * 0.3;
    const put = (f: number, l: number, up = 0) => {
      const e = (1.02 - quality) * 1.6;
      const v = this.v.set(fx * f + lx * l * side + m.rng.gauss(2) * e, up, fz * f + lz * l * side + m.rng.gauss(2) * e);
      this.setBall(p, v, this.w.set(v.z, 0, -v.x).multiplyScalar(1 / BALL.radius), 'touch');
    };
    const v = p.speed;
    const table: Record<SkillName, [dur: number, cool: number, fool: number, go: () => void]> = {
      ballRoll: [0.36, 0.26, 0.25, () => put(v * 0.75 + 0.4, 3.1)],
      lateralTouch: [0.3, 0.24, 0.2, () => put(v * 0.55 + 0.8, 4.1)],
      stepOver: [0.42, 0.2, 0.45, () => put(v + 0.5, 0)],
      reverseStepOver: [0.42, 0.2, 0.45, () => put(v + 0.5, 0)],
      bodyFeint: [0.32, 0.15, 0.42, () => put(v + 0.7, 1.4)],
      dragBack: [0.42, 0.3, 0.3, () => put(-2.6, 0.3)],
      roulette: [0.62, 0.42, 0.4, () => put(Math.max(2, v * 0.85), 1.2)],
      heelFlick: [0.4, 0.34, 0.3, () => put(v + 3.4, 0.2)],
      stopTurn: [0.34, 0.24, 0.3, () => put(0.15, 0.2)],
      fakeShot: [0.36, 0.24, 0.5, () => put(v * 0.5 + 0.6, 1.8)],
      fakePass: [0.32, 0.22, 0.35, () => put(v * 0.6 + 0.6, 1.4)],
      knockOn: [0.3, 0.42, 0.1, () => put(Math.max(6.4, v + 3.6), 0.4)],
      ballLift: [0.4, 0.45, 0.2, () => put(v + 1.4, 0, 3.6)],
    };
    const [dur, cool, fool, go] = table[name];
    go();
    p.start('skill', dur, 0, p.yaw, { style: name, foot: side > 0 ? 'R' : 'L', power: side });
    p.touchCool = cool;
    p.stamina -= STAMINA.skill;
    if (name === 'dragBack') p.yaw += Math.PI * 0.95;
    else if (name === 'stopTurn') p.yaw += side * Math.PI * 0.5;
    // A defender close enough to be committed may go the wrong way. Good readers of the game usually do not.
    for (const q of m.teams[1 - p.team]!) {
      if (q.out || !q.free || Math.hypot(q.x - p.x, q.z - p.z) > 2.6) continue;
      const read = q.skill('defensiveAwareness') * 0.6 + q.skill('reactions') * 0.4;
      if (m.rng.chance(clamp(fool + (quality - read) * 1.3, 0.04, 0.85))) {
        q.start('stumble', 0.42, 0, q.yaw);
        p.tally.dribbles++;
        m.stats[p.team].dribbles++;
        break;
      }
    }
    return true;
  }

  // --- Challenges ----------------------------------------------------------------------------------

  tackle(p: Footballer, slide: boolean): void {
    if (!p.free || p.holding) return;
    const b = this.m.ball;
    const v = this.m.world.ballVel;
    const yaw = Math.atan2(b.x + v.x * 0.18 - p.x, b.z + v.z * 0.18 - p.z);
    p.stamina -= STAMINA.tackle;
    if (slide) {
      p.start('slide', 1.25, 0.1, yaw);
      const s = Math.max(p.speed, 4.4);
      p.vx = Math.sin(yaw) * s;
      p.vz = Math.cos(yaw) * s;
      p.yaw = yaw;
    } else p.start('tackle', 0.52, 0.16, yaw);
  }

  private challenge(p: Footballer, slide: boolean): void {
    const { m } = this;
    const a = p.act!;
    if (!m.live || m.world.held) {
      a.done = true;
      return;
    }
    const b = m.ball;
    const c = m.carrier && m.carrier.team !== p.team ? m.carrier : null;
    const fx = Math.sin(a.yaw);
    const fz = Math.cos(a.yaw);
    const reach = slide ? 0.95 : 0.62;
    const fd = Math.hypot(b.x - p.x - fx * reach, b.z - p.z - fz * reach);
    const window = slide ? 0.5 : 0.14;
    const speed = p.speed;
    if (fd < (slide ? 0.78 : 0.62) && b.y < 0.7) {
      const own = p.skill('tackling') * 0.75 + p.skill('strength') * 0.25;
      const keep = c ? c.skill('dribbling') * 0.45 + c.skill('balance') * 0.3 + c.skill('strength') * 0.1 + (c.shield ? 0.22 : 0) + (c.act?.kind === 'skill' ? 0.18 : 0) : 0;
      // Which boot gets there first counts for most of it.
      const cd = c ? Math.hypot(b.x - c.x, b.z - c.z) : 9;
      const win = clamp(0.42 + (own - keep) * 0.8 + clamp(cd - 0.6, -0.4, 0.9) * 0.55 + (slide ? 0.08 : 0), 0.08, 0.95);
      a.done = true;
      if (m.rng.chance(win)) {
        const behind = c ? Math.cos(angleDiff(a.yaw, c.yaw)) > 0.55 && cd < 0.7 : false;
        m.stats[p.team].tackles++;
        p.tally.tackles++;
        const keepIt = !slide && m.rng.chance(0.62 * p.skill('ballControl') + 0.2);
        const v = this.v.set(fx, 0, fz).multiplyScalar(keepIt ? 1.6 : lerp(4, 8.5, m.rng.next()));
        v.applyAxisAngle(UP, m.rng.gauss(2) * 0.4);
        if (this.offside.has(p)) this.offside.clear();
        this.pass = null;
        if (this.shot) this.settleShot('blocked');
        if (c) c.tally.lost++;
        m.carrier = null;
        this.setBall(p, v, this.w.set(0, 0, 0), 'deflection');
        p.cool = keepIt ? 0.08 : 0.3;
        m.events.emit('tackle', { by: p, won: true, slide });
        if (c) {
          c.cool = 0.55;
          const hard = speed * (slide ? 1.2 : 0.8) + (behind ? 2.5 : 0);
          c.start(hard > 6.5 ? 'fall' : 'stumble', hard > 6.5 ? 1.15 : 0.5, 0, c.yaw);
          // Winning the ball first does not excuse going through the back of somebody.
          if (behind && hard > 6.8 && m.rng.chance(0.75)) m.foul(p, c, clamp(0.3 + (hard - 6) * 0.09, 0, 1));
        }
        if (keepIt && m.live) this.take(p, null);
        return;
      }
      m.events.emit('tackle', { by: p, won: false, slide });
      return this.late(p, c, slide, speed);
    }
    if (a.t > a.at + window) {
      a.done = true;
      this.late(p, c, slide, speed);
    } else if (slide && c && Math.hypot(c.x - p.x - fx * 0.5, c.z - p.z - fz * 0.5) < 0.42) {
      a.done = true;
      this.late(p, c, slide, speed);
    }
  }

  /** The ball was not won: was there a body in the way? */
  private late(p: Footballer, c: Footballer | null, slide: boolean, speed: number): void {
    const { m } = this;
    if (!slide && p.act) p.act.dur += 0.4;
    p.cool = 0.55;
    if (!c || Math.hypot(c.x - p.x, c.z - p.z) > (slide ? 1.05 : 0.8)) return;
    const from = Math.cos(angleDiff(p.act?.yaw ?? p.yaw, c.yaw));
    const severity = 0.12 + (slide ? 0.16 : 0) + clamp(speed / 9, 0, 1) * 0.36 + Math.max(0, from) * 0.2 + m.rng.gauss(2) * 0.08;
    const caught = clamp((slide ? 0.7 : 0.26) + Math.max(0, from) * 0.15 - p.skill('tackling') * 0.15 - c.skill('balance') * 0.1, 0.05, 0.9);
    if (!m.rng.chance(caught)) return;
    c.start(severity > 0.38 ? 'fall' : 'stumble', severity > 0.38 ? 1.25 : 0.55, 0, c.yaw);
    c.cool = 0.4;
    m.foul(p, c, clamp(severity, 0, 1));
  }

  // --- Striking ------------------------------------------------------------------------------------

  /** Who a pass in this direction and strength is probably for. */
  pickMate(p: Footballer, o: Pick<Order, 'type' | 'dx' | 'dz' | 'power'>, spread = 0.95): Footballer | null {
    const { m } = this;
    const long = LOFT[o.type] !== undefined;
    const want = long ? lerp(18, 52, o.power) : lerp(9, 36, o.power);
    let best: Footballer | null = null;
    let s = 1.7;
    for (const q of m.teams[p.team]) {
      if (q === p || q.out || (q.keeper && o.power < 0.15 && m.ahead(p.team, p.z) > 40)) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 2.5) continue;
      const a = Math.abs(angleDiff(Math.atan2(dx, dz), Math.atan2(o.dx, o.dz)));
      if (a > spread) continue;
      const score = a * 1.6 + Math.abs(d - want) / (long ? 40 : 26) + this.risk(p, dx / d, dz / d, d) * (long ? 0.1 : 0.45) + (this.wouldBeOffside(q) ? 0.35 : 0);
      if (score < s) (s = score), (best = q);
    }
    return best;
  }

  /** 0..1: how likely somebody cuts out a ground pass along this line. */
  risk(p: { x: number; z: number; team: Side }, ux: number, uz: number, dist: number, speed = 13): number {
    let worst = 0;
    for (const q of this.m.teams[1 - p.team]!) {
      if (q.out) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const along = dx * ux + dz * uz;
      if (along < 0.6 || along > dist + 1.5) continue;
      const off = Math.abs(dx * uz - dz * ux);
      const cover = 0.9 + (along / speed) * 6;
      worst = Math.max(worst, clamp(1.25 - off / cover, 0, 1));
    }
    return worst;
  }

  /** Somebody stands right in front of the kick. */
  blocked(p: Footballer, ux: number, uz: number): boolean {
    for (const q of this.m.teams[1 - p.team]!) {
      if (q.out) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const along = dx * ux + dz * uz;
      if (along > 0.2 && along < 3.2 && Math.abs(dx * uz - dz * ux) < 0.75) return true;
    }
    return false;
  }

  /** Metres from the own goal line beyond which this side's attackers are offside. */
  offsideLine(team: Side): number {
    const { m } = this;
    let a = -9;
    let b = -9;
    for (const q of m.teams[1 - team]!) {
      if (q.out) continue;
      const h = m.ahead(team, q.z);
      if (h > a) (b = a), (a = h);
      else if (h > b) b = h;
    }
    return Math.max(b, m.ahead(team, m.ball.z), PITCH.length / 2);
  }
  wouldBeOffside(q: Footballer): boolean {
    return this.m.ahead(q.team, q.z) > this.offsideLine(q.team) + 0.12;
  }

  private strike(p: Footballer, o: Order): void {
    const { m } = this;
    const from = m.ball.clone();
    const { team } = p;
    const act = p.act!;
    const restart = m.restart && !m.restart.taken && m.restart.taker === p ? m.restart : null;
    if (this.offside.has(p)) return m.offside(p);
    // Played first time: the pass reached its player all the same.
    if (m.carrier !== p && this.pass && !restart) this.take(p, m.carrier);
    const header = act.kind === 'header';
    const hands = act.kind === 'throw';
    const first = p.touch.age > 1 && !restart && !p.holding;
    const v = m.world.ballVel;
    const rel = Math.hypot(v.x - p.vx, v.z - p.vz);
    const press = restart ? 0 : clamp((2.6 - m.pressure(p)) / 2.6, 0, 1) * (1.25 - p.skill('composure'));
    const weak = !header && !hands && act.foot !== p.info.foot ? 1 + 1.3 * (1 - p.info.attributes.weakFoot / 99) : 1;
    const twist = Math.abs(angleDiff(Math.atan2(o.dx, o.dz), p.yaw));
    // What makes any kick harder: pressure, running flat out, turning, a ball that is moving or in the air.
    let trouble = (1 + press * 1.1 + (p.speed / 9) ** 2 * 0.45 + clamp(twist - 0.5, 0, 2) * 0.35 + (first ? clamp(rel / 26, 0, 1) * 0.6 + clamp(from.y - 0.2, 0, 1) * 0.5 : 0)) * weak;
    if (!m.human(team)) trouble *= m.tuning(team).error;

    if (isShot(o.type) && !hands && (Math.abs(m.goalZ(team) - from.z) < 46 || o.aim)) this.shoot(p, o, from, header, trouble, first);
    else this.deliver(p, o, from, header, hands, trouble);

    p.holding = false;
    p.cool = Math.max(p.cool, TOUCH.kickAgain);
    m.carrier = null;
    if (restart) {
      restart.taken = true;
      this.noGoalFrom = restart.kind === 'indirect' || restart.kind === 'throwIn' ? p : null;
    }
    // Judged at this moment, not when the ball arrives.
    this.offside.clear();
    const free = restart && (restart.kind === 'throwIn' || restart.kind === 'goalKick' || restart.kind === 'corner');
    if (!free) {
      const line = Math.max(this.offsideLine(team), m.ahead(team, from.z));
      for (const q of m.teams[team]) if (q !== p && !q.out && m.ahead(team, q.z) > line + 0.12) this.offside.add(q);
    }
    m.possession = team;
  }

  private shoot(p: Footballer, o: Order, from: Vector3, header: boolean, trouble: number, first: boolean): void {
    const { m } = this;
    const { rng } = m;
    const { team } = p;
    const gz = m.goalZ(team);
    const dist = Math.hypot(from.x, gz - from.z);
    const aim = o.aim ?? { x: 0, y: 0.3 };
    const fin = dist > 22 ? p.skill('longShots') : p.skill('finishing');
    const skill = header ? p.skill('heading') : fin;
    const over = clamp((o.power - 0.82) / 0.18, 0, 1);
    const spread = lerp(KICK.spread[0], KICK.spread[1], skill) * (0.55 + dist / 24) * trouble * (header ? 1.25 : 1) * (o.type === 'powerShot' ? 1.45 : o.type === 'finesse' ? 0.85 : 1);
    const tx = m.xAt(team, aim.x * (GOAL.width / 2 - 0.28)) + rng.gauss(2.6) * spread;
    let ty = clamp(0.25 + aim.y * 1.95, 0.15, 2.3) + rng.gauss(2.4) * spread * 0.55 + over * over * (0.6 + dist * 0.05) * (o.type === 'powerShot' ? 1.4 : 1);
    ty = Math.max(0.12, ty);
    const target = new Vector3(tx, ty, gz);
    const top = lerp(KICK.shot[0], KICK.shot[1], p.skill('shotPower'));
    let sol: { velocity: Vector3; spin: Vector3 };
    if (o.type === 'chip' && !header) {
      target.y = clamp(ty, 0.6, 2.1);
      sol = solveLob(from, target, 0.7 + rng.gauss(2) * 0.04 * trouble, new Vector3(22, 0, 0), 24);
      sol.velocity.multiplyScalar(1 + rng.gauss(2) * 0.02 * trouble);
    } else {
      const speed = header ? lerp(9, 17, p.skill('heading') * 0.6 + o.power * 0.4) : top * lerp(0.62, 1, Math.pow(o.power, 0.8)) * (o.type === 'finesse' ? 0.76 : o.type === 'powerShot' ? 1.06 : 1) * (first ? 1.03 : 1);
      // Finesse starts outside the post and bends back in; a set ball bends as asked.
      const inward = o.curl ?? (o.type === 'finesse' ? -Math.sign(aim.x || 0.01) : 0);
      const spin = header ? new Vector3() : new Vector3(o.type === 'powerShot' ? -4 : lerp(8, -10, o.power), -inward * (o.type === 'finesse' || o.curl ? 46 : 0) * lerp(0.6, 1, p.skill('ballControl')), 0);
      sol = solveShot(from, target, Math.max(speed, dist * 0.62), spin);
    }
    m.stats[team].shots++;
    p.tally.shots++;
    const s = Math.sign(gz - from.z);
    const turned = new Vector3(s < 0 ? from.x : -from.x, from.y, Math.abs(gz - from.z));
    const tv = new Vector3(s < 0 ? sol.velocity.x : -sol.velocity.x, sol.velocity.y, -Math.abs(sol.velocity.z));
    const ts = new Vector3(s < 0 ? sol.spin.x : -sol.spin.x, sol.spin.y, s < 0 ? sol.spin.z : -sol.spin.z);
    const hit = flyToPlane(turned, tv, ts, 0, { x: 0, y: 0, time: 0, reached: false });
    this.shot = { by: p, t: m.time, framed: hit.reached && Math.abs(hit.x) < GOAL.width / 2 && hit.y < GOAL.height };
    this.struck = this.shot;
    this.pass = null;
    this.setBall(p, sol.velocity, sol.spin, o.type);
  }

  /** Passes, crosses, clearances and throws. */
  private deliver(p: Footballer, o: Order, from: Vector3, header: boolean, hands: boolean, trouble: number): void {
    const { m } = this;
    const { rng } = m;
    const { team } = p;
    const type: KickType = isShot(o.type) ? 'clear' : o.type;
    const loft = LOFT[type];
    const crossing = type === 'cross' || type === 'highCross' || type === 'drivenCross' || type === 'lowCross';
    const mate = o.target && !o.target.out ? o.target : null;
    const reachOf = loft ? lerp(16, 50, o.power) : lerp(8, 34, o.power);
    let x = p.x + o.dx * reachOf;
    let z = p.z + o.dz * reachOf;
    const arrive = type === 'driven' || type === 'lowCross' ? 11.5 : type === 'through' ? 5.5 : lerp(8, 10.5, o.power);
    const flight = (d: number) => (hands ? d / 11 : loft ? 0.35 + d / (type === 'loftedThrough' ? 23 : 21) : groundPass(d, arrive).time);
    if (o.spot) ({ x, z } = o.spot);
    else if (mate) {
      x = mate.x;
      z = mate.z;
      const through = type === 'through' || type === 'loftedThrough';
      const gx = m.dir[team];
      for (let i = 0; i < 3; i++) {
        const t = flight(Math.hypot(x - from.x, z - from.z));
        const room = through ? lerp(3, 11, o.power) : 0;
        x = mate.x + mate.vx * t * 0.85;
        z = mate.z + mate.vz * t * 0.85 + gx * room;
      }
    }
    if (type === 'clear' && !o.spot) {
      x = p.x + o.dx * 42;
      z = p.z + o.dz * 42;
    }
    if (type !== 'clear') {
      x = clamp(x, -PITCH.halfWidth + 0.8, PITCH.halfWidth - 0.8);
      z = clamp(z, 1.2, PITCH.length - 1.2);
    }
    const d = Math.max(1.5, Math.hypot(x - from.x, z - from.z));
    const skill = header ? p.skill('heading') * 0.8 : hands ? 0.85 : p.keeper ? p.skill('distribution') : crossing ? p.skill('crossing') : loft ? p.skill('longPassing') : p.skill('shortPassing');
    const sigma = (1.06 - skill) * (loft ? 0.16 : 0.13) * trouble * (header ? 1.5 : 1);
    const yaw = Math.atan2(x - from.x, z - from.z) + rng.gauss(2.3) * sigma;
    const length = d * (1 + rng.gauss(2.3) * sigma * (loft ? 0.7 : 0.55));
    const target = new Vector3(from.x + Math.sin(yaw) * length, 0.25, from.z + Math.cos(yaw) * length);
    let velocity: Vector3;
    let spin: Vector3;
    if (hands) {
      ({ velocity, spin } = solveLob(from, target.setY(0.5), clamp(0.62 - d * 0.012, 0.22, 0.6), new Vector3(4, 0, 0), lerp(13, 19, p.skill('strength'))));
    } else if (header) {
      ({ velocity, spin } = solveLob(from, target, type === 'clear' ? 0.6 : 0.12, new Vector3(), type === 'clear' ? 15 : 13));
    } else if (loft) {
      if (crossing) target.y = type === 'drivenCross' ? 1.1 : 1.75;
      const curl = (o.curl ?? 0) * 42;
      ({ velocity, spin } = solveLob(from, target, loft, new Vector3(type === 'clear' ? 14 : 24, -curl, 0), 33));
    } else {
      const speed = Math.min(26, groundPass(length, arrive).speed);
      velocity = new Vector3(Math.sin(yaw) * speed, from.y > 0.3 ? 0.3 : 0.25, Math.cos(yaw) * speed);
      spin = new Vector3(velocity.z, 0, -velocity.x).multiplyScalar(0.5 / BALL.radius);
    }
    if (type !== 'clear') {
      m.stats[team].passes++;
      p.tally.passes++;
    }
    this.shot = this.struck = null;
    this.pass = type === 'clear' ? null : { by: p, to: mate, team, t: m.time, type, x: target.x, z: target.z };
    if (type === 'clear') this.passer = null;
    this.setBall(p, velocity, spin, type);
  }

  /** What became of the last shot. Each one is counted once. */
  settleShot(as: 'goal' | 'saved' | 'blocked' | 'off'): void {
    const c0 = this.struck;
    if (as === 'goal' && c0?.settled) {
      // It was stopped, or so it seemed, and went in all the same.
      const c = this.m.stats[c0.by.team];
      if (c0.settled === 'blocked') c.blocked--;
      else if (c0.settled === 'off' || !c0.framed) c.offTarget--;
      if (c0.settled !== 'saved' || !c0.framed) {
        c.onTarget++;
        c0.by.tally.onTarget++;
      }
      c0.settled = 'goal';
      return;
    }
    const s = this.shot;
    if (!s) return;
    this.shot = null;
    s.settled = as;
    const c = this.m.stats[s.by.team];
    if (as === 'goal' || (as === 'saved' && s.framed)) {
      c.onTarget++;
      s.by.tally.onTarget++;
    } else if (as === 'blocked') c.blocked++;
    else c.offTarget++;
  }
}

const UP = new Vector3(0, 1, 0);
