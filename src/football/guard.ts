import { Vector3 } from 'three';
import { BALL, GOAL } from '../core/config';
import { clamp, lerp } from '../utils/math';
import { KEEPER, PITCH } from './config';
import type { Footballer, Side } from './footballer';
import type { FootballMatch } from './match';

/** How much of the way to the ball is covered by arm or leg instead of the whole body. */
const SPAN: Record<string, number> = { dive: 0.95, low: 0.95, smother: 0.95, reflex: 0.95, foot: 0.8 };
const REACH = { standing: 0.72, reflex: 1.3, hands: 0.17, body: 0.27, dive: [4.6, 6.4], maxDive: 2.55 } as const;

/** What a keeper has seen of the ball, a moment ago. */
interface Glimpse {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/**
 * A goalkeeper in open play. Everything is judged from the visible ball as it was one reaction time ago:
 * position and velocity, never who means to shoot where. A dive, once begun, is not corrected, and the ball
 * is stopped only if hands or body are really in its way.
 */
export class Guard {
  /** Saving or holding: the ordinary ball-control code leaves this player alone. */
  busy = false;
  /** Hands during a dive, world space: the animation reaches for the same point. */
  readonly hands = new Vector3();
  readonly hips = new Vector3();
  dive: { sx: number; sz: number; tx: number; ty: number; tz: number; t: number; dur: number; style: 'dive' | 'low' | 'catch' | 'punch' | 'smother' | 'foot' | 'reflex' } | null = null;
  private readonly seen: Glimpse[] = [];
  private holdTime = 0;
  /** Seconds since the last reaction to a new flight. */
  private settledT = 0;
  private lastSpeed = 0;
  private skew = { x: 0, y: 0 };
  private rushing = 0;
  /** Set, because an opponent in range can be seen swinging a leg at the ball. */
  braced = false;
  /**
   * What a person asks of their own goalkeeper: go for the ball, come out but stay up, or hold the middle of the area; cover the
   * far post; stand further over. Nothing here is ever set for a computer side, and nobody else reads it.
   */
  readonly call = { kind: null as 'out' | 'contain' | 'centre' | null, far: false, x: 0, z: 0 };
  /** Steered by hand: does not look for a place by itself. `still` while the stick rests, `alone` when saves are the person's business too. */
  readonly led = { on: false, still: true, alone: false };
  /** Let go of, or passed back by a team-mate: feet only until somebody else has touched it. */
  private feetOnly = false;
  private held = false;

  constructor(
    private readonly m: FootballMatch,
    readonly team: Side,
  ) {}

  get player(): Footballer {
    return this.m.keeperOf(this.team);
  }
  private get level() {
    return this.m.tuning(this.team);
  }

  reset(): void {
    this.dive = null;
    this.busy = false;
    this.seen.length = 0;
    this.holdTime = this.rushing = 0;
    this.player.holding = this.held = false;
    this.braced = this.feetOnly = false;
    this.dismiss();
    this.led.on = false;
  }

  /** Back to looking after themself. */
  dismiss(): void {
    Object.assign(this.call, { kind: null, far: false, x: 0, z: 0 });
  }

  /** Has the ball in the hands. */
  collect(p: Footballer): void {
    const { m } = this;
    const from = m.carrier;
    if (m.play.shot && m.play.shot.by.team !== this.team) m.play.settleShot('saved');
    m.play.take(p, from);
    if (!m.live) return;
    p.holding = true;
    p.order = null;
    this.busy = true;
    this.holdTime = 0;
    p.vx *= 0.4;
    p.vz *= 0.4;
  }

  update(dt: number): void {
    const { m } = this;
    const p = this.player;
    const { world } = m;
    this.seen.push({ x: world.ballPos.x, y: world.ballPos.y, z: world.ballPos.z, vx: world.ballVel.x, vy: world.ballVel.y, vz: world.ballVel.z });
    const a = p.info.attributes;
    // People take this long to see, decide and start moving.
    const delay = lerp(0.24, 0.15, (a.reflexes * 0.7 + a.reactions * 0.3) / 99) + this.level.delay * 0.06;
    while (this.seen.length > Math.max(2, Math.round(delay / dt))) this.seen.shift();
    if (this.held && !p.holding) this.feetOnly = true;
    this.held = p.holding;
    const last = m.lastTouch;
    if (last && last !== p) this.feetOnly = last.team === this.team && !!m.play.pass && m.play.pass.team === this.team && !m.play.struck;
    if (p.holding) return this.carry(p, dt);
    if (this.dive) this.fly(p, dt);
    else this.busy = false;
    if (!m.live || this.dive) return;
    if (!world.held) this.stop(p);
    if (m.live && !p.holding && !this.dive && p.free && !(this.led.on && this.led.alone)) this.consider(p, dt);
  }

  /** Where to stand and when to leave the line: called at the movement rate by the team's brain. */
  position(p: Footballer): void {
    const { m } = this;
    const g = this.seen[0];
    if (!g || p.holding || this.dive) return;
    const line = m.ahead(this.team, 0) === 0 ? 0 : PITCH.length;
    const out = line === 0 ? 1 : -1;
    const bx = g.x;
    const bz = Math.abs(g.z - line);
    const dist = Math.hypot(bx, bz);
    const skill = p.skill('positioning');
    p.face = { x: m.ball.x, z: m.ball.z };
    const danger = m.possession !== this.team;
    // Somebody near is winding up: stand still, on both feet, until it is clear where the ball goes.
    this.braced = danger && dist < 27 && m.active((1 - this.team) as Side).some((q) => (q.act?.kind === 'kick' || q.act?.kind === 'header') && q.act.t < q.act.at && Math.hypot(q.x - m.ball.x, q.z - m.ball.z) < 2.2);
    if (this.call.kind && danger && this.obey(p, line, out)) return;
    // A ball played behind the defence: go if it can be reached clearly before anybody else.
    const c = m.carrier;
    if (!c && m.live && !m.play.shot) {
      const mine = this.arrival(p);
      if (mine && Math.abs(mine.x) < PITCH.boxHalf - 0.5 && Math.abs(mine.z - line) < PITCH.boxDepth + (m.tactic[this.team] === 'highPress' ? 9 : 3)) {
        let theirs = 9;
        for (const q of m.active((1 - this.team) as Side)) theirs = Math.min(theirs, this.arrival(q)?.t ?? 9);
        let ours = 9;
        for (const q of m.active(this.team)) if (q !== p) ours = Math.min(ours, this.arrival(q)?.t ?? 9);
        const margin = lerp(0.45, 0.12, skill) - (this.rushing > 0 ? 0.25 : 0);
        if (mine.t + margin < theirs && (mine.t < ours || theirs < ours + 0.5) && (mine.y < 0.9 || mine.t < 1.6)) {
          this.rushing = 0.5;
          p.toward(mine.x, mine.z, p.top, 0.1);
          p.sprint = true;
          return;
        }
      }
    }
    this.rushing = Math.max(0, this.rushing - 1 / 60);
    // Alone against an attacker: come out and close the angle.
    if (c && danger && dist < 21) {
      const cover = m.active(this.team).some((q) => q !== p && Math.abs(q.z - line) < bz - 0.5 && Math.hypot(q.x - bx * 0.7, (Math.abs(q.z - line) - bz * 0.7) * 1) < 4.5);
      if (!cover && dist < 17) {
        const gap = Math.hypot(m.ball.x - p.x, m.ball.z - p.z);
        const far = clamp(dist * lerp(0.4, 0.62, p.skill('oneOnOne')), 2, 11);
        if (gap > 2.4) {
          p.toward((bx / dist) * far, line + out * (bz / dist) * far, 6.4, 0.25);
          return;
        }
      }
    }
    // On the line from the ball to the middle of the goal, further out the further away the ball is.
    const off = danger ? clamp(0.9 + dist * 0.075, 0.9, dist > 45 ? 9 : 4.2) : clamp(dist * 0.13, 1, 13);
    const wrong = (1 - skill) * 0.8 * (1.4 - this.level.mind);
    let x = clamp((bx / dist) * off + Math.sin(m.time * 0.7 + this.team) * wrong, -3.2, 3.2);
    if (this.call.far) x = -Math.sign(bx || 1) * KEEPER.far;
    x += this.call.x;
    const z = line + out * clamp((bz / dist) * off + this.call.z * out, 0.5, 24);
    const d = Math.hypot(x - p.x, z - p.z);
    if (this.braced && d < 1.3) {
      p.wish = 0;
      return;
    }
    p.toward(x, z, d > 5 ? 5.8 : d > 1.2 ? 4.2 : 2.6, 0.12);
  }

  /** Carry out what the person asked for. False when there is nothing to do for it. */
  private obey(p: Footballer, line: number, out: number): boolean {
    const { m } = this;
    const b = m.ball;
    const v = m.world.ballVel;
    const { kind } = this.call;
    this.braced = false;
    const gx = -b.x;
    const gz = line - b.z;
    const goal = Math.hypot(gx, gz) || 1;
    if (kind === 'centre') {
      // On the way from the ball to the goal, in the middle of the area.
      const far = Math.min(KEEPER.centre, goal - 1);
      p.toward(-(gx / goal) * far, line + out * Math.max(0.5, Math.abs(gz / goal) * far), p.top, 0.2);
      return true;
    }
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    const c = m.carrier;
    if (kind === 'contain') {
      const gap = clamp(goal * 0.4, 2.2, KEEPER.contain);
      const t = clamp(d / 14, 0, 0.5);
      p.toward(b.x + v.x * t + (gx / goal) * gap, b.z + v.z * t + (gz / goal) * gap, p.top, 0.15);
      p.sprint = d > 7;
      this.wall(p, d);
      return true;
    }
    // Out: straight for the ball, or for where a loose one can be met first.
    const s = c ? null : this.arrival(p);
    const t = clamp(d / (p.top + 3), 0, 0.8);
    const x = s ? s.x : b.x + v.x * t;
    const z = s ? s.z : b.z + v.z * t;
    p.toward(x, z, p.top, 0.05);
    // No easing off in front of somebody else's ball.
    if (c || d > 3) p.wish = p.top;
    p.sprint = true;
    p.face = d < 4 ? { x: b.x, z: b.z } : null;
    if (!p.free || b.y > 1) return true;
    const foe = m.nearest((1 - this.team) as Side, b.x, b.z);
    const theirs = foe ? Math.hypot(foe.x - b.x, foe.z - b.z) : 9;
    if (this.inOwnBox(p) && this.mayHandle()) {
      // Down at the ball if somebody would otherwise play it first. A loose one is simply picked up.
      if (theirs < 2.2 && d < KEEPER.smother + clamp(theirs - 0.6, 0, 0.7)) this.spread(p);
    } else if (c && d < 1.2 && d < theirs + 0.35) m.play.tackle(p, false);
    else if (c && d < 2.3 && theirs > 1 && p.speed > 4.5) m.play.tackle(p, true);
    return true;
  }

  /** An attacker close by swings a leg at the ball: stand still, then make the body as wide as it goes, toward the side their body points at. */
  private wall(p: Footballer, d: number): boolean {
    const { m } = this;
    const q = m.active((1 - this.team) as Side).find((k) => k.act?.kind === 'kick' && !k.act.done && Math.hypot(k.x - m.ball.x, k.z - m.ball.z) < 1.8);
    if (!q || d > 7) return false;
    p.wish = 0;
    if (d > 5 || !p.free || !this.inOwnBox(p) || q.act!.at - q.act!.t > 0.12) return true;
    // What can be read from hips and shoulders, and it can be read wrongly.
    const at = q.x + (Math.sin(q.yaw) / (Math.cos(q.yaw) || 1e-3)) * (p.z - q.z) + m.rng.gauss(2) * (1.25 - p.skill('oneOnOne'));
    this.launch(p, p.x + clamp(at - p.x, -1, 1), 0.35 + 0.35 * m.rng.next(), p.z, 0.16, 'foot');
    return true;
  }

  /** Down at a ball on the ground, hands first, to where it is going to be. */
  private spread(p: Footballer): void {
    const b = this.m.world.ballPos;
    const v = this.m.world.ballVel;
    const t = clamp(Math.hypot(b.x - p.x, b.z - p.z) * KEEPER.dive, 0.14, 0.34);
    this.launch(p, b.x + v.x * t, 0.2, b.z + v.z * t, t, 'smother');
  }

  // --- By hand ---------------------------------------------------------------------------------------

  /** Thrown to one side, or forward at the feet of an attacker, because the person said so. As final as any other dive. */
  leap(dx: number, dz: number, quick = false): boolean {
    const { m } = this;
    const p = this.player;
    const l = Math.hypot(dx, dz);
    if (!m.live || p.holding || this.dive || !p.free || l < 0.1) return false;
    const line = m.ahead(this.team, 0) === 0 ? 0 : PITCH.length;
    const out = line === 0 ? 1 : -1;
    if ((dz * out) / l > 0.8) {
      this.launch(p, p.x + (dx / l) * 1.8, 0.2, p.z + (dz / l) * 1.8, 0.28, 'smother');
      return true;
    }
    const side = Math.sign(dx || 1);
    // The height is that of the ball as seen; how far, unless the person does it all alone, too.
    const q = this.foresee(p, this.seen[0]!);
    const meant = q && Math.sign(q.x - p.x) === side ? q : null;
    const max = quick ? REACH.reflex : REACH.maxDive;
    const reach = meant && !this.led.alone ? clamp(Math.abs(meant.x - p.x), 0.75, max) : max * 0.92;
    const y = clamp(meant?.y ?? 0.5, 0.12, 2.35);
    const speed = lerp(REACH.dive[0], REACH.dive[1], p.skill('diving'));
    if (quick) this.launch(p, p.x + side * reach, y, p.z, 0.09 + Math.max(0, reach - 0.35) / lerp(5.5, 8, p.skill('reflexes')), y < 0.5 ? 'foot' : 'reflex');
    else this.launch(p, p.x + side * reach, y, p.z, Math.max(0.1, (reach - 0.45) / speed + 0.06), y < 0.7 ? 'low' : 'dive');
    return true;
  }

  /** Whatever part gets there: a fist to a high ball, an arm or a leg to a shot, a foot to a ball close by. */
  react(): boolean {
    const { m } = this;
    const p = this.player;
    if (!m.live || p.holding || this.dive || !p.free || !this.inOwnBox(p)) return false;
    if (this.reachUp(p, 'punch')) return true;
    if (this.wall(p, Math.hypot(m.ball.x - p.x, m.ball.z - p.z)) && this.dive) return true;
    const q = this.foresee(p, this.seen[0]!);
    if (q && Math.abs(q.x - p.x) < REACH.reflex + 0.2 && q.y < 2.4) return this.leap(Math.sign(q.x - p.x) || 1, 0, true);
    const b = m.world.ballPos;
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    if (d > 1.7 || b.y > 0.8) return false;
    this.launch(p, b.x, Math.max(0.12, b.y), b.z, 0.12, 'foot');
    return true;
  }

  /** Both hands to it: a cross out of the air, or down on a ball at somebody's feet. */
  grab(): boolean {
    const { m } = this;
    const p = this.player;
    if (!m.live || p.holding || this.dive || !p.free || !this.inOwnBox(p)) return false;
    if (this.reachUp(p, 'catch')) return true;
    const b = m.world.ballPos;
    if (Math.hypot(b.x - p.x, b.z - p.z) > 2.6 || b.y > 0.9) return false;
    this.spread(p);
    return true;
  }
  private reachUp(p: Footballer, style: 'punch' | 'catch'): boolean {
    for (let i = 2; i < 13; i++) {
      const q = this.m.path.points[i]!;
      if (q.y < 1.5 || q.y > 2.75 || Math.hypot(q.x - p.x, q.z - p.z) > 0.6 + q.t * 4.2) continue;
      this.launch(p, q.x, q.y, q.z, q.t, style);
      return true;
    }
    return false;
  }

  /** Put it on the grass and play on with the feet. */
  drop(): boolean {
    const { m } = this;
    const p = this.player;
    if (!p.holding || this.dive || p.act) return false;
    p.holding = this.held = this.busy = false;
    this.feetOnly = true;
    m.holdBall(p.x + Math.sin(p.yaw) * 0.5, 0.42, p.z + Math.cos(p.yaw) * 0.5);
    m.world.launch(_a.set(p.vx, -0.6, p.vz), _b.set(0, 0, 0));
    m.carrier = m.lastTouch = p;
    m.play.kicked = true;
    return true;
  }

  /** From the feet into the hands, where the laws allow it. */
  pickUp(): boolean {
    const { m } = this;
    const p = this.player;
    const b = m.ball;
    if (!m.live || m.carrier !== p || this.feetOnly || !p.free || !this.inOwnBox(p) || !this.inOwnBox(b) || b.y > 0.6 || Math.hypot(b.x - p.x, b.z - p.z) > 1.1) return false;
    this.collect(p);
    p.start('gather', 0.4, 0.1, p.yaw);
    return true;
  }

  private arrival(q: Footballer): { t: number; x: number; y: number; z: number } | null {
    for (const s of this.m.path.points) {
      if (s.y > 2.3) continue;
      if (Math.hypot(s.x - q.x - q.vx * 0.15, s.z - q.z - q.vz * 0.15) <= Math.max(0, s.t - 0.1) * q.top * 0.86 + 0.7) return s;
    }
    return null;
  }

  /** The flight as seen, drawn on to the keeper's own plane: where it crosses, when, and how old the picture is. */
  private foresee(p: Footballer, g: Glimpse): { x: number; y: number; t: number; drag: number; late: number; own: number; dz: number; vz: number } | null {
    const line = this.m.ahead(this.team, 0) === 0 ? 0 : PITCH.length;
    const vz = g.vz * (line === 0 ? -1 : 1);
    if (vz < 5) return null;
    const own = Math.abs(p.z - line);
    const dz = Math.abs(g.z - line) - own;
    const t = dz / vz;
    const late = this.seen.length / 120;
    if (t < late * 0.5 || t > 1.5) return null;
    const drag = 1 + 0.012 * vz * t;
    const tt = t * drag;
    const y = g.y + g.vy * tt - 4.9 * tt * tt;
    return { x: g.x + g.vx * tt, y: Math.max(0.12, y < 0 ? -y * 0.3 : y), t, drag, late, own, dz, vz };
  }

  /** Is that going in, and can it be reached? */
  private consider(p: Footballer, dt: number): void {
    const { m } = this;
    const g = this.seen[0]!;
    const speed = Math.hypot(g.vx, g.vy, g.vz);
    if (Math.abs(speed - this.lastSpeed) > 3) {
      this.settledT = 0;
      const e = (1.12 - p.skill('reflexes')) * 0.55 * (1.3 - this.level.mind * 0.35);
      this.skew = { x: m.rng.gauss(2) * e, y: m.rng.gauss(2) * e * 0.7 };
    }
    this.lastSpeed = speed;
    this.settledT += dt;
    const line = m.ahead(this.team, 0) === 0 ? 0 : PITCH.length;
    const s = line === 0 ? -1 : 1;
    const vz = g.vz * s;
    const b = m.world;
    const near = Math.hypot(g.x - p.x, g.z - p.z);
    // A ball at an attacker's feet within reach: go down on it.
    if (m.carrier && m.carrier.team !== this.team && near < 1.9 && g.y < 0.5 && this.inOwnBox(p)) {
      if (this.call.kind === 'contain') return;
      if (Math.hypot(b.ballPos.x - m.carrier.x, b.ballPos.z - m.carrier.z) > 0.55 && m.rng.chance((0.25 + p.skill('oneOnOne')) * dt * 7)) this.launch(p, b.ballPos.x + b.ballVel.x * 0.2, 0.2, b.ballPos.z + b.ballVel.z * 0.2, 0.26, 'smother');
      return;
    }
    if (m.lastTouch?.team === this.team && !(m.play.struck || speed > 13)) return;
    // Crosses and lobs that can be claimed at arm's length.
    if (!m.carrier && vz < 8 && this.inOwnBox(p)) {
      for (let i = 4; i < 14; i++) {
        const q = m.path.points[i]!;
        if (q.y < 1.7 || q.y > 2.65 || Math.hypot(q.x - p.x, q.z - p.z) > 0.6 + q.t * 4.2) continue;
        if (Math.abs(q.z - line) > 11) break;
        const crowd = m.all.filter((o) => o !== p && !o.out && Math.hypot(o.x - q.x, o.z - q.z) < 1.6).length;
        this.launch(p, q.x, q.y, q.z, q.t, crowd > 1 || m.rng.chance(1 - p.skill('handling')) ? 'punch' : 'catch');
        return;
      }
    }
    const f = this.foresee(p, g);
    if (!f) return;
    const { t, late } = f;
    const tt = t * f.drag;
    const bend = 1 - 0.4 * clamp(this.settledT / 0.4, 0, 1);
    let x = f.x + this.skew.x * bend * clamp(t * 1.6, 0.25, 1);
    let y = f.y + this.skew.y * bend * clamp(t * 1.6, 0.25, 1);
    // Leave what is clearly going wide or over.
    const gx = g.x + (g.vx * (f.dz + f.own) * f.drag) / vz;
    if (Math.abs(gx) > GOAL.width / 2 + 0.55 || y > GOAL.height + 0.5) return;
    y = clamp(y, 0.12, 2.45);
    const left = tt - late;
    const side = Math.abs(x - p.x);
    // Move across while there is time; leave the ground at the last moment that still gets there.
    const quick = lerp(REACH.dive[0], REACH.dive[1], p.skill('diving'));
    const need = side < REACH.standing ? 0.12 + Math.max(0, y - 1.2) * 0.12 : 0.1 + (side - 0.45) / quick;
    if (left > need + 0.05 && left > 0.16) {
      if (!this.led.on || this.led.still) p.toward(x, p.z, 5.2, 0.1);
      return;
    }
    if (side > REACH.maxDive) x = p.x + Math.sign(x - p.x) * REACH.maxDive;
    // From close range there is no time to leave the ground: an arm or a leg goes out on its own.
    const snap = left < 0.24 && side >= REACH.standing && side < REACH.reflex;
    const style = snap ? (y < 0.5 ? 'foot' : 'reflex') : side < REACH.standing ? (y < 0.5 && left < 0.18 ? 'foot' : 'catch') : y < 0.7 ? 'low' : 'dive';
    this.launch(p, x, y, p.z, snap ? 0.09 + (side - 0.35) / lerp(5.5, 8, p.skill('reflexes')) : Math.max(0.1, side < REACH.standing ? Math.max(0.09, left) : (side - 0.45) / quick + 0.06), style);
  }

  /** The ball is in the area and was not passed back by a team-mate. */
  mayHandle(): boolean {
    const s = this.m.play.pass;
    return this.inOwnBox(this.m.ball) && !this.feetOnly && !(s && s.team === this.team && !this.m.play.struck) && !(this.m.carrier?.team === this.team);
  }

  private inOwnBox(p: { x: number; z: number }): boolean {
    return this.m.inBox(this.team, p.x, p.z);
  }

  private launch(p: Footballer, x: number, y: number, z: number, dur: number, style: NonNullable<Guard['dive']>['style']): void {
    this.dive = { sx: p.x, sz: p.z, tx: x, ty: y, tz: z, t: 0, dur, style };
    this.busy = true;
    const flat = style === 'dive' || style === 'low' || style === 'smother';
    const total = flat ? dur + 1.05 : dur + 0.4;
    p.start('dive', total, dur, p.yaw, { style, y });
    p.wish = 0;
  }

  /** Hips and hands along the committed path. */
  private fly(p: Footballer, dt: number): void {
    const d = this.dive!;
    d.t += dt;
    const k = clamp(d.t / d.dur, 0, 1);
    const e = 1 - (1 - k) * (1 - k);
    const dx = d.tx - d.sx;
    const dz = d.tz - d.sz;
    const flat = d.style === 'dive' || d.style === 'low' || d.style === 'smother';
    const far = Math.hypot(dx, dz) || 1;
    const span = Math.min(far, SPAN[d.style] ?? 0.35);
    const hx = d.sx + dx * e * Math.max(0, (far - span) / far);
    const hz = d.sz + dz * e * Math.max(0, (far - span) / far);
    const sink = flat ? clamp((d.t - d.dur) / 0.3, 0, 1) : 0;
    p.x = hx;
    p.z = hz;
    p.vx = p.vz = 0;
    this.hips.set(hx, lerp(flat ? lerp(0.95, Math.max(0.3, d.ty * 0.75), e) : 0.95, flat ? 0.2 : 0.95, sink), hz);
    this.hands.set(lerp(d.sx, d.tx, e), lerp(lerp(1.05, d.ty, e), 0.18, sink), lerp(d.sz, d.tz, e));
    const total = p.act?.kind === 'dive' ? p.act.dur : 0;
    if (d.t >= total) {
      this.dive = null;
      this.busy = p.holding;
      if (flat && !p.holding) p.start('rise', 0.45, 0, p.yaw);
      return;
    }
    if (!this.m.world.held && this.m.live) this.stop(p);
  }

  /** Does the ball meet a glove, an arm or the body in this tick? */
  private stop(p: Footballer): void {
    const { m } = this;
    const { world, rng } = m;
    const b = world.ballPos;
    const v = world.ballVel;
    const speed = v.length();
    if (p.cool > 0) return;
    const near = Math.hypot(b.x - p.x, b.z - p.z);
    if (near > 3.4 || b.y > 3) return;
    const mayHandle = this.mayHandle();
    let hands = Infinity;
    let body = Infinity;
    const from = world.ballPrev;
    if (this.dive) {
      hands = gap(from, b, this.hands, this.hands) - BALL.radius - REACH.hands;
      body = gap(from, b, this.hips, this.hands) - BALL.radius - REACH.body * 0.62;
      if (this.dive.style === 'foot' || this.dive.style === 'reflex' || this.dive.style === 'catch' || this.dive.style === 'punch') body = Math.min(body, gap(from, b, _a.set(p.x, 0.1, p.z), _b.set(p.x, 1.6, p.z)) - BALL.radius - REACH.body * 0.8);
    } else {
      // On the feet: arms cover what is near and not too quick.
      body = gap(from, b, _a.set(p.x, 0.15, p.z), _b.set(p.x, p.info.height - 0.2, p.z)) - BALL.radius - REACH.body * 0.8;
      if (mayHandle && speed < 12 && b.y < 2.1 && (m.carrier === null || m.carrier === p)) hands = near - 0.62;
    }
    if (hands > 0 && body > 0) return;
    if (!mayHandle) {
      // Outside the area, or a team-mate's back-pass: feet only, like anybody else.
      this.dive = null;
      this.busy = false;
      if (body <= 0 && speed > 9) this.parry(p, body < hands ? 'body' : 'hands');
      return;
    }
    if (m.play.offside.has(p)) return;
    const threat = m.play.struck && m.play.struck.by.team !== this.team;
    const shotLike = !!threat && speed > 7;
    const handling = p.skill('handling');
    const stretch = this.dive ? Math.hypot(this.dive.tx - this.dive.sx, this.dive.tz - this.dive.sz) : 0;
    const hold = this.dive?.style === 'punch' || this.dive?.style === 'foot' || this.dive?.style === 'reflex' ? 0 : clamp(1.18 * handling - Math.max(0, speed - 12) * 0.045 - stretch * 0.14 - (hands > 0 ? 0.25 : 0) + (speed < 9 ? 0.4 : 0), 0, 0.99);
    if (shotLike) {
      m.stats[this.team].saves++;
      p.tally.saves++;
      m.events.emit('save', { keeper: p, kind: this.dive?.style ?? 'catch', x: b.x, y: b.y, z: b.z, speed });
    }
    if (rng.chance(hold)) {
      if (m.play.shot) m.play.settleShot('saved');
      if (this.dive && this.dive.t < this.dive.dur) this.dive.dur = Math.max(this.dive.t, 0.05);
      this.collect(p);
      return;
    }
    this.parry(p, hands <= 0 ? 'hands' : 'body');
  }

  /** Pushed away: the ball keeps part of its own motion and gets a shove to the side, never teleports. */
  private parry(p: Footballer, with_: 'hands' | 'body'): void {
    const { m } = this;
    const { world, rng } = m;
    const v = world.ballVel;
    if (m.play.shot && m.play.shot.by.team !== this.team) m.play.settleShot('saved');
    const out = m.ahead(this.team, 0) === 0 ? 1 : -1;
    const side = Math.sign(world.ballPos.x - p.x || rng.next() - 0.5);
    const punch = this.dive?.style === 'punch';
    const speed = v.length();
    // A strong hand turns a fast shot away; a weak or late one only takes some pace off it.
    const firm = clamp(p.skill('handling') * 0.7 + p.skill('reflexes') * 0.4 + rng.gauss(2) * 0.18 - Math.max(0, speed - 24) * 0.02, 0.15, 1);
    const nv = _a.set(v.x * 0.3 + side * speed * 0.32, Math.abs(v.y) * 0.3 + rng.range(0.3, 2.4), v.z * (1 - 1.28 * firm));
    if (punch) nv.set(side * rng.range(2, 7), rng.range(4, 7), out * rng.range(8, 13));
    if (with_ === 'body') nv.y *= 0.6;
    p.cool = 0.35;
    m.carrier = null;
    m.play.pass = null;
    m.lastTouch = p;
    world.deflect(nv, _b.copy(world.ballSpin).multiplyScalar(0.3));
    m.play.kicked = true;
    m.events.emit('kick', { x: world.ballPos.x, y: world.ballPos.y, z: world.ballPos.z, speed, by: p, type: 'deflection' });
  }

  /** Ball in the hands: carry it, then get rid of it. */
  private carry(p: Footballer, dt: number): void {
    const { m } = this;
    this.holdTime += dt;
    this.busy = true;
    if (this.dive) {
      this.fly(p, dt);
      if (this.dive) m.holdBall(this.hands.x, Math.max(BALL.radius, this.hands.y), this.hands.z);
      if (this.dive) return;
      this.busy = true;
    }
    const f = 0.34;
    const act = p.act;
    if (!(act?.kind === 'kick' || act?.kind === 'throw')) m.holdBall(p.x + Math.sin(p.yaw) * f, 1.12, p.z + Math.cos(p.yaw) * f);
    else if (act.kind === 'kick') {
      const k = clamp(act.t / act.at, 0, 1);
      m.holdBall(p.x + Math.sin(p.yaw) * lerp(f, 0.62, k), lerp(1.12, 0.45, k * k), p.z + Math.cos(p.yaw) * lerp(f, 0.62, k));
    } else m.holdBall(p.x + Math.sin(p.yaw) * 0.2, lerp(1.12, 2.05, clamp(act.t / act.at, 0, 1)), p.z + Math.cos(p.yaw) * 0.2);
    // Never leaves the area with it in the hands.
    const h = m.ahead(this.team, p.z);
    if (h > PITCH.boxDepth - 0.8) p.z = m.zAt(this.team, PITCH.boxDepth - 0.8);
    p.x = clamp(p.x, -PITCH.boxHalf + 0.8, PITCH.boxHalf - 0.8);
    if (h < 0.7) p.z = m.zAt(this.team, 0.7);
    if (m.controlled(p) && this.holdTime < KEEPER.hold) return;
    p.face = { x: p.x, z: m.goalZ(this.team) };
    if (this.holdTime < 0.9 || p.order || act) {
      if (!act) p.toward(clamp(p.x, -9, 9), m.zAt(this.team, 12), 3, 0.4);
      return;
    }
    m.brains[this.team].distribute(p, this.holdTime);
  }
}

const _a = new Vector3();
const _b = new Vector3();
const _p = new Vector3();
const _q = new Vector3();
const _r = new Vector3();
/** Shortest distance between two segments, sampled along the ball's: it moves at most 30 cm in a tick. */
function gap(a0: Vector3, a1: Vector3, b0: Vector3, b1: Vector3): number {
  let best = Infinity;
  _q.subVectors(b1, b0);
  const l = _q.lengthSq();
  for (let i = 0; i <= 3; i++) {
    _p.lerpVectors(a0, a1, i / 3);
    const t = l > 1e-9 ? clamp(_r.subVectors(_p, b0).dot(_q) / l, 0, 1) : 0;
    best = Math.min(best, _r.copy(b0).addScaledVector(_q, t).distanceTo(_p));
  }
  return best;
}
