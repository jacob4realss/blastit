import { BALL } from '../core/config';
import { clamp, lerp } from '../utils/math';
import { CLOCK, FOUL, PITCH } from './config';
import { angleDiff, type Footballer, type Side } from './footballer';
import type { FootballInput } from './human';
import type { FootballMatch, FootballState, RestartKind } from './match';

const STATE: Record<Exclude<RestartKind, 'kickoff' | 'penalty'>, FootballState> = { throwIn: 'THROW_IN', corner: 'CORNER_KICK', goalKick: 'GOAL_KICK', direct: 'DIRECT_FREE_KICK', indirect: 'INDIRECT_FREE_KICK' };

/** Restarts: who takes it, where everybody stands, and when it counts as taken. */
export class Setup {
  readonly spots = new Map<Footballer, { x: number; z: number }>();
  private wait = 0;
  private drillT = 0;
  private lost = 0;

  constructor(private readonly m: FootballMatch) {}

  private put(p: Footballer, x: number, z: number, jump = true): void {
    x = clamp(x, -PITCH.halfWidth + 0.6, PITCH.halfWidth - 0.6);
    z = clamp(z, 0.4, PITCH.length - 0.4);
    this.spots.set(p, { x, z });
    if (jump) p.place(x, z, Math.atan2(this.m.ball.x - x, this.m.ball.z - z));
  }

  private clear(): void {
    const { m } = this;
    this.spots.clear();
    m.guards.forEach((g) => g.reset());
    m.humans.forEach((h) => h?.reset());
    m.play.offside.clear();
    m.play.pass = m.play.shot = m.play.struck = null;
    m.play.noGoalFrom = null;
    m.play.passer = null;
    m.carrier = null;
  }

  kickoff(team: Side): void {
    const { m } = this;
    this.clear();
    m.world.resetBall(m.ball.set(0, BALL.radius, PITCH.length / 2));
    for (const t of [0, 1] as Side[]) {
      for (const p of m.active(t)) {
        const s = p.slot;
        const ahead = p.keeper ? 4 : clamp(16 + s.depth * 31, 8, 47);
        let x = m.xAt(t, s.side * 27);
        let z = m.zAt(t, ahead);
        const d = Math.hypot(x, z - PITCH.length / 2);
        if (d < PITCH.circle + 0.6) {
          const k = (PITCH.circle + 0.8) / Math.max(d, 0.1);
          x *= k;
          z = PITCH.length / 2 + (z - PITCH.length / 2) * k;
          if (m.ahead(t, z) > 51) z = m.zAt(t, 51 - PITCH.circle * 0.8);
        }
        this.put(p, x, z);
      }
    }
    const front = m.active(team).filter((p) => !p.keeper).sort((a, b) => b.slot.depth - a.slot.depth || Math.abs(a.slot.side) - Math.abs(b.slot.side));
    const taker = front[0]!;
    const back = -m.dir[team];
    this.put(taker, 0.1, PITCH.length / 2 + back * 0.55);
    const yaw = back > 0 ? 0 : Math.PI;
    taker.yaw = yaw + Math.PI;
    this.begin('kickoff', team, 0, PITCH.length / 2, taker, yaw);
    m.events.emit('cut', undefined);
  }

  private begin(kind: RestartKind, team: Side, x: number, z: number, taker: Footballer, yaw: number): void {
    const { m } = this;
    m.restart = { kind, team, x, z, taker, yaw, t: 0, taken: false };
    m.possession = team;
    this.wait = (kind === 'kickoff' ? 1.1 : kind === 'throwIn' ? 0.8 : 1.5) + m.rng.next() * 0.5;
    this.line();
  }

  /** The ball has gone dead and the moment has come to put everybody in place. */
  place(): void {
    const { m } = this;
    if (m.options.drill !== 'none') return this.drill();
    const { kind, team, x, z } = m.restart!;
    if (kind === 'penalty') {
      this.clear();
      m.events.emit('cut', undefined);
      return m.startPenalty(team);
    }
    this.clear();
    if (kind === 'kickoff') return;
    this.arrange(kind, team, x, z);
    m.enter(STATE[kind]);
    if (kind !== 'throwIn') m.events.emit('cut', undefined);
  }

  private arrange(kind: 'throwIn' | 'corner' | 'goalKick' | 'direct' | 'indirect', team: Side, x: number, z: number): void {
    const { m } = this;
    const opp = (1 - team) as Side;
    m.world.resetBall(m.ball.set(x, BALL.radius, z));
    const ahead = m.ahead(team, z);
    const right = m.xAt(team, x);
    const gz = m.goalZ(team);
    const jump = kind !== 'throwIn';
    // The shape of each side around this place.
    const shape = (t: Side, line: number, depth: number, width: number, shift: number) => {
      for (const p of m.active(t)) {
        if (p.keeper) this.put(p, 0, m.zAt(t, t === team ? clamp(ahead * 0.14, 1, 12) : 1.2), jump);
        else this.put(p, m.xAt(t, p.slot.side * width + shift), m.zAt(t, line + p.slot.depth * depth), jump);
      }
    };
    const field = (t: Side) => m.active(t).filter((p) => !p.keeper);
    let taker: Footballer;
    let yaw = Math.atan2(-x, gz - z);
    if (kind === 'corner') {
      shape(team, 48, 40, 24, 0);
      shape(opp, 6, 14, 10, 0);
      const list = field(team).sort((a, b) => b.info.attributes.crossing - a.info.attributes.crossing);
      taker = list.find((p) => p.slot.role !== 'ST' && p.slot.role !== 'CB') ?? list[0]!;
      const rest = field(team).filter((p) => p !== taker).sort((a, b) => b.info.attributes.heading + b.info.attributes.jumping - a.info.attributes.heading - a.info.attributes.jumping);
      const side = Math.sign(x);
      const out = -m.dir[team];
      const runs: [number, number][] = [[side * 3.4, 6], [-side * 1, 7.5], [-side * 4.6, 7], [side * 1.4, 11], [-side * 7, 12.5], [side * 11, 19], [-side * 4, 22]];
      rest.forEach((p, i) => (i < runs.length ? this.put(p, runs[i]![0], gz + out * runs[i]![1]) : this.put(p, (i - 7.5) * 14, m.zAt(team, 52))));
      const def = field(opp).sort((a, b) => b.info.attributes.heading - a.info.attributes.heading);
      const zone: [number, number][] = [[side * 3.9, 1.2], [side * 2.6, 4.6], [-side * 0.8, 5.2], [-side * 3.6, 4.8], [side * 0.2, 9.4], [-side * 5.6, 9.8], [side * 9, 13], [side * 24, 8.5], [-side * 2, 18], [0, 38]];
      def.forEach((p, i) => zone[i] && this.put(p, zone[i]![0], gz + out * zone[i]![1]));
      this.put(m.keeperOf(opp), -side * 0.5, gz + out * 1.3);
      yaw = Math.atan2(-x, gz + out * 8 - z);
    } else if (kind === 'goalKick') {
      shape(team, 14, 42, 27, 0);
      shape(opp, 36, 32, 23, 0);
      for (const p of field(opp)) if (m.inBox(team, p.x, p.z)) this.put(p, p.x, m.zAt(team, PITCH.boxDepth + 4));
      taker = m.keeperOf(team);
      yaw = m.dir[team] < 0 ? Math.PI : 0;
    } else if (kind === 'throwIn') {
      shape(team, clamp(ahead - 24, 10, 54), 38, 24, right * 0.35);
      shape(opp, clamp(m.ahead(opp, z) - 20, 9, 50), 30, 20, m.xAt(opp, x) * 0.5);
      const near = field(team).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
      taker = near[0]!;
      const inward = -Math.sign(x);
      this.put(near[1]!, x + inward * 7, z + m.dir[team] * 5, false);
      this.put(near[2]!, x + inward * 10, z - m.dir[team] * 4, false);
      yaw = Math.atan2(inward, m.dir[team] * 0.6);
    } else {
      const dist = Math.hypot(x, gz - z);
      const close = dist < 40;
      shape(team, clamp(ahead - (close ? 30 : 22), 10, 56), close ? 46 : 38, 25, right * 0.2);
      shape(opp, clamp(m.ahead(opp, z) - 14, close ? 8 : 9, 50), close ? 16 : 28, 20, m.xAt(opp, x) * 0.35);
      const pool = field(team).sort((a, b) => (dist < 32 ? b.info.attributes.longShots + b.info.attributes.crossing - a.info.attributes.longShots - a.info.attributes.crossing : Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)));
      taker = pool[0]!;
      if (kind === 'direct' && dist < 34) {
        // The wall: on the line to the near post, nine metres off.
        const n = dist < 24 && Math.abs(x) < 15 ? 5 : dist < 29 ? 4 : 2;
        const post = Math.sign(x || 1) * 2.2;
        const l = Math.hypot(post - x, gz - z);
        const ux = (post - x) / l;
        const uz = (gz - z) / l;
        field(opp)
          .sort((a, b) => b.info.height - a.info.height)
          .slice(0, n)
          .forEach((p, i) => {
            const o = (i - (n - 1) / 2) * 0.62;
            this.put(p, x + ux * (FOUL.wall + 0.15) - uz * o, z + uz * (FOUL.wall + 0.15) + ux * o);
          });
        this.put(m.keeperOf(opp), -Math.sign(x || 1) * 1, gz - m.dir[team] * 0.8);
      }
      // Attackers wait level with the last defender.
      const line = m.play.offsideLine(team);
      for (const p of field(team)) if (m.ahead(team, p.z) > line - 0.5) this.put(p, p.x, m.zAt(team, line - 0.7));
    }
    // Opponents keep their distance.
    const away = kind === 'throwIn' ? 2.2 : PITCH.circle;
    for (const p of field(opp)) {
      const s = this.spots.get(p)!;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < away) {
        const nx = d > 0.1 ? (s.x - x) / d : 0;
        const nz = d > 0.1 ? (s.z - z) / d : -m.dir[team];
        this.put(p, x + nx * (away + 0.2), z + nz * (away + 0.2), jump);
      }
    }
    this.spots.delete(taker);
    this.begin(kind, team, x, z, taker, yaw);
  }

  /** The taker stands behind the ball for the direction chosen. */
  private line(): void {
    const { m } = this;
    const r = m.restart!;
    const t = r.taker!;
    const back = r.kind === 'throwIn' ? 0.05 : r.kind === 'kickoff' ? 0.55 : 2.4;
    const side = r.kind === 'throwIn' || r.kind === 'kickoff' ? 0 : t.info.foot === 'R' ? -0.55 : 0.55;
    // Outside the touchline at a throw, at the ball otherwise.
    t.x = r.x - Math.sin(r.yaw) * back - Math.cos(r.yaw) * side * -1;
    t.z = r.z - Math.cos(r.yaw) * back + Math.sin(r.yaw) * side * -1;
    t.vx = t.vz = 0;
    t.wish = 0;
    t.yaw = r.kind === 'throwIn' ? r.yaw : Math.atan2(r.x - t.x, r.z - t.z);
    if (r.kind === 'kickoff') t.yaw = r.yaw;
  }

  /** Before the kick: the ball does not move, and the taker may turn. */
  hold(): void {
    const { m } = this;
    const r = m.restart!;
    const t = r.taker!;
    if (r.kind === 'throwIn') {
      const up = t.act?.kind === 'throw' ? clamp(t.act.t / t.act.at, 0, 1) : 0;
      m.holdBall(t.x + Math.sin(r.yaw) * lerp(0.28, 0.12, up), lerp(1.25, t.info.height + 0.22, Math.min(1, up * 1.6)), t.z + Math.cos(r.yaw) * lerp(0.28, 0.12, up));
    } else m.holdBall(r.x, BALL.radius, r.z);
  }

  /** Turning the direction of the kick with the stick. */
  steer(i: FootballInput): void {
    const { m } = this;
    const r = m.restart;
    if (!r?.taker || r.taken || r.taker.order || r.taker.act || Math.hypot(i.mx, i.mz) < 0.3) return;
    let want = Math.atan2(i.mx, i.mz);
    if (r.kind === 'throwIn') {
      const inward = -Math.sign(r.x);
      if (i.mx * inward < 0.12) want = Math.atan2(inward * 0.15, i.mz);
    } else if (r.kind === 'direct') {
      // Fine aiming near the goal: the stick turns the line instead of pointing it.
      const s = i.mx * Math.cos(r.yaw) - i.mz * Math.sin(r.yaw);
      r.yaw += s * 0.55 / 120;
      return this.line();
    }
    r.yaw += clamp(angleDiff(want, r.yaw), -3.2 / 120, 3.2 / 120);
    this.line();
  }

  update(dt: number): void {
    const { m } = this;
    const r = m.restart!;
    const t = r.taker!;
    r.t += dt;
    if (r.taken) {
      m.restart = null;
      this.spots.clear();
      m.play.kicked = true;
      m.enter('PLAYING');
      return;
    }
    // A person may take their time, but not for ever.
    if ((!m.controlled(t) || (r.t > CLOCK.patience && m.options.drill === 'none')) && !t.order && !t.act && r.t > this.wait) t.order = m.brains[t.team].deadBall(t);
    if (t.order && !t.act) {
      if (r.kind === 'throwIn' || r.kind === 'kickoff') return;
      // The run-up.
      t.wx = r.x - t.x;
      t.wz = r.z - t.z;
      const d = Math.hypot(t.wx, t.wz) || 1;
      t.wx /= d;
      t.wz /= d;
      t.wish = t.order.type === 'pass' ? 2.6 : 4.4;
      // Some of the wall goes up with a shot at goal.
      if (t.order.aim && d < 1.3 && r.kind === 'direct')
        for (const p of m.active((1 - r.team) as Side)) if (!p.keeper && p.free && Math.abs(Math.hypot(p.x - r.x, p.z - r.z) - FOUL.wall) < 0.9 && !m.controlled(p)) p.start('header', 0.75, 9, p.yaw, { style: 'jump', done: true });
    } else if (t.act) t.wish = Math.min(t.wish, 2.2);
  }

  /** After a penalty that stays in play: everybody at the edge of the area. */
  around(team: Side): void {
    const { m } = this;
    this.clear();
    const gz = m.goalZ(team);
    const out = -m.dir[team];
    const spread = (t: Side, dx: number) =>
      m
        .active(t)
        .filter((p) => !p.keeper)
        .sort((a, b) => b.slot.depth - a.slot.depth)
        .forEach((p, i) => {
          if (i < 5) p.place((i - 2) * 6 + dx, gz + out * (15.5 + Math.abs(i - 2)), out > 0 ? Math.PI : 0);
          else p.place((i - 7) * 11, gz + out * (30 + (i - 5) * 4), out > 0 ? Math.PI : 0);
        });
    spread(team, -1.4);
    spread((1 - team) as Side, 1.4);
    const own = m.keeperOf(team);
    own.place(0, m.zAt(team, 10), out > 0 ? Math.PI : 0);
  }

  // --- Training --------------------------------------------------------------------------------------

  drill(): void {
    const { m } = this;
    const { drill } = m.options;
    const me: Side = m.options.players[0] ?? 0;
    const opp = (1 - me) as Side;
    this.clear();
    this.drillT = this.lost = 0;
    m.dir[me] = -1;
    m.dir[opp] = 1;
    const { rng } = m;
    const all = [...m.all];
    for (const p of all) {
      p.out = false;
      p.stamina = 1;
      p.act = p.order = null;
    }
    if (drill === 'corners') {
      this.arrange('corner', me, (rng.chance(0.5) ? 1 : -1) * (PITCH.halfWidth - 0.35), 0.35);
      m.enter('CORNER_KICK');
    } else if (drill === 'freeKicks') {
      this.arrange('direct', me, rng.range(-13, 13), rng.range(19, 28));
      m.enter('DIRECT_FREE_KICK');
    } else {
      const mates = drill === 'passing' ? 6 : drill === 'shooting' ? 1 : 1;
      const them = drill === 'passing' ? 3 : 0;
      const mine = m.teams[me].filter((p) => !p.keeper).sort((a, b) => b.slot.depth - a.slot.depth);
      const theirs = m.teams[opp].filter((p) => !p.keeper);
      mine.forEach((p, i) => (p.out = i >= mates));
      theirs.forEach((p, i) => (p.out = i >= them));
      m.keeperOf(me).out = true;
      m.keeperOf(opp).out = drill !== 'shooting';
      const x = drill === 'shooting' ? rng.range(-12, 12) : 0;
      const z = drill === 'shooting' ? rng.range(20, 30) : 45;
      m.world.resetBall(m.ball.set(x, BALL.radius, z - 0.8));
      mine.slice(0, mates).forEach((p, i) => p.place(i ? Math.sin(i * 1.26) * 15 : x, i ? 45 + Math.cos(i * 1.26) * 15 : z, Math.PI));
      theirs.slice(0, them).forEach((p, i) => p.place((i - 1) * 5, 36, 0));
      m.keeperOf(opp).place(0, 1.2, 0);
      m.world.launch(m.world.ballVel.set(0, 0, 0), m.world.ballSpin.set(0, 0, 0));
      m.possession = me;
      m.humans.forEach((h) => h?.team === me && h.take(mine[0]!));
      m.enter('PLAYING');
    }
    m.events.emit('cut', undefined);
  }

  /** Start the exercise again when it has run its course. */
  watch(dt: number): void {
    const { m } = this;
    const { drill } = m.options;
    if (drill === 'free') return;
    this.drillT += dt;
    const me: Side = m.options.players[0] ?? 0;
    this.lost = m.possession !== me || m.keeperOf((1 - me) as Side).holding ? this.lost + dt : 0;
    const limit = drill === 'passing' ? 4 : drill === 'shooting' ? 1.4 : 2.4;
    if (this.lost > limit || (drill !== 'passing' && this.drillT > 16)) this.drill();
  }
}
