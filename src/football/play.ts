import { Vector3 } from 'three';
import { BALL, GOAL } from '../core/config';
import { flyToPlane } from '../physics/trajectory';
import { clamp, lerp } from '../utils/math';
import { CONTACT, KICK, MOVE, PITCH, STAMINA, TOUCH } from './config';
import { groundPass, solveLob, solveShot } from './flight';
import { angleDiff, Footballer, type KickType, type Order, type Side, type SkillName } from './footballer';
import type { FootballMatch } from './match';

const SHOTS: KickType[] = ['shot', 'finesse', 'chip', 'powerShot'];
export const isShot = (t: KickType): boolean => SHOTS.includes(t);
const LOFT: Partial<Record<KickType, number>> = { loftedThrough: 0.4, lob: 0.55, cross: 0.5, highCross: 0.8, drivenCross: 0.24, clear: 0.72 };
/** Speed left when a ball along the ground gets there, m/s. */
const arrival = (t: KickType, power: number): number => (t === 'driven' || t === 'lowCross' ? 11.5 : t === 'through' ? 5.5 : lerp(8, 10.5, power));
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

/** What a first touch is taken with. */
type Part = 'inside' | 'outside' | 'sole' | 'thigh' | 'chest';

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
    const a = p.act!;
    if (a.style === 'diving') return d < 1.15 && b.y > 0.25 && b.y < 1.5;
    if (a.way === 'scissor') return d < 1.1 && b.y > 0.7 && b.y < 1.75;
    return a.kind === 'header' ? d < 0.85 && b.y > 1.25 && b.y < p.info.height + 0.35 + 0.45 * p.skill('jumping') : d < 1.3 && b.y < 1.35;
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
    const twist = Math.abs(angleDiff(dir, p.yaw));
    // Behind the body and not far: the heel is quicker than turning round.
    if (twist > KICK.heel && (o.type === 'pass' || o.type === 'through') && o.power < 0.6 && p.speed < 5) {
      const q = near(KICK.windup.heel);
      if (q.d < 0.85 && q.y < 0.3) {
        const foot = this.nearFoot(p, 0.12);
        p.start('kick', KICK.windup.heel + 0.26, KICK.windup.heel, p.yaw, { power: o.power, style: o.type, way: 'heel', y: q.y, foot });
        p.plant(foot, KICK.windup.heel);
        return;
      }
    }
    const at = near(w);
    if (at.d < 1.12 && at.y < 1.15) {
      const foot = this.nearFoot(p, 0.22);
      const way = at.y > KICK.volley ? 'volley' : 'ground';
      // Opening the body to play square or back takes a moment longer.
      const late = way === 'ground' ? clamp(twist - 1.3, 0, 1.8) * KICK.open : 0;
      p.start('kick', w + late + KICK.recover, w + late, dir, { power: o.power, style: o.type, way, y: at.y, foot });
      p.plant(foot, w + late);
      return;
    }
    const h = near(KICK.windup.header);
    if (h.d < 0.75 && h.y > 1.35 && h.y < p.info.height + 0.35 + 0.45 * p.skill('jumping')) {
      p.start('header', 0.75, KICK.windup.header, dir, { power: o.power, style: o.type, y: h.y });
      return;
    }
    if (isShot(o.type) || o.type === 'clear') this.stretch(p, o, dir);
    if (o.life <= 0) p.order = null;
  }

  /** The foot the ball is on. Close to the middle it is the better one. */
  private nearFoot(p: Footballer, margin: number): 'L' | 'R' {
    const b = this.m.ball;
    const side = (b.x - p.x) * Math.cos(p.yaw) - (b.z - p.z) * Math.sin(p.yaw);
    return side > margin ? 'L' : side < -margin ? 'R' : p.info.foot;
  }

  /** A ball that boot and forehead will both miss: throw the whole body at it, or hook it out of the air. */
  private stretch(p: Footballer, o: Order, dir: number): void {
    const { m } = this;
    const t = KICK.windup.dive;
    const q = m.path.at(t);
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    const d = Math.hypot(dx, dz);
    const nerve = p.skill('heading') * 0.5 + p.skill('jumping') * 0.5;
    // Does it come within an ordinary kick or header by itself? Then wait for it.
    for (let k = 1; k <= 12; k++) {
      const e = m.path.at(k * 0.05);
      const f = Math.hypot(e.x - p.x - p.vx * k * 0.05, e.z - p.z - p.vz * k * 0.05);
      if ((f < 1.05 && e.y < 1.1) || (f < 0.7 && e.y > 1.35 && e.y < p.info.height + 0.3)) return;
    }
    const inFront = d > 0.1 && Math.cos(angleDiff(Math.atan2(dx, dz), dir)) > 0.1;
    if (inFront && q.y > 0.42 && q.y < 1.35 && d > 0.9 && d < 1.5 + p.speed * t * 0.55 + 0.5 * nerve) {
      p.start('header', 1.75, t, Math.atan2(dx, dz), { power: o.power, style: 'diving', y: q.y });
      const v = Math.min((d - 0.62) / t, Math.max(p.speed, 4) + 1.6);
      p.vx = (dx / d) * v;
      p.vz = (dz / d) * v;
      return;
    }
    const s = m.path.at(KICK.windup.scissor);
    const r = Math.hypot(s.x - p.x - p.vx * 0.2, s.z - p.z - p.vz * 0.2);
    if (isShot(o.type) && s.y > 0.95 && s.y < 1.55 && r < 0.95 && p.skill('agility') + p.skill('finishing') > 1.35) {
      p.start('kick', 1.7, KICK.windup.scissor, dir, { power: o.power, style: o.type, way: 'scissor', y: s.y, foot: p.info.foot });
    }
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
    const vb = Math.hypot(v.x, v.z);
    const tx = b.x + v.x * 0.12 - p.x;
    const tz = b.z + v.z * 0.12 - p.z;
    const d = Math.hypot(tx, tz);
    if (p.wish < 0.4) {
      if (d < 0.75) return;
      p.wx = tx / d;
      p.wz = tz / d;
      p.wish = Math.min(p.top, Math.max(2.6, vb + 0.8));
      return;
    }
    // The stick has gone somewhere else: get to the ball first, then turn with it.
    const astray = 1 - (p.wx * tx + p.wz * tz) / (d || 1);
    if (d < 0.5 || (p.touchCool > 0.06 && d < 1.2 && astray < 0.2)) return;
    const k = clamp((d - 0.4) / 0.8, 0.3, 1);
    const x = lerp(p.wx, tx / d, k);
    const z = lerp(p.wz, tz / d, k);
    const n = Math.hypot(x, z) || 1;
    p.wx = x / n;
    p.wz = z / n;
    // The ball is running away: go after it.
    if (d > 0.85) p.wish = Math.max(p.wish, Math.min(p.top, vb + 1.2, p.wish + (d > 1.9 ? 3 : 0.9)));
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
        const sa = a.hold + (a.shield ? 0.35 : 0);
        const sb = b.hold + (b.shield ? 0.35 : 0);
        const loser = sa < sb ? a : b;
        const other = loser === a ? b : a;
        if (!loser.free || !m.rng.chance(clamp((close - 1) * 0.5, 0, 0.7) * clamp(Math.abs(sa - sb) * 2, 0.12, 0.8) * dt * 24)) continue;
        // Which way the push goes, and whether it came from where it could not be seen.
        const px = loser === b ? nx : -nx;
        const pz = loser === b ? nz : -nz;
        const back = px * Math.sin(loser.yaw) + pz * Math.cos(loser.yaw);
        const force = close * (other.info.weight / loser.info.weight);
        this.knock(loser, px, pz, force * (loser.speed > 5 ? 1.15 : 0.9) + 1.2);
        if (loser === m.carrier && back > 0.65 && force > 2.4 && m.rng.chance(0.5)) return m.foul(other, loser, clamp(0.1 + force * 0.07, 0, 0.6));
      }
    }
  }

  /** Off balance or off the feet, the way the push goes. `force` is roughly a closing speed in m/s. */
  private knock(p: Footballer, dx: number, dz: number, force: number): void {
    if (!p.free && p.act?.kind !== 'stumble' && p.act?.kind !== 'skill' && p.act?.kind !== 'kick') return;
    const left = dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw);
    const fwd = dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw);
    const stays = CONTACT.fall * (0.8 + 0.4 * p.skill('balance'));
    if (force < stays) {
      p.start('stumble', lerp(0.36, 0.75, clamp(force / stays, 0, 1)), 0, p.yaw, { power: clamp(0.5 + left * 0.5, 0, 1) });
      return;
    }
    const style = fwd < -0.55 && p.speed < 4 ? 'back' : p.speed > 6 && force > stays * 1.15 ? 'roll' : 'trip';
    p.start('fall', CONTACT.down[style], 0, p.yaw, { style, foot: left > 0 ? 'L' : 'R' });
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
    const guarded = owner ? Math.hypot(b.x - owner.x, b.z - owner.z) - 0.45 - 0.35 * owner.skill('dribbling') - (owner.shield ? 0.3 * owner.skill('strength') : 0) : 0;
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
    if (p.leave) return true;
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

  private setBall(p: Footballer, v: Vector3, spin: Vector3, type: Order['type'] | 'touch' | 'control' | 'deflection', foot?: 'L' | 'R'): void {
    const { m } = this;
    const b = m.ball;
    m.world.deflect(v, spin);
    this.kicked = true;
    m.lastTouch = p;
    if (p !== this.noGoalFrom) this.noGoalFrom = null;
    const left = (b.x - p.x) * Math.cos(p.yaw) - (b.z - p.z) * Math.sin(p.yaw) > 0;
    p.touch.foot = foot ?? (p.act?.kind === 'kick' ? p.act.foot : left ? 'L' : 'R');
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
    if (rel > 17 && p.free) p.start('stumble', 0.35, 0, p.yaw, { power: 0.5 });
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
    const press = m.pressure(p);
    // The part of the body that suits the height, and on the ground the side of the boot that suits the way out.
    const turn = angleDiff(Math.atan2(dx, dz), p.yaw);
    const foot = this.nearFoot(p, 0.1);
    const outward = turn * (foot === 'L' ? 1 : -1);
    const part: Part = b.y > 1.05 ? 'chest' : b.y > 0.5 ? 'thigh' : !run ? (rel < 7 && b.y < 0.2 ? 'sole' : 'inside') : Math.abs(turn) > 2.2 && p.speed < 3.5 ? 'sole' : outward > 0.45 && outward < 1.9 ? 'outside' : 'inside';
    const comes = Math.atan2(-bv.x, -bv.z);
    const across = rel > 3 ? Math.abs(angleDiff(Math.atan2(dx, dz), comes)) : 1.5;
    const weak = part === 'chest' || part === 'thigh' || foot === p.info.foot ? 1 : 1 + 0.5 * (1 - p.info.attributes.weakFoot / 99);
    // What makes a touch run away: a hard ball, an awkward height, somebody close, running, letting it run across the body.
    const hard = load * load * TOUCH.hard[part] * weak * (1 + 0.35 * clamp((2.2 - press) / 2.2, 0, 1) + 0.3 * (p.speed / 9) ** 2 + 0.25 * clamp(across - 1.6, 0, 1.5));
    const err = hard * (1.15 - p.skill('ballControl')) * 3.1;
    // Room in front: into it. Somebody there: under the sole and dead.
    const slack = clamp((press - 1.2) / 3, 0, 1);
    const gap = 0.36;
    const speed = Math.min(p.speed + 1.8, want.speed);
    const far = run ? lerp(0.42, this.range(p, speed) * 0.82, slack) : 0.4;
    const v = this.v.set((p.x + p.vx * gap * 0.6 + dx * (far + speed * gap * 0.55) - b.x) / gap, b.y > 0.4 ? -0.6 : 0, (p.z + p.vz * gap * 0.6 + dz * (far + speed * gap * 0.55) - b.z) / gap);
    // The heavier the touch, the more of the ball's own way it keeps.
    const keep = clamp((hard - 0.35) * 0.22 * (1.2 - p.skill('ballControl')) * 2, 0, 0.4);
    v.x = lerp(v.x, bv.x * 0.55, keep) + rng.gauss(2) * err;
    v.z = lerp(v.z, bv.z * 0.55, keep) + rng.gauss(2) * err;
    if (part === 'thigh' || part === 'chest') v.y = part === 'chest' ? 0.4 : 0.9;
    p.touchCool = gap * (part === 'chest' || part === 'thigh' ? 1.1 : 0.7);
    if (p.free) p.start('control', part === 'chest' ? 0.42 : 0.32, 0.05, p.yaw, { y: b.y, style: part, foot });
    this.setBall(p, v, this.w.set(v.z, 0, -v.x).multiplyScalar((part === 'sole' ? 0.9 : 0.4) / BALL.radius), 'control', foot);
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

  /** Where the body will be heading in about a third of a second, given what its legs can do from here. */
  private soon(p: Footballer, dx: number, dz: number, wish: number): { x: number; z: number; v: number } {
    const a = p.info.attributes;
    const t = TOUCH.foresee;
    const v = p.speed;
    const wx = dx * wish - p.vx;
    const wz = dz * wish - p.vz;
    if (v < 0.4) {
      const l = Math.min(wish, lerp(MOVE.accel[0], MOVE.accel[1], a.acceleration / 99) * t);
      return { x: dx * l, z: dz * l, v: l };
    }
    const tx = p.vx / v;
    const tz = p.vz / v;
    const along = clamp(wx * tx + wz * tz, -lerp(MOVE.brake[0], MOVE.brake[1], a.balance / 99) * t, 2.6 * t);
    const side = clamp(wx * -tz + wz * tx, -lerp(MOVE.turn[0], MOVE.turn[1], a.agility / 99) * t, lerp(MOVE.turn[0], MOVE.turn[1], a.agility / 99) * t);
    const x = p.vx + tx * along - tz * side;
    const z = p.vz + tz * along + tx * side;
    return { x, z, v: Math.hypot(x, z) };
  }

  /** How far ahead of the body a touch lets the ball run at this pace. Better feet keep it closer. */
  range(p: Footballer, v: number): number {
    if (p.shield) return 0.42;
    const t = TOUCH.range;
    let i = 1;
    while (i < t.length - 1 && v > t[i]![0]) i++;
    const [a, b] = [t[i - 1]!, t[i]!];
    const far = lerp(a[1], b[1], clamp((v - a[0]) / (b[0] - a[0]), 0, 1)) * (1.16 - 0.3 * p.skill('dribbling')) * (p.sprint && v > 6.5 ? 1.08 : 1);
    return p.close || p.order ? Math.min(far, lerp(0.42, 0.72, clamp(v / 5.5, 0, 1))) : far;
  }

  /** The foot that is swinging through to the front just now, or null while neither can reach a ball. */
  private swinging(p: Footballer): 'L' | 'R' | null {
    if (p.speed < TOUCH.steps || !p.stepping) return p.touch.foot === 'L' ? 'R' : 'L';
    const half = (p.stride * 2) % 1;
    if (half < TOUCH.swing[0] || half > TOUCH.swing[1]) return null;
    return p.stride > 0.5 ? 'L' : 'R';
  }

  /**
   * One touch of a run with the ball. The boot can only meet it while that leg swings forward, and sends it along the way the body
   * is going to go, not simply where the stick points: turning takes several touches, a full stop kills the ball first.
   */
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
    const go = this.soon(p, dx, dz, run || p.shield ? p.wish : 0);
    const slow = go.v < 1.1;
    // Which way the ball is wanted: along the body's path, or toward the stick when nearly standing.
    const wx = slow ? dx : go.x / go.v;
    const wz = slow ? dz : go.z / go.v;
    const ahead = rx * wx + rz * wz;
    const aside = rx * wz - rz * wx;
    if (!run && !p.shield) {
      // Standing on it: only stop it from rolling away.
      if (v.length() < 0.35 && Math.hypot(rx, rz) < 0.62) return;
    } else {
      // Leave it alone while it runs where it should, until the legs have caught up with it.
      const back = (v.x - p.vx) * wx + (v.z - p.vz) * wz;
      const drift = Math.abs(v.x * wz - v.z * wx) + Math.abs(aside) * 1.4;
      const caught = ahead < 0.5 || (ahead < 0.52 + speed * 0.045 && back < 0.35);
      if (!caught && drift < 0.8 + speed * 0.07 && ahead < 1.15) return;
    }
    let foot = this.swinging(p);
    if (!foot) {
      // Between steps. Only a ball about to be run over is poked anyway.
      if (ahead > 0.12 && Math.abs(aside) < 0.5) return;
      foot = aside > 0 ? 'L' : 'R';
    } else if (speed < TOUCH.steps && Math.abs(aside) > 0.16) foot = aside > 0 ? 'L' : 'R';
    const pace = clamp((go.v - 2) / 6, 0, 1);
    const loose = (1.05 - p.skill('dribbling')) * (0.3 + pace * 1.1) * (1 + 0.4 * clamp(2 - m.pressure(p), 0, 2));
    const t = this.v;
    if (slow) {
      const gap = 0.32;
      t.set((p.x + go.x * gap + dx * 0.42 - b.x) / gap, 0, (p.z + go.z * gap + dz * 0.42 - b.z) / gap);
      const l = t.length();
      if (l > 3.4) t.multiplyScalar(3.4 / l);
      p.touchCool = 0.2;
    } else {
      // Pushed off faster than the body, without roll: the grass takes that back and the runner catches up.
      const room = this.range(p, go.v) * (1 + rng.gauss(2) * loose * 0.16) - Math.max(0.3, ahead);
      const push = room > 0 ? Math.sqrt(2 * (4.3 + 0.45 * go.v) * room) : room * 2.2;
      const keep = foot === 'L' ? 0.09 : -0.09;
      const tidy = (keep - aside) / 0.42;
      t.set(go.x + wx * push + wz * tidy, 0, go.z + wz * push - wx * tidy);
      p.touchCool = Math.min(0.3, 0.16 + push * 0.05);
    }
    t.x += rng.gauss(2) * loose * 0.8;
    t.z += rng.gauss(2) * loose * 0.8;
    this.setBall(p, t, this.w.set(t.z, 0, -t.x).multiplyScalar(TOUCH.roll / BALL.radius), 'touch', foot);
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
        q.start('stumble', 0.42, 0, q.yaw, { power: m.rng.chance(0.5) ? 0.1 : 0.9 });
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
    } else p.start('tackle', 0.52, 0.16, yaw, { style: Math.hypot(b.x + v.x * 0.16 - p.x, b.z + v.z * 0.16 - p.z) > 0.8 ? 'poke' : 'block' });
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
      const win = clamp(0.42 + (own - keep) * 0.8 + clamp(cd - 0.75, -0.4, 0.9) * 0.55 + (slide ? 0.08 : 0), 0.08, 0.95);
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
          this.knock(c, fx, fz, hard * (p.info.weight / c.info.weight));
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
    const yaw = p.act?.yaw ?? p.yaw;
    this.knock(c, Math.sin(yaw), Math.cos(yaw), severity > 0.38 ? 5 + severity * 4 : 2.5);
    c.cool = 0.4;
    m.foul(p, c, clamp(severity, 0, 1));
  }

  // --- Striking ------------------------------------------------------------------------------------

  /** Who a pass in this direction and strength is probably for. A person means the one they point at, whatever stands in the way. */
  pickMate(p: Footballer, o: Pick<Order, 'type' | 'dx' | 'dz' | 'power'>, spread = 0.95, person = false): Footballer | null {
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
      const score = a * (person ? 2.6 : 1.6) + Math.abs(d - want) / (long ? 40 : 26) + this.risk(p, dx / d, dz / d, d) * (person ? 0.08 : long ? 0.1 : 0.45) + (this.wouldBeOffside(q) ? (person ? 0.2 : 0.35) : 0);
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
    const twist = act.way === 'heel' ? 0.9 : Math.abs(angleDiff(Math.atan2(o.dx, o.dz), p.yaw));
    const awkward = act.way === 'heel' ? 1.25 : act.way === 'scissor' ? 1.45 : act.style === 'diving' ? 1.2 : 1;
    // What makes any kick harder: pressure, running flat out, turning, a ball that is moving or in the air.
    let trouble = (1 + press * 1.1 + (p.speed / 9) ** 2 * 0.45 + clamp(twist - 0.5, 0, 2) * 0.35 + (first ? clamp(rel / 26, 0, 1) * 0.6 + clamp(from.y - 0.2, 0, 1) * 0.5 : 0)) * weak * awkward;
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

  /** Where a pass of this kind and a team-mate who keeps running will come together. */
  meeting(from: { x: number; z: number }, type: KickType, power: number, mate: Footballer, hands = false): { x: number; z: number } {
    const loft = LOFT[type];
    const arrive = arrival(type, power);
    const flight = (d: number) => (hands ? d / 11 : loft ? 0.35 + d / (type === 'loftedThrough' ? 23 : 21) : groundPass(d, arrive).time);
    const room = type === 'through' || type === 'loftedThrough' ? lerp(3, 11, power) * this.m.dir[mate.team] : 0;
    let { x, z } = mate;
    for (let i = 0; i < 3; i++) {
      const t = flight(Math.hypot(x - from.x, z - from.z));
      x = mate.x + mate.vx * t * 0.85;
      z = mate.z + mate.vz * t * 0.85 + room;
    }
    return { x, z };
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
    const arrive = arrival(type, o.power);
    if (o.spot) ({ x, z } = o.spot);
    else if (mate) ({ x, z } = this.meeting(from, type, o.power, mate, hands));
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
    const sigma = (1.06 - skill) * (loft ? 0.16 : 0.13) * trouble * (header ? 1.5 : 1) * (crossing ? 1 + 0.35 * clamp((2.4 - m.pressure(p)) / 2.4, 0, 1) + 0.25 * clamp((p.speed - 5) / 4, 0, 1) : 1);
    const yaw = Math.atan2(x - from.x, z - from.z) + rng.gauss(2.3) * sigma;
    const length = d * (1 + rng.gauss(2.3) * sigma * (loft ? 0.7 : 0.55));
    const target = new Vector3(from.x + Math.sin(yaw) * length, 0.25, from.z + Math.cos(yaw) * length);
    let velocity: Vector3;
    let spin: Vector3;
    if (hands) {
      ({ velocity, spin } = solveLob(from, target.setY(0.5), o.flat ? 0.14 : clamp(0.62 - d * 0.012, 0.22, 0.6), new Vector3(4, 0, 0), lerp(13, 19, p.skill('strength')) + (o.flat ? 5 : 0)));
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
    if (this.pass && !hands && !loft) m.brains[team].passed(p, mate);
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
