import { clamp, lerp } from '../utils/math';
import { LEVELS, LOOSE, MOVE, PITCH, TACTICS } from './config';
import { type Footballer, type KickType, type Order, type Side } from './footballer';
import { FREEDOM } from './formations';
import type { FootballMatch } from './match';
import { LEANING, type Leaning, type Persona, personaOf } from './persona';

interface Option {
  kind: 'pass' | 'shot' | 'dribble' | 'clear' | 'hold';
  value: number;
  type: KickType;
  power: number;
  dx: number;
  dz: number;
  mate: Footballer | null;
  spot: { x: number; z: number } | null;
  aim: { x: number; y: number } | null;
}

/**
 * The computer's football, in three layers: the side decides its shape and who does what about six times
 * a second, each player decides about twelve times a second, and steering runs every movement step.
 * It sees players and the ball, never a person's buttons.
 */
export class TeamBrain {
  /** Metres from the own goal line of the back line, and depth and half-width of the block. */
  line = 30;
  depth = 34;
  width = 26;
  shift = 0;
  attacking = false;
  private planT = 0;
  /** Seconds since possession changed, for transitions. */
  private changed = 9;
  private had = false;
  private presser: Footballer | null = null;
  private cover: Footballer | null = null;
  private chaser: Footballer | null = null;
  private readonly mark = new Map<Footballer, Footballer>();
  /** Where each attacker without the ball is trying to be. */
  private readonly idea = new Map<Footballer, { x: number; z: number; until: number; early?: number }>();
  private readonly reach = new Map<Footballer, { t: number; x: number; z: number }>();
  private party: 'none' | 'joy' | 'gloom' = 'none';
  /** A person holds R1 in defence: a second player presses. */
  second = false;
  /** Preferred direction the carrier is running, kept for a moment so that it does not dither. */
  private heading = { x: 0, z: 1, until: 0 };
  private wait = 0;
  /** The presser is the last one back. */
  private alone = false;

  constructor(
    private readonly m: FootballMatch,
    readonly team: Side,
  ) {}

  private readonly personas = new Map<Footballer['info'], Persona>();
  private lean(p: Footballer): Leaning {
    let k = this.personas.get(p.info);
    if (!k) this.personas.set(p.info, (k = personaOf(p.info)));
    return LEANING[k];
  }

  private get plan() {
    return TACTICS[this.m.tactic[this.team]];
  }

  /** 0 from Professional up, 1 for a Beginner: how loosely a side marks, covers, presses and moves. Judgement only; nobody runs or kicks differently for it. */
  private get green(): number {
    return clamp((LEVELS.professional.mind - this.m.tuning(this.team).mind) / (LEVELS.professional.mind - LEVELS.beginner.mind), 0, 1);
  }

  /** Somebody of this side now has the ball. */
  won(p: Footballer): void {
    this.wait = this.m.tuning(this.team).delay * (0.8 + 0.8 * this.m.rng.next()) + (1 - p.skill('reactions')) * 0.2;
    this.heading.until = 0;
    p.run = 0;
  }

  /** Asked by a person to run, or to come to a place. */
  send(p: Footballer, to?: { x: number; z: number }): void {
    const { m } = this;
    const line = m.play.offsideLine(this.team);
    this.idea.set(p, { x: to?.x ?? p.x * 0.85, z: to?.z ?? clamp(m.zAt(this.team, Math.max(line, m.ahead(this.team, p.z)) + 14), 5, PITCH.length - 5), until: m.time + 2 });
  }

  /** A person playing off the ball asks for it, or for a shot. */
  give(c: Footballer, to: Footballer, type: 'pass' | 'through' | 'lob'): void {
    const d = Math.hypot(to.x - c.x, to.z - c.z) || 1;
    c.order = this.order(type, (to.x - c.x) / d, (to.z - c.z) / d, type === 'lob' ? clamp((d - 14) / 36, 0, 1) : clamp((d - 6) / 26, 0.05, 1), { target: to, life: 1.2 });
  }
  shoot(c: Footballer): void {
    const { m } = this;
    const gz = m.goalZ(this.team) - c.z;
    const d = Math.hypot(c.x, gz) || 1;
    if (d > 38) return;
    c.order = this.order('shot', -c.x / d, gz / d, clamp(0.4 + d / 60, 0.3, 0.86), { aim: { x: m.rng.pick([-0.85, 0.85]), y: m.rng.range(0.05, 0.6) }, life: 1.2 });
  }

  /** Somebody of this side has just passed: often they do not stand and admire it. */
  passed(p: Footballer, to: Footballer | null): void {
    const { m } = this;
    if (p.keeper || !to || m.controlled(p) || p.stamina < 0.3) return;
    const pa = m.ahead(this.team, p.z);
    const forward = m.ahead(this.team, to.z) > pa - 3;
    if (!forward || pa < 30 || Math.hypot(to.x - p.x, to.z - p.z) > 20 || !m.rng.chance((0.2 + 0.35 * m.tuning(this.team).mind) * this.lean(p).runs)) return;
    // Past the nearest opponent, looking for it back.
    const line = m.play.offsideLine(this.team);
    p.run = 1.6;
    this.idea.set(p, { x: clamp(p.x + (p.x - to.x) * 0.15, -31, 31), z: m.zAt(this.team, Math.min(pa + 13, line + 6, 98)), until: m.time + 1.5 });
  }

  celebrate(scorers: Side, end = false): void {
    this.party = scorers === this.team ? 'joy' : 'gloom';
    if (this.party === 'gloom') for (const p of this.m.active(this.team)) if (p.free && this.m.rng.chance(end ? 0.8 : 0.5)) p.start('dejected', 3.4, 0, p.yaw, { style: this.m.rng.chance(0.5) ? 'head' : 'hips' });
  }

  update(dt: number): void {
    const { m } = this;
    this.changed += dt;
    if (m.live) this.party = 'none';
    else if (m.setPiece) return this.settle();
    else if (m.state === 'BALL_OUT_OF_PLAY') return this.amble(2.2);
    else if (this.party !== 'none') return this.rejoice();
    else return this.amble(1.4);
    const has = m.possession === this.team;
    if (has !== this.had) {
      this.had = has;
      this.changed = 0;
      this.idea.clear();
      this.mark.clear();
    }
    this.attacking = has;
    this.planT -= dt;
    if (this.planT <= 0) {
      this.planT = 0.16;
      this.shape();
      this.intercepts();
      if (has) this.runs();
      else this.defend();
    }
    for (const p of m.teams[this.team]) {
      // A goalkeeper in a person's hands still finds the place alone when asked to.
      if (p.out || (m.controlled(p) && !(p.keeper && m.live && m.carrier !== p && !m.guards[this.team].led.on))) continue;
      if (p.keeper && m.guards[this.team].busy) continue;
      p.think -= dt;
      p.face = null;
      p.sprint = false;
      if (p.keeper && m.carrier !== p) {
        m.guards[this.team].position(p);
        continue;
      }
      if (m.carrier === p) this.carry(p, dt);
      else this.steer(p);
    }
  }

  // --- Team ----------------------------------------------------------------------------------------

  private shape(): void {
    const { m } = this;
    const t = this.plan;
    const mind = m.mood[this.team];
    const b = m.ahead(this.team, m.ball.z);
    const right = m.xAt(this.team, m.ball.x);
    if (this.attacking) {
      // The back line follows the ball up; the front line stretches the opponent.
      this.line = clamp(b - 24 + mind * 3 + t.line * 0.4, 14, 56 + mind * 2);
      this.depth = clamp(38 + (b - this.line - 22) * 0.35, 34, 46);
      this.width = 29 * t.width;
      this.shift = right * 0.16;
    } else {
      this.line = clamp(b * 0.74 - 3 + t.line + mind * 2, 10, 52);
      this.depth = clamp(30 - (30 - this.line) * 0.25, 22, 32);
      this.width = 23 * lerp(1, t.width, 0.5);
      this.shift = right * 0.42;
    }
    // Never ahead of the last defender on purpose.
  }

  /** The place a player's position in the formation puts them, in world metres. */
  home(p: Footballer): { x: number; z: number } {
    const { m } = this;
    const s = p.slot;
    let ahead = this.line + s.depth * this.depth;
    let right = s.side * this.width + this.shift;
    const overlap = this.plan.overlap + (m.mood[this.team]) * 0.12;
    if (this.attacking && (s.role === 'LB' || s.role === 'RB')) {
      const onSide = m.xAt(this.team, m.ball.x) * s.side > 4;
      ahead += onSide ? 16 * overlap : 4 * overlap;
      right = s.side * Math.max(this.width, 27);
    }
    if (this.attacking) {
      const last = m.play.offsideLine(this.team);
      // Forwards play on the shoulder of the last defender and keep that line busy.
      if (s.depth > 0.8 && last - m.ahead(this.team, m.ball.z) < 34) ahead = Math.max(ahead, last - 2.5);
      ahead = Math.min(ahead, last - 0.8);
    }
    return { x: clamp(m.xAt(this.team, right), -PITCH.halfWidth + 1.5, PITCH.halfWidth - 1.5), z: clamp(m.zAt(this.team, ahead), 2, PITCH.length - 2) };
  }

  /** How soon each player could be on the ball. */
  private intercepts(): void {
    const { m } = this;
    let best: Footballer | null = null;
    let bt = Infinity;
    for (const p of m.active(this.team)) {
      const a = this.arrive(p);
      this.reach.set(p, a);
      if (p.keeper || p.down || m.controlled(p)) continue;
      const mine = p === this.chaser ? a.t - 0.25 : a.t;
      if (mine < bt && !m.play.offside.has(p)) (bt = mine), (best = p);
    }
    this.chaser = best;
  }

  private arrive(p: Footballer): { t: number; x: number; z: number } {
    const pts = this.m.path.points;
    const last = pts[pts.length - 1]!;
    // Whoever the ball is meant for was already moving; everybody else has to see it first.
    const s0 = this.m.play.pass;
    const late = s0 && s0.team !== p.team ? 0.1 + Math.max(0, 0.3 + this.m.tuning(p.team).delay - (this.m.time - s0.t)) : 0.1;
    for (const s of pts) {
      if (s.y > 1.9 || Math.abs(s.x) > PITCH.halfWidth || s.z < 0 || s.z > PITCH.length) continue;
      const d = Math.hypot(s.x - p.x - p.vx * 0.25, s.z - p.z - p.vz * 0.25);
      if (d <= Math.max(0, s.t - late) * p.top * 0.88 + 0.65) return { t: s.t, x: s.x, z: s.z };
    }
    return { t: last.t + Math.hypot(last.x - p.x, last.z - p.z) / p.top, x: last.x, z: last.z };
  }

  /** One presses, one covers, the rest hold the shape and pick up opponents who come near them. */
  private defend(): void {
    const { m } = this;
    const b = m.ball;
    const own = m.zAt(this.team, 0);
    const human = m.human(this.team)?.player;
    const score = (p: Footballer, stay: Footballer | null) => {
      const goalSide = m.ahead(this.team, p.z) < m.ahead(this.team, b.z) + 0.5;
      return Math.hypot(p.x - b.x, p.z - b.z) + (goalSide ? 0 : 7) - (p === stay ? 2.5 : 0) + (p.down ? 9 : 0);
    };
    const list = m.active(this.team).filter((p) => !p.keeper && p !== human);
    const pick = (stay: Footballer | null, not: Footballer | null) => {
      let best: Footballer | null = null;
      let s = Infinity;
      for (const p of list) {
        if (p === not) continue;
        const v = score(p, stay);
        if (v < s) (s = v), (best = p);
      }
      return best;
    };
    this.presser = pick(this.presser, null);
    this.cover = pick(this.cover, this.presser);
    // Marking: the most dangerous free opponents first, each by the nearest player with a similar job.
    this.mark.clear();
    const free = new Set(list.filter((p) => p !== this.presser && p !== this.cover));
    const c = m.carrier;
    const danger = m.active((1 - this.team) as Side).filter((q) => !q.keeper && q !== c).sort((p, q) => Math.hypot(p.x, p.z - own) - Math.hypot(q.x, q.z - own));
    const deep = m.ahead(this.team, b.z) < 45;
    for (const q of danger.slice(0, Math.round((deep ? 6 : 3) * (1 - LOOSE.marked * this.green)))) {
      let best: Footballer | null = null;
      let s = deep ? 10 : 6;
      for (const p of free) {
        const h = this.home(p);
        const f = FREEDOM[p.slot.role];
        const away = Math.max(Math.abs(q.x - h.x) - f[0], Math.abs(q.z - h.z) - f[1]);
        if (away > (deep ? 7 : 3)) continue;
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d < s) (s = d), (best = p);
      }
      if (best) {
        this.mark.set(best, q);
        free.delete(best);
      }
    }
  }

  /** Off the ball in attack: give the carrier somebody short, somebody wide and somebody running in behind. */
  private runs(): void {
    const { m } = this;
    const c = m.carrier ?? m.play.pass?.to ?? null;
    if (!c || c.team !== this.team) return;
    const now = m.time;
    const line = m.play.offsideLine(this.team);
    const ball = m.ahead(this.team, m.ball.z);
    const goal = m.goalZ(this.team);
    const near = m.active(this.team).filter((p) => p !== c && !p.keeper).sort((p, q) => Math.hypot(p.x - c.x, p.z - c.z) - Math.hypot(q.x - c.x, q.z - c.z));
    let running = m.active(this.team).filter((p) => p.run > 0).length;
    const mind = m.mood[this.team];
    near.forEach((p, i) => {
      const old = this.idea.get(p);
      if (old && old.until > now) return;
      const h = this.home(p);
      const role = p.slot.role;
      const front = role === 'ST' || role === 'CF' || role === 'LW' || role === 'RW' || role === 'AM';
      const level = m.tuning(this.team).mind;
      // Into the area when the ball is wide and high: near post, far post, and the edge for the pull-back.
      if (ball > 74 && (front || (role === 'CM' && mind >= -1))) {
        const wide = Math.sign(m.ball.x || 1);
        const inbox = Math.abs(m.ball.x) > 11;
        const spots = inbox ? [[wide * 3.2, 6.5], [-wide * 4.4, 7.5], [0, 11], [wide * 5, 17], [-wide * 9, 14]] : [[-6, 9], [6, 9], [0, 13], [12, 14], [-12, 14]];
        let best = spots[i % spots.length]!;
        let s = Infinity;
        for (const q of spots) {
          const z = goal - m.dir[this.team] * q[1]!;
          let v = Math.hypot(p.x - q[0]!, p.z - z);
          for (const [o, w] of this.idea) if (o !== p && w.until > now && Math.hypot(w.x - q[0]!, w.z - z) < 3) v += 14;
          if (v < s) (s = v), (best = q);
        }
        const z = goal - m.dir[this.team] * best[1]!;
        const safe = m.zAt(this.team, Math.min(m.ahead(this.team, z), Math.max(line, ball) - 0.4));
        this.idea.set(p, { x: best[0]! + m.rng.gauss(1.5), z: safe, until: now + 0.7 + m.rng.next() * 0.5 });
        return;
      }
      // Outside a team-mate who has the ball near the line: the full-back goes past.
      if ((role === 'LB' || role === 'RB') && running < 4 && p.stamina > 0.3) {
        const out = Math.sign(m.xAt(this.team, p.slot.side));
        const ca = m.ahead(this.team, c.z);
        const pa = m.ahead(this.team, p.z);
        if (c.x * out > 12 && ca > 48 && ca < 92 && pa > ca - 20 && pa < ca + 3 && m.rng.chance(0.15 + 0.6 * (this.plan.overlap + mind * 0.12))) {
          p.run = 2.2;
          running++;
          this.idea.set(p, { x: out * 31, z: m.zAt(this.team, Math.min(ca + 13, 97)), until: now + 2 });
          return;
        }
      }
      // The carrier is being closed down: a forward comes off the defender to feet.
      const gap = Math.hypot(c.x - p.x, c.z - p.z);
      if (front && gap > 13 && gap < 30 && m.pressure(c) < 3.2 && m.rng.chance(0.3)) {
        this.idea.set(p, { x: lerp(p.x, c.x, 0.36), z: lerp(p.z, c.z, 0.36), until: now + 0.9 });
        return;
      }
      if (front && running < 4 && p.stamina > 0.25 && ball > 28 && m.ahead(this.team, p.z) > line - 14 && line < 92 && m.rng.chance(this.lean(p).runs * (0.25 + 0.5 * p.skill('attackingPositioning')) * (0.6 + this.plan.direct * 0.8) * (0.6 + level * 0.6) * (1 - LOOSE.runs * this.green))) {
        p.run = 1.7;
        running++;
        const inside = -Math.sign(p.x || 1) * m.rng.range(0, Math.min(9, Math.abs(p.x)));
        this.idea.set(p, { x: p.x + inside, z: clamp(m.zAt(this.team, line + 14), 6, PITCH.length - 6), until: now + 1.7, early: Math.max(0, m.rng.gauss(2)) * (1.25 - p.skill('attackingPositioning')) * 3.2 });
        return;
      }
      // Otherwise the best nearby place: space, an open passing lane, and forward rather than back.
      const f = FREEDOM[role];
      let bx = h.x;
      let bz = h.z;
      let s = -Infinity;
      const cells = m.space.pick(this.team, h.x, h.z, f[0] + 2, f[1] + 2, (x, z) => 0.35 + this.worth(x, z));
      for (let k = 0; k < 9; k++) {
        const pull = i < 3 ? 0.35 : 0.08;
        const cell = k > 5 ? cells[k - 6] : undefined;
        let x = lerp(h.x, c.x + (p.x - c.x) * (11 / Math.max(11, Math.hypot(p.x - c.x, p.z - c.z))), pull) + (k ? m.rng.range(-f[0], f[0]) : 0);
        let z = lerp(h.z, c.z + (p.z - c.z) * (11 / Math.max(11, Math.hypot(p.x - c.x, p.z - c.z))), pull) + (k ? m.rng.range(-f[1], f[1]) * 0.7 : 0);
        if (cell) (x = cell.x), (z = cell.z);
        x = clamp(x, -PITCH.halfWidth + 1.2, PITCH.halfWidth - 1.2);
        z = m.zAt(this.team, clamp(m.ahead(this.team, z), 8, Math.max(line, ball) - 0.5));
        const dx = x - c.x;
        const dz = z - c.z;
        const d = Math.hypot(dx, dz) || 1;
        let room = 12;
        for (const q of m.teams[1 - this.team]!) if (!q.out) room = Math.min(room, Math.hypot(q.x - x, q.z - z));
        let crowd = 0;
        for (const q of m.teams[this.team]) if (q !== p && !q.out && !q.keeper) crowd = Math.max(crowd, 1 - Math.hypot(q.x - x, q.z - z) / 9);
        for (const [o, w] of this.idea) if (o !== p) crowd = Math.max(crowd, 1 - Math.hypot(w.x - x, w.z - z) / 9);
        const lane = 1 - m.play.risk(c, dx / d, dz / d, d);
        const v = room * 0.09 * (0.5 + level * 0.5) + m.space.at(this.team, x, z) * 1.1 * (0.4 + level * 0.6) + lane * 1.1 - Math.max(0, crowd) * 2.4 - Math.max(0, d - 26) * 0.04 - Math.max(0, 7 - d) * 0.4 + m.ahead(this.team, z) * 0.014 * (1 + mind * 0.2) - Math.hypot(x - p.x, z - p.z) * 0.03;
        if (v > s) (s = v), (bx = x), (bz = z);
      }
      this.idea.set(p, { x: bx, z: bz, until: now + 0.6 + m.rng.next() * 0.7 });
    });
  }

  // --- Without the ball ------------------------------------------------------------------------------

  private steer(p: Footballer): void {
    const { m } = this;
    const b = m.ball;
    const s = m.play.pass;
    const c = m.carrier;
    if (p.down) return;
    // The pass is for me: go and meet it.
    const mine = this.reach.get(p);
    if (!c && !m.world.held && mine) {
      const meant = s?.team === this.team && s.to === p;
      const chase = p === this.chaser && !(s?.team === this.team && s.to && s.to !== p && (this.reach.get(s.to)?.t ?? 9) < mine.t + 0.35);
      if ((meant || chase) && (meant || !m.play.offside.has(p)) && !(m.guards[this.team].player.holding)) {
        const h = m.human(this.team);
        if (!(h && h.player !== p && chase && !meant && this.humanNearer(p))) {
          p.toward(mine.x, mine.z, p.top, 0.05);
          p.sprint = true;
          const d = Math.hypot(mine.x - p.x, mine.z - p.z);
          if (d < 0.5) {
            p.wish = Math.min(p.wish, 1.5);
            p.face = { x: b.x, z: b.z };
          }
          this.anticipate(p, mine.t);
          return;
        }
      }
    }
    if (this.attacking) return this.support(p);
    this.guard(p);
  }

  private humanNearer(p: Footballer): boolean {
    const h = this.m.human(this.team)!.player;
    const b = this.m.ball;
    return Math.hypot(h.x - b.x, h.z - b.z) < Math.hypot(p.x - b.x, p.z - b.z) + 3;
  }

  /** A ball about to arrive in the air near goal is met first time. */
  private anticipate(p: Footballer, t: number): void {
    const { m } = this;
    if (p.order || t > 0.75 || !p.free) return;
    const q = m.path.at(Math.max(0.1, Math.min(t, 0.4)));
    const ahead = m.ahead(this.team, q.z);
    const dist = Math.hypot(q.x, m.goalZ(this.team) - q.z);
    const gd = { dx: -q.x / dist, dz: (m.goalZ(this.team) - q.z) / dist };
    if (dist < 17 && q.y > 0.25 && Math.abs(q.x) < 14) {
      p.order = this.order('shot', gd.dx, gd.dz, 0.55, { aim: { x: m.rng.range(-0.9, 0.9), y: m.rng.range(0.05, 0.5) }, life: 0.8 });
      return;
    }
    if (dist < 13 && m.pressure(p) < 2.2) {
      p.order = this.order('shot', gd.dx, gd.dz, 0.5, { aim: { x: m.rng.pick([-0.85, 0.85]), y: 0.12 }, life: 0.8 });
      return;
    }
    if (ahead < 24 && (q.y > 1.3 || m.pressure(p) < 1.6)) {
      const out = Math.sign(q.x || 1);
      p.order = this.order('clear', m.xAt(this.team, 0) + out * 0.55, m.dir[this.team] * 0.83, 0.8, { life: 0.7 });
      return;
    }
    // Up for a header anywhere: nod it to somebody.
    if (q.y > 1.45) {
      const to = m.nearest(this.team, p.x + (m.rng.next() - 0.5) * 8, p.z + m.dir[this.team] * 7);
      if (to && to !== p) {
        const d = Math.hypot(to.x - p.x, to.z - p.z) || 1;
        p.order = this.order('pass', (to.x - p.x) / d, (to.z - p.z) / d, 0.3, { target: to, life: 0.7 });
      }
    }
  }

  private support(p: Footballer): void {
    const { m } = this;
    const q = this.idea.get(p) ?? this.home(p);
    const line = m.play.offsideLine(this.team);
    let z = q.z;
    // Runs are held level with the last defender until the ball is played.
    const played = m.play.pass?.team === this.team && !m.carrier;
    // Not everybody times it perfectly.
    const wait = line - 0.35 + (p.run > 0 ? (this.idea.get(p)?.early ?? 0) : 0);
    if (m.ahead(this.team, z) > wait && !(played && !m.play.offside.has(p))) z = m.zAt(this.team, wait);
    if (m.play.offside.has(p)) z = m.zAt(this.team, Math.min(m.ahead(this.team, z), line - 2));
    const d = Math.hypot(q.x - p.x, z - p.z);
    const hurry = p.run > 0 || m.ahead(this.team, m.ball.z) > 70;
    const speed = p.run > 0 ? p.top : hurry ? (d > 5 ? 7.4 : 5) : d > 14 ? 6.8 : d > 6 ? 5.2 : d > 2 ? 3.4 : 1.7;
    p.toward(q.x, z, p.stamina < 0.2 ? Math.min(speed, 5) : speed, 0.6);
    if (p.speed < 2.6) p.face = { x: m.ball.x, z: m.ball.z };
  }

  private guard(p: Footballer): void {
    const { m } = this;
    const b = m.ball;
    const own = m.zAt(this.team, 0);
    const c = m.carrier;
    const tune = m.tuning(this.team);
    const ballAhead = m.ahead(this.team, b.z);
    const intensity = clamp(this.plan.press * 0.6 + tune.press * 0.5 + (m.mood[this.team]) * 0.08, 0.1, 1);
    // Win it back at once after losing it, then drop into the shape.
    const counter = this.changed < 3.2 * intensity;
    const zone = lerp(34, 84, intensity);
    if (p === this.presser && (ballAhead < zone || counter) && c) return this.press(p, c, intensity);
    if ((p === this.cover && ballAhead < zone - 8) || (this.second && p === this.presser)) {
      if (this.second && c) return this.press(p, c, 1);
      // Behind the first defender, on the way to goal.
      const gx = -b.x;
      const gz = own - b.z;
      const d = Math.hypot(gx, gz) || 1;
      const off = Math.min(7, d * 0.4);
      let x = b.x + (gx / d) * off;
      let z = b.z + (gz / d) * off;
      // And in the way of the easiest ball forward.
      let threat: Footballer | null = null;
      let best = 0.25;
      for (const q of m.active((1 - this.team) as Side)) {
        if (q === c || q.keeper) continue;
        const l = Math.hypot(q.x - b.x, q.z - b.z);
        if (l < 6 || l > 24 || m.ahead(this.team, q.z) > ballAhead) continue;
        const v = this.worthFor(q) * (1 - l / 40);
        if (v > best) (best = v), (threat = q);
      }
      if (threat && this.green < 0.5) {
        const l = Math.hypot(threat.x - b.x, threat.z - b.z) || 1;
        const f = Math.min(off, l * 0.5);
        x = lerp(x, b.x + ((threat.x - b.x) / l) * f, 0.45);
        z = lerp(z, b.z + ((threat.z - b.z) / l) * f, 0.45);
      }
      p.toward(x, z, 6.4, 0.5);
      if (p.speed < 3.5) p.face = { x: b.x, z: b.z };
      return;
    }
    const h = this.home(p);
    const q = this.mark.get(p);
    let { x, z } = h;
    if (q) {
      // Goal side and slightly toward the ball.
      const gx = -q.x;
      const gz = own - q.z;
      const d = Math.hypot(gx, gz) || 1;
      const tight = (ballAhead < 24 ? 1.7 : ballAhead < 35 ? 2.6 : 4) + LOOSE.marking * this.green;
      const mx = q.x + (gx / d) * tight + (b.x - q.x) * 0.06;
      const mz = q.z + (gz / d) * tight;
      const w = ballAhead < 26 ? 0.88 : 0.55;
      x = lerp(h.x, mx, w);
      z = lerp(h.z, mz, w);
      // Do not follow a runner past the line that plays them onside, except near the goal.
      if (ballAhead > 34 && m.ahead(this.team, z) < this.line - 2.5) z = m.zAt(this.team, this.line - 2.5);
    }
    const d = Math.hypot(x - p.x, z - p.z);
    const behind = m.ahead(this.team, p.z) > m.ahead(this.team, z) + 6;
    p.toward(x, z, behind || (q && q.speed > 6 && d > 1.5) ? p.top * 0.96 : d > 9 ? 5.6 : d > 3 ? 4 : 2.2, 0.45);
    if (p.speed < 3) p.face = { x: b.x, z: b.z };
  }

  /** Close down, slow up a couple of metres off, stay between ball and goal, and pick the moment. */
  private press(p: Footballer, c: Footballer, intensity: number): void {
    const { m } = this;
    const b = m.ball;
    const v = m.world.ballVel;
    const own = m.zAt(this.team, 0);
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    const gx = -b.x * 0.85;
    const gz = own - b.z;
    const g = Math.hypot(gx, gz) || 1;
    const tune = m.tuning(this.team);
    const goalSide = m.ahead(this.team, p.z) < m.ahead(this.team, b.z) + 0.3;
    if (d > 4.5 || !goalSide) {
      const t = clamp(d / 8, 0, 1);
      p.toward(b.x + v.x * t * 0.7 + (gx / g) * 1.2, b.z + v.z * t * 0.7 + (gz / g) * 1.2, p.top * (1 - LOOSE.urgency * this.green), 0.1);
      p.sprint = this.green < 0.5;
    } else {
      // Nobody behind: give ground and wait for help instead of diving in.
      const last = !m.active(this.team).some((q) => q !== p && !q.keeper && Math.hypot(q.x - p.x, q.z - p.z) < 14 && m.ahead(this.team, q.z) < m.ahead(this.team, p.z) + 1);
      this.alone = last;
      const gap = lerp(2.6, 1.5, intensity) + LOOSE.gap * this.green + (last ? 0.5 : 0) + 0.12 * Math.max(0, c.speed - 5) - 0.9 * clamp((Math.hypot(b.x - c.x, b.z - c.z) - 0.8) * 2, 0, 1);
      p.toward(b.x + v.x * 0.25 + (gx / g) * gap, b.z + v.z * 0.25 + (gz / g) * gap, clamp(c.speed + 1.2, 3.2, MOVE.fastJockey), 0.05);
      p.face = { x: b.x, z: b.z };
      p.jockey = true;
    }
    if (p.think > 0 || !p.free) return;
    p.think = 0.12;
    const cd = Math.hypot(b.x - c.x, b.z - c.z);
    const fd = Math.hypot(b.x + v.x * 0.16 - p.x - p.vx * 0.16, b.z + v.z * 0.16 - p.z - p.vz * 0.16);
    // The moment is right when the ball has run away from the carrier's foot and is nearer to ours.
    const theirs = Math.hypot(b.x + v.x * 0.16 - c.x - c.vx * 0.16, b.z + v.z * 0.16 - c.z - c.vz * 0.16);
    const open = clamp((theirs - fd) * 0.9 + 0.15, 0, 1) * clamp((cd - 0.35) * 2, 0, 1);
    const sense = lerp(0.35, 1, tune.mind) * p.skill('tackling');
    const bite = this.lean(p).bite * (p.cards ? 0.7 : 1) * (this.alone ? 0.55 : 1);
    if (fd < 1.15 && m.rng.chance((0.02 + open * 0.42 * sense + intensity * 0.04) * bite)) m.play.tackle(p, false);
    else if (fd > 1.1 && fd < 2.3 && p.speed > 4.6 && cd > 0.95 && !m.inBox(this.team, b.x, b.z) && m.rng.chance((0.03 + 0.09 * open) * bite)) m.play.tackle(p, true);
  }

  // --- With the ball ---------------------------------------------------------------------------------

  private order(type: KickType, dx: number, dz: number, power: number, more: Partial<Order> = {}): Order {
    return { type, dx, dz, power, target: null, spot: null, aim: null, human: false, life: 0.6, ...more };
  }

  /** 0..1 worth of having the ball here. */
  private worth(x: number, z: number): number {
    const { m } = this;
    const a = m.ahead(this.team, z) / PITCH.length;
    const d = Math.hypot(x, m.goalZ(this.team) - z);
    return 0.05 + 0.2 * a + 0.14 * a * a + 0.6 * Math.exp(-d / 11) * (1 - 0.35 * clamp(Math.abs(x) / 20, 0, 1));
  }

  /** The same, for one of theirs. */
  private worthFor(q: Footballer): number {
    const { m } = this;
    const other = (1 - this.team) as Side;
    const a = m.ahead(other, q.z) / PITCH.length;
    const d = Math.hypot(q.x, m.goalZ(other) - q.z);
    return 0.05 + 0.34 * a * a + 0.6 * Math.exp(-d / 14);
  }

  /** Rough chance of scoring from here with what is in the way now. */
  private chance(p: Footballer): number {
    const { m } = this;
    const gz = m.goalZ(this.team);
    const dz = Math.abs(gz - p.z);
    const d = Math.hypot(p.x, dz);
    if (d > 36) return 0;
    const angle = Math.abs(Math.atan2(3.66 - p.x, dz) - Math.atan2(-3.66 - p.x, dz));
    let block = m.play.blocked(p, -p.x / d, (gz - p.z) / d) ? 0.6 : 1;
    for (const q of m.teams[1 - this.team]!) {
      if (q.out || q.keeper) continue;
      const t = clamp(((q.x - p.x) * -p.x + (q.z - p.z) * (gz - p.z)) / (d * d), 0, 1);
      const off = Math.hypot(p.x * (1 - t) - q.x, p.z + (gz - p.z) * t - q.z);
      if (t > 0.03 && off < 0.9) block *= 0.55;
    }
    const s = d > 20 ? p.skill('longShots') : p.skill('finishing');
    return clamp(angle * 0.62 * Math.exp(-Math.max(0, d - 9) / 13) * (0.55 + 0.6 * s) * block, 0, 0.8);
  }

  private carry(p: Footballer, _dt: number): void {
    const { m } = this;
    this.wait -= MOVE.every / 120;
    const gz = m.goalZ(this.team);
    if (p.order || p.act?.kind === 'kick') {
      this.go(p, 0.85);
      return;
    }
    if (this.wait > 0 || p.think > 0) {
      this.go(p, 1);
      return;
    }
    p.think = 0.09 + m.rng.next() * 0.04 + LOOSE.dwell * this.green;
    const tune = m.tuning(this.team);
    const press = m.pressure(p);
    const here = this.worth(p.x, p.z);
    const noise = () => m.rng.gauss(2) * ((1.05 - tune.mind) * 0.05 + LOOSE.choice * this.green);
    const heat = clamp((3.2 - press) / 3.2, 0, 1);
    const lean = this.lean(p);
    let best: Option = { kind: 'dribble', value: -1, type: 'pass', power: 0, dx: 0, dz: 1, mate: null, spot: null, aim: null };
    const offer = (o: Partial<Option> & { kind: Option['kind']; value: number }) => {
      const v = o.value + noise();
      if (v > best.value) best = { type: 'pass', power: 0.4, dx: 0, dz: 1, mate: null, spot: null, aim: null, ...o, value: v };
    };
    // Shoot?
    const xg = this.chance(p);
    const dist = Math.hypot(p.x, gz - p.z);
    if (xg > 0.02) {
      const keeper = m.keeperOf((1 - this.team) as Side);
      // Aim away from where the keeper stands: visible to everyone.
      const kx = m.xAt(this.team, keeper.x);
      const side = kx > 0.25 ? -1 : kx < -0.25 ? 1 : m.rng.chance(0.5) ? 1 : -1;
      const out = Math.abs(m.ahead(this.team, keeper.z) - PITCH.length);
      const chip = out > 7 && dist > 11 && dist < 24;
      const type: KickType = chip ? 'chip' : dist < 21 && dist > 12 && heat < 0.5 && m.rng.chance(0.4) ? 'finesse' : dist > 24 ? 'powerShot' : 'shot';
      offer({ kind: 'shot', value: (xg * 3.1 + 0.15) * lean.shoot + heat * 0.03, type, power: clamp(0.4 + dist / 60 + m.rng.range(-0.08, 0.12), 0.3, 0.86), dx: -p.x / dist, dz: (gz - p.z) / dist, aim: { x: side * m.rng.range(0.62, 0.98), y: m.rng.chance(0.62) ? m.rng.range(0.02, 0.3) : m.rng.range(0.5, 0.85) } });
    }
    // Pass?
    const line = m.play.offsideLine(this.team);
    const ownAhead = m.ahead(this.team, p.z);
    const direct = this.plan.direct;
    for (const q of m.teams[this.team]) {
      if (q === p || q.out || (q.keeper && (ownAhead > 45 || heat < 0.4))) continue;
      const qa = m.ahead(this.team, q.z);
      if (qa > line + 0.7 && qa > ownAhead) continue;
      const lx = q.x + q.vx * 0.7;
      const lz = q.z + q.vz * 0.7;
      const dx = lx - p.x;
      const dz = lz - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 4 || d > 48) continue;
      const ux = dx / d;
      const uz = dz / d;
      const gain = this.worth(lx, lz) - here;
      const room = clamp(m.pressure(q) / 6, 0, 1);
      const risk = m.play.risk(p, ux, uz, d);
      const cost = 0.06 + here * 0.45 + (ownAhead < 30 ? 0.05 : 0);
      const free = m.space.at(this.team, lx, lz);
      const ground = clamp(1 - risk - d * 0.006, 0, 1) * (0.72 + 0.28 * p.skill('shortPassing')) * (0.72 + 0.28 * free);
      // Pulled back from the line to somebody arriving, or right across to the side nobody is watching.
      const back = ownAhead > 92 && qa < ownAhead - 5 && qa > 82 && Math.abs(lx) < 13 ? 0.09 * free : 0;
      const swing = d > 26 && Math.abs(lx - p.x) > 22 ? 0.07 * free * (0.4 + room) : 0;
      if (d < 34) offer({ kind: 'pass', value: ground * (gain * 2 * lean.pass + 0.03 + room * 0.045 + back) - (1 - ground) * cost + heat * 0.05 + (qa < ownAhead - 6 ? -0.02 - direct * 0.03 : 0), type: d > 21 ? 'driven' : 'pass', power: clamp((d - 6) / 26, 0.05, 1), dx: ux, dz: uz, mate: q });
      if (d > 17) {
        const air = (m.play.blocked(p, ux, uz) ? 0.25 : 1) * clamp(0.62 * (0.25 + 0.45 * room + 0.4 * free * free) - Math.max(0, d - 34) * 0.012, 0, 1) * (0.55 + 0.5 * p.skill('longPassing'));
        offer({ kind: 'pass', value: air * (gain * 1.5 + 0.03 + direct * 0.05 + swing) - (1 - air) * cost * 0.9 + heat * 0.02 - 0.02, type: 'lob', power: clamp((d - 14) / 36, 0, 1), dx: ux, dz: uz, mate: q });
      }
      // In behind for a runner.
      if ((q.run > 0 || q.slot.depth > 0.8) && qa > line - 7 && qa > ownAhead + 3 && line < 90) {
        const tz = m.zAt(this.team, Math.min(Math.max(qa, line) + 8, 95));
        const td = Math.hypot(q.x - p.x, tz - p.z);
        const tr = m.play.risk(p, (q.x - p.x) / td, (tz - p.z) / td, td * 0.72, 17);
        const ok = clamp(1 - tr * 0.75 - td * 0.006, 0, 1) * (0.55 + 0.5 * p.skill('vision')) * (q.run > 0 ? 1 : 0.6);
        const g2 = this.worth(q.x * 0.8, tz) - here;
        offer({ kind: 'pass', value: ok * (g2 * 2.5 + 0.17) * lean.pass - (1 - ok) * cost * 0.6 + direct * 0.02, type: 'through', power: 0.55, dx: (q.x - p.x) / td, dz: (tz - p.z) / td, mate: q });
        const okAir = (m.play.blocked(p, (q.x - p.x) / td, (tz - p.z) / td) ? 0.1 : 0.34) * (0.5 + 0.5 * p.skill('longPassing')) * (q.run > 0 ? 1 : 0.6);
        if (td > 18) offer({ kind: 'pass', value: okAir * (g2 * 2.1 + 0.08) - (1 - okAir) * cost * 0.6 + direct * 0.02, type: 'loftedThrough', power: 0.5, dx: (q.x - p.x) / td, dz: (tz - p.z) / td, mate: q });
      }
    }
    // Cross?
    if (ownAhead > 78 && Math.abs(p.x) > 12) {
      const inside = m.active(this.team).filter((q) => q !== p && m.inBox((1 - this.team) as Side, q.x, q.z));
      if (inside.length) {
        const q = inside.sort((a, b) => m.pressure(b) - m.pressure(a))[0]!;
        const low = m.play.risk(p, (q.x - p.x) / Math.hypot(q.x - p.x, q.z - p.z), (q.z - p.z) / Math.hypot(q.x - p.x, q.z - p.z), Math.hypot(q.x - p.x, q.z - p.z)) < 0.35;
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        offer({ kind: 'pass', value: 0.08 + 0.06 * inside.length * p.skill('crossing') + heat * 0.03 + (ownAhead > 95 ? 0.05 : 0), type: low ? 'lowCross' : m.rng.chance(0.3) ? 'drivenCross' : 'cross', power: 0.5, dx: (q.x - p.x) / d, dz: (q.z - p.z) / d, mate: q });
      }
    }
    // Carry it?
    const way = this.route(p);
    const adv = this.worth(clamp(p.x + way.x * 7, -33, 33), clamp(p.z + way.z * 7, 1, 104)) - here;
    offer({ kind: 'dribble', value: 0.055 + lean.carry + adv * 2.1 * (0.4 + way.room) + (way.room - 0.35) * 0.1 * p.skill('dribbling') - heat * 0.07 * (1.35 - p.skill('dribbling')) - (ownAhead < 26 ? heat * 0.09 : 0) });
    if (ownAhead < 20 && heat > 0.55) offer({ kind: 'clear', value: 0.02 + heat * 0.05, type: 'clear', dx: Math.sign(p.x || 1) * 0.55, dz: m.dir[this.team] * 0.83, power: 0.8 });

    if (best.kind === 'dribble' || best.kind === 'hold') {
      p.close = press < 3.5;
      if (press < 2.1 && press > 1 && p.free && m.rng.chance(0.05 * lean.tricks * p.skill('dribbling') * (0.4 + tune.mind))) this.trick(p);
      this.go(p, 1);
      return;
    }
    p.order = this.order(best.type, best.dx, best.dz, best.power, { target: best.mate, aim: best.aim });
    this.go(p, 0.7);
  }

  private trick(p: Footballer): void {
    const { m } = this;
    const q = m.nearest((1 - this.team) as Side, p.x, p.z);
    if (!q) return;
    const left = (q.x - p.x) * Math.cos(p.yaw) - (q.z - p.z) * Math.sin(p.yaw);
    m.play.skill(p, m.rng.pick(['bodyFeint', 'stepOver', 'ballRoll', 'knockOn', 'roulette', 'lateralTouch'] as const), left > 0 ? -1 : 1);
  }

  /** The best direction to run with the ball: forward, into room, inside the lines. */
  private route(p: Footballer): { x: number; z: number; room: number } {
    const { m } = this;
    const gz = m.goalZ(this.team);
    const dg = Math.hypot(p.x, gz - p.z) || 1;
    let best = { x: 0, z: m.dir[this.team] as number, room: 0 };
    let s = -Infinity;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const x = Math.sin(a);
      const z = Math.cos(a);
      let room = 9;
      for (const q of m.teams[1 - this.team]!) {
        if (q.out) continue;
        const dx = q.x + q.vx * 0.3 - p.x;
        const dz = q.z + q.vz * 0.3 - p.z;
        const d = Math.hypot(dx, dz);
        const along = dx * x + dz * z;
        if (along < -0.5) continue;
        room = Math.min(room, along > 0 ? Math.hypot(Math.abs(dx * z - dz * x) * 1.6, along) : d + 2);
      }
      const ex = p.x + x * 5;
      const ez = p.z + z * 5;
      const edge = Math.max(0, Math.abs(ex) - 32) * 0.4 + Math.max(0, 1 - ez) * 0.4 + Math.max(0, ez - 104) * 0.4;
      const fwd = (x * -p.x + z * (gz - p.z)) / dg;
      const up = z * m.dir[this.team];
      const keep = x * this.heading.x + z * this.heading.z;
      const v = room * 0.15 + (dg < 40 ? fwd : up * 0.75 + fwd * 0.25) * 0.85 + keep * 0.22 - edge;
      if (v > s) (s = v), (best = { x, z, room: clamp(room / 9, 0, 1) });
    }
    return best;
  }

  /** First thought on receiving: away from trouble, toward room. */
  turn(p: Footballer): { x: number; z: number; speed: number } {
    this.heading = { x: 0, z: this.m.dir[this.team], until: 0 };
    const r = this.route(p);
    this.heading = { x: r.x, z: r.z, until: this.m.time + 0.3 };
    return { x: r.x, z: r.z, speed: 4.5 };
  }

  private go(p: Footballer, k: number): void {
    const { m } = this;
    if (m.time > this.heading.until) {
      const r = this.route(p);
      this.heading = { x: r.x, z: r.z, until: m.time + 0.22 };
      p.sprint = r.room > 0.55 && p.stamina > 0.3 && m.ahead(this.team, p.z) > 24;
    }
    p.wx = this.heading.x;
    p.wz = this.heading.z;
    const press = m.pressure(p);
    p.wish = (p.sprint ? p.top : press < 3 ? 5.8 : 7) * k;
  }

  /** The keeper has it in the hands: short to somebody free, or long. */
  distribute(p: Footballer, held: number): void {
    const { m } = this;
    const { direct } = this.plan;
    let best: Footballer | null = null;
    let s = 0.35 + direct * 0.25 - held * 0.02;
    for (const q of m.active(this.team)) {
      if (q === p) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 7 || d > 34) continue;
      const v = clamp(m.pressure(q) / 9, 0, 1) * (1 - m.play.risk(p, dx / d, dz / d, d)) - (d - 12) * 0.008;
      if (v > s) (s = v), (best = q);
    }
    if (best) {
      const d = Math.hypot(best.x - p.x, best.z - p.z);
      p.order = this.order(d < 24 ? 'throw' : 'driven', (best.x - p.x) / d, (best.z - p.z) / d, clamp((d - 6) / 26, 0, 1), { target: best, life: 2 });
      return;
    }
    if (held < 2.2) return;
    const far = m.active(this.team).filter((q) => q.slot.depth > 0.6).sort((a, b) => m.pressure(b) - m.pressure(a))[0];
    if (!far) return;
    const d = Math.hypot(far.x - p.x, far.z - p.z) || 1;
    p.order = this.order('lob', (far.x - p.x) / d, (far.z - p.z) / d, 0.95, { target: far, life: 2 });
  }

  /** Good pass from a dead ball, for restarts taken by the computer. */
  deadBall(p: Footballer): Order {
    const { m } = this;
    const r = m.restart!;
    const gz = m.goalZ(this.team);
    const dist = Math.hypot(r.x, gz - r.z);
    const to = (q: Footballer, type: KickType, power?: number): Order => {
      const d = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      return this.order(type, (q.x - p.x) / d, (q.z - p.z) / d, power ?? clamp((d - 6) / 26, 0.05, 1), { target: q, life: 4 });
    };
    const mates = m.active(this.team).filter((q) => q !== p && !q.keeper);
    const open = (min: number, max: number) =>
      mates
        .map((q) => ({ q, d: Math.hypot(q.x - p.x, q.z - p.z) }))
        .filter((e) => e.d > min && e.d < max)
        .sort((a, b) => m.pressure(b.q) - b.d * 0.12 - (m.pressure(a.q) - a.d * 0.12))[0]?.q;
    if (r.kind === 'direct' && dist < 29 && Math.abs(r.x) < 17) {
      const side = m.rng.chance(0.62) ? Math.sign(m.xAt(this.team, r.x) || 1) * -1 : Math.sign(m.xAt(this.team, r.x) || 1);
      return this.order('finesse', -r.x / dist, (gz - r.z) / dist, 0.75, { aim: { x: side * 0.85, y: 0.78 }, curl: -side, life: 4 });
    }
    if (r.kind === 'corner' || ((r.kind === 'direct' || r.kind === 'indirect') && dist < 42)) {
      const box = mates.filter((q) => m.inBox((1 - this.team) as Side, q.x, q.z));
      if (box.length && (r.kind !== 'corner' || m.rng.chance(0.85))) {
        const q = m.rng.pick(box);
        const o = to(q, m.rng.chance(0.25) ? 'drivenCross' : 'cross', 0.6);
        o.spot = { x: clamp(q.x * 0.7 + m.rng.gauss(2), -8, 8), z: gz - m.dir[this.team] * m.rng.range(5.5, 10.5) };
        o.curl = Math.sign(m.xAt(this.team, r.x)) * 0.8;
        return o;
      }
    }
    if (r.kind === 'throwIn') return to(open(4, 22) ?? mates[0]!, 'throw');
    if (r.kind === 'kickoff') return to(open(5, 26) ?? mates[0]!, 'pass', 0.25);
    const short = open(6, 32);
    if (short && (m.pressure(short) > 5.5 || r.kind !== 'goalKick')) return to(short, 'pass');
    const far = mates.filter((q) => q.slot.depth > 0.55).sort((a, b) => m.pressure(b) - m.pressure(a))[0] ?? mates[0]!;
    return to(far, 'lob', 0.95);
  }

  // --- When the ball is dead -------------------------------------------------------------------------

  /** Walk to where the restart wants them. */
  private settle(): void {
    const { m } = this;
    for (const p of m.active(this.team)) {
      if (p === m.restart?.taker || p.down) continue;
      const s = m.setup.spots.get(p);
      if (!s) {
        p.wish = 0;
        continue;
      }
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      p.toward(s.x, s.z, d > 6 ? 5 : 2.2, 0.35);
      p.face = p.speed < 2 ? { x: m.ball.x, z: m.ball.z } : null;
    }
  }

  private amble(speed: number): void {
    const { m } = this;
    for (const p of m.active(this.team)) {
      p.sprint = false;
      p.jockey = p.shield = p.close = false;
      if (p.keeper && m.guards[this.team].busy) continue;
      const h = this.home(p);
      p.face = null;
      p.toward(p.x + clamp(h.x - p.x, -6, 6), p.z + clamp(h.z - p.z, -6, 6), speed, 1.5);
    }
  }

  private rejoice(): void {
    const { m } = this;
    const s = m.scorer;
    const end = m.state === 'FULLTIME';
    if (this.party === 'gloom' || !s) {
      for (const p of m.active(this.team)) {
        p.sprint = false;
        p.face = null;
        p.toward(p.x * 0.96, lerp(p.z, PITCH.length / 2, 0.15), 1.4, 1);
      }
      return;
    }
    const corner = { x: Math.sign(s.x || 1) * 29, z: m.goalZ(this.team) - m.dir[this.team] * 5 };
    for (const p of m.active(this.team)) {
      p.sprint = false;
      p.face = null;
      if (p === s) {
        const there = Math.hypot(corner.x - p.x, corner.z - p.z) < 3 || m.stateTime > 1.9 || end;
        if (!there) p.toward(corner.x, corner.z, 7, 0.5);
        else {
          p.wish = Math.min(p.wish, 2);
          if (p.speed < 3.4 && p.act?.kind !== 'celebrate') p.start('celebrate', 9, 0, m.dir[this.team] < 0 ? Math.PI * 0.75 : Math.PI * 0.25, { style: ['slide', 'arms', 'fist', 'plane'][(p.info.number + m.goals.length) % 4]! });
        }
        continue;
      }
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (p.keeper || d > 48) {
        if (p.act?.kind !== 'celebrate' && p.free) p.start('celebrate', 4, 0, p.yaw, { style: 'arms' });
        p.wish = 0;
        continue;
      }
      const a = (p.index / 11) * Math.PI * 2;
      p.toward(s.x + Math.sin(a) * 1.5, s.z + Math.cos(a) * 1.5, 7, 0.6);
      if (d < 3 && p.free && p.act?.kind !== 'celebrate') p.start('celebrate', 5, 0, Math.atan2(s.x - p.x, s.z - p.z), { style: p.index % 2 ? 'fist' : 'arms' });
    }
  }
}
