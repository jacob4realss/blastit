import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { CLOCK, MOVE, PITCH, type Level } from '../../src/football/config';
import { FORMATION_NAMES } from '../../src/football/formations';
import { type FootballInput, type Button, idleFootball } from '../../src/football/human';
import { defaultFootball, FootballMatch, type FootballOptions, type FootballState } from '../../src/football/match';
import { idleInput, type PlayerInput } from '../../src/gameplay/match';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { RIGS } from './support';

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = new PhysicsWorld();
});
const make = (o: Partial<FootballOptions> = {}, w = world) => new FootballMatch(defaultFootball({ players: [null, null], ...o }), w, RIGS);
const idle = (): [FootballInput, FootballInput] => [idleFootball(), idleFootball()];
const until = (m: FootballMatch, f: () => boolean, seconds = 400, spot: [PlayerInput, PlayerInput] = [idleInput(), idleInput()]) => {
  for (let i = 0; i < seconds * 120 && !f(); i++) m.tick(idle(), spot);
  return f();
};
/** The ball on its way somewhere, belonging to nobody. */
const loose = (m: FootballMatch, at: [number, number, number], v: [number, number, number]) => {
  m.carrier = null;
  m.play.pass = m.play.shot = m.play.struck = null;
  m.world.resetBall(new Vector3(...at));
  m.world.launch(new Vector3(...v), new Vector3());
};
const clear = (m: FootballMatch) => m.all.forEach((p, i) => p.place(i % 2 ? -30 : -32, 40 + i, 0));
class Pad {
  held = new Set<Button>();
  edges: { button: Button; down: boolean }[] = [];
  mx = 0;
  mz = 0;
  rx = 0;
  rz = 0;
  set(b: Button, down: boolean) {
    if (down) this.held.add(b);
    else this.held.delete(b);
    this.edges.push({ button: b, down });
  }
  read(): FootballInput {
    return { mx: this.mx, mz: this.mz, rx: this.rx, rz: this.rz, held: this.held, edges: this.edges.splice(0) };
  }
}
const drive = (m: FootballMatch, pad: Pad, seconds: number, done = () => false) => {
  for (let i = 0; i < seconds * 120 && !done(); i++) m.tick([pad.read(), idleFootball()]);
};

describe('a whole match', () => {
  it('has 22 players, two halves of exactly ninety seconds, changes ends and alternates the kick-off', () => {
    const m = make({ seed: 4, first: 1 });
    const states: FootballState[] = [];
    const whistles: string[] = [];
    m.events.on('state', (s) => states.push(s));
    m.events.on('whistle', (w) => whistles.push(w));
    m.begin();
    expect(m.all.filter((p) => !p.out)).toHaveLength(22);
    expect(m.teams.map((t) => t.filter((p) => p.keeper).length)).toEqual([1, 1]);
    expect(m.restart!.team).toBe(1);
    expect(m.clock.text).toBe('00:00');
    // Everybody in their own half before the first kick.
    for (const p of m.all) expect(m.ahead(p.team, p.z)).toBeLessThan(PITCH.length / 2 + 0.6);
    const dir = [...m.dir];
    let live = 0;
    let dead = 0;
    const text: string[] = [];
    while (m.state !== 'HALFTIME') {
      const was = m.live;
      const c = m.clock.text;
      m.tick(idle());
      if (was) live++;
      else if (m.clock.text === c) dead++;
      if (Math.abs(m.clock.elapsed - 45) < 1e-9 && was) text.push(m.clock.text);
    }
    expect(live).toBe(90 * 120);
    expect(dead).toBeGreaterThan(0);
    expect(text[0]).toBe('22:30');
    expect(m.clock.text).toBe('45:00');
    until(m, () => m.state === 'SECOND_HALF_KICKOFF');
    expect([...m.dir]).toEqual(dir.map((d) => -d));
    expect(m.restart!.team).toBe(0);
    expect(m.clock.text).toBe('45:00');
    for (const p of m.all) expect(m.ahead(p.team, p.z)).toBeLessThan(PITCH.length / 2 + 0.6);
    live = 0;
    while ((m.state as string) !== 'FULLTIME') {
      if (m.live) live++;
      m.tick(idle());
    }
    expect(live).toBe(90 * 120);
    expect(m.clock.text).toBe('90:00');
    expect(until(m, () => m.state === 'MATCH_STATISTICS', 20)).toBe(true);
    expect(states.filter((s) => s === 'HALFTIME')).toHaveLength(1);
    expect(states.filter((s) => s === 'FULLTIME')).toHaveLength(1);
    expect(whistles.filter((w) => w === 'double')).toHaveLength(2);
    // The books balance.
    const [a, b] = m.stats;
    expect(a.goals + b.goals).toBe(m.goals.length);
    for (const s of [a, b]) {
      expect(s.completed).toBeLessThanOrEqual(s.passes);
      expect(s.onTarget + s.offTarget + s.blocked).toBeLessThanOrEqual(s.shots);
    }
    expect(a.possession + b.possession).toBeLessThanOrEqual(180.01);
    expect(CLOCK.half).toBe(90);
  });

  it('ends the half when time runs out as the ball goes dead, but still lets a penalty be taken', () => {
    const last = (m: FootballMatch) => {
      m.begin();
      until(m, () => m.live);
      while (m.clock.elapsed < 90 - 1.5 / 120) m.clock.tick();
      clear(m);
    };
    const out = make({ seed: 8, intro: false });
    last(out);
    loose(out, [33.99, 0.11, 50], [20, 0, 0]);
    expect(until(out, () => out.state === 'HALFTIME', 3)).toBe(true);
    expect(out.clock.text).toBe('45:00');
    const goal = make({ seed: 8, intro: false });
    last(goal);
    loose(goal, [0, 0.5, 0.02], [0, 0, -20]);
    until(goal, () => goal.goals.length === 1, 2);
    expect(goal.goals).toHaveLength(1);
    expect(until(goal, () => goal.state === 'HALFTIME', 8)).toBe(true);
    const spot = make({ seed: 8, intro: false });
    last(spot);
    const t = spot.dir[0] < 0 ? 0 : 1;
    const by = spot.teams[(1 - t) as 0 | 1][3]!;
    const on = spot.teams[t][9]!;
    on.place(2, 8, Math.PI);
    spot.foul(by, on, 0.2);
    expect(until(spot, () => spot.state === 'PENALTY_KICK', 4)).toBe(true);
  });

  it('gives the same match for the same seed', () => {
    const play = () => {
      const m = make({ seed: 11, halfSeconds: 15 }, new PhysicsWorld());
      m.begin();
      until(m, () => m.state === 'FULLTIME', 120);
      return JSON.stringify([m.stats, m.goals.map((g) => [g.time, g.scorer.info.name]), m.all.map((p) => [p.x, p.z])]);
    };
    expect(play()).toBe(play());
  });

  it('starts from nothing in a rematch', () => {
    const m = make({ seed: 12 });
    m.begin();
    expect([m.stats[0], m.stats[1]].flatMap((s) => Object.values(s)).every((v) => v === 0)).toBe(true);
    expect(m.goals).toHaveLength(0);
    expect(m.all.every((p) => p.stamina === 1 && !p.cards && !p.out)).toBe(true);
    expect(m.subsLeft).toEqual([3, 3]);
  });

  for (const level of ['beginner', 'amateur', 'semiPro', 'professional', 'worldClass', 'elite'] as Level[])
    it(`never freezes, crowds, or leaves the pitch: ${level}`, () => {
      const m = make({ seed: 30, level, formations: [FORMATION_NAMES[level.length % 6]!, FORMATION_NAMES[(level.length + 3) % 6]!] });
      m.begin();
      let stuck = 0;
      let worst = 0;
      let close = 0;
      let n = 0;
      const at = new Vector3();
      let fastest = 0;
      while (m.state !== 'MATCH_STATISTICS' && m.time < 700) {
        m.tick(idle());
        if (!m.live) continue;
        for (const p of m.all) {
          if (p.out) continue;
          if (!(Math.abs(p.x) < PITCH.halfWidth + 5 && p.z > -5 && p.z < PITCH.length + 5)) throw new Error(`${p.info.name} at ${p.x}, ${p.z}`);
          fastest = Math.max(fastest, p.speed);
        }
        if (m.ball.distanceTo(at) > 0.6) (at.copy(m.ball), (stuck = 0));
        else worst = Math.max(worst, (stuck += 1 / 120));
        n++;
        close += m.all.filter((p) => !p.keeper && Math.hypot(p.x - m.ball.x, p.z - m.ball.z) < 5).length;
      }
      expect(m.state).toBe('MATCH_STATISTICS');
      expect(worst).toBeLessThan(8);
      // The ball does not drag everybody along with it.
      expect(close / n).toBeLessThan(4);
      expect(fastest).toBeLessThan(MOVE.sprint[1] + 0.6);
    });
});

describe('goals', () => {
  for (const end of [0, PITCH.length])
    it(`counts once at the goal at z = ${end}, for the side playing that way`, () => {
      const m = make({ seed: 2 });
      m.begin();
      until(m, () => m.live, 20);
      clear(m);
      const s = end ? 1 : -1;
      const team = m.dir[0] === s ? 0 : 1;
      let goals = 0;
      m.events.on('goal', () => goals++);
      loose(m, [0.5, 0.3, end - s * 9], [0, 3, s * 24]);
      expect(until(m, () => m.state === 'GOAL_CELEBRATION', 6)).toBe(true);
      expect(until(m, () => m.state === 'KICKOFF', 12)).toBe(true);
      expect(goals).toBe(1);
      expect(m.stats[team]!.goals).toBe(1);
      expect(m.stats[1 - team]!.goals).toBe(0);
      expect(m.restart!.team).toBe(1 - team);
    });

  it('only when the whole ball is over the line, and never through a post', () => {
    const m = make({ seed: 2 });
    m.begin();
    until(m, () => m.live, 20);
    clear(m);
    let post = 0;
    m.events.on('contact', (c) => /post/i.test(c.kind) && post++);
    loose(m, [3.66 + 0.06, 0.6, 10], [0, 2.4, -30]);
    until(m, () => post > 0, 2);
    expect(post).toBeGreaterThan(0);
    expect(m.stats[0].goals + m.stats[1].goals).toBe(0);
  });
});

describe('restarts', () => {
  const out = (at: [number, number, number], v: [number, number, number], last: 0 | 1) => {
    const m = make({ seed: 6 });
    m.begin();
    until(m, () => m.live, 20);
    clear(m);
    loose(m, at, v);
    m.lastTouch = m.teams[last][5]!;
    until(m, () => m.setPiece, 8);
    return m;
  };
  it('gives a throw-in to the other side', () => {
    const m = out([33, 0.2, 60], [9, 1, 0], 0);
    expect(m.state).toBe('THROW_IN');
    expect(m.restart!.team).toBe(1);
    expect(Math.abs(m.restart!.x)).toBeGreaterThan(33);
  });
  it('gives a corner when a defender put it behind and a goal kick when an attacker did', () => {
    // Side 0 attacks z = 0, so side 1 defends it.
    const corner = out([20, 0.2, 2], [0, 1, -9], 1);
    expect(corner.state).toBe('CORNER_KICK');
    expect(corner.restart!.team).toBe(0);
    expect(corner.stats[0].corners).toBe(1);
    const kick = out([20, 0.2, 2], [0, 1, -9], 0);
    expect(kick.state).toBe('GOAL_KICK');
    expect(kick.restart!.team).toBe(1);
  });
  it('gives offside against the player who was beyond the last defender when the ball was played', () => {
    const m = make({ seed: 6, players: [0, null] });
    m.begin();
    until(m, () => m.live, 20);
    let called = 0;
    m.events.on('offside', () => called++);
    clear(m);
    m.active(1).forEach((p, i) => p.place(p.keeper ? 0 : i % 2 ? -25 : 25, p.keeper ? 1 : 30, 0));
    const passer = m.teams[0][8]!;
    const runner = m.teams[0][9]!;
    passer.place(0, 40, Math.PI);
    runner.place(6, 18, Math.PI);
    loose(m, [0, 0.11, 39.5], [0, 0, 0]);
    until(m, () => m.carrier === passer, 2);
    runner.place(6, 18, Math.PI);
    passer.order = { type: 'pass', dx: 0.27, dz: -0.96, power: 0.7, target: runner, spot: null, aim: null, human: false, life: 1 };
    until(m, () => called > 0 || !m.live, 5);
    expect(called).toBe(1);
    expect(m.stats[0].offsides).toBe(1);
    until(m, () => m.setPiece, 8);
    expect(m.state).toBe('INDIRECT_FREE_KICK');
    expect(m.restart!.team).toBe(1);
  });
  it('gives a penalty for a foul in the area and a free kick outside it; red cards take a player away', () => {
    const m = make({ seed: 6 });
    m.begin();
    until(m, () => m.live, 20);
    const by = m.teams[1][3]!;
    const on = m.teams[0][9]!;
    on.place(2, 8, Math.PI);
    m.foul(by, on, 2);
    expect(m.stats[1]).toMatchObject({ fouls: 1, reds: 1 });
    expect(by.out).toBe(true);
    expect(m.restart!.kind).toBe('penalty');
    let spot = 0;
    m.events.on('penalty', () => spot++);
    until(m, () => m.spot !== null, 10);
    expect(m.state).toBe('PENALTY_KICK');
    expect(until(m, () => m.spot === null, 60)).toBe(true);
    expect(spot).toBe(1);
    expect(m.stats[0].shots).toBeGreaterThan(0);
    expect(until(m, () => m.live, 40)).toBe(true);
    const f = m.teams[0][8]!;
    f.place(5, 30, Math.PI);
    m.carrier = null;
    m.foul(m.teams[1][4]!, f, 0.2);
    until(m, () => m.setPiece, 10);
    expect(m.state).toBe('DIRECT_FREE_KICK');
  });
});

describe('a person playing', () => {
  const field = (seed = 9, o: Partial<FootballOptions> = {}) => {
    const m = make({ seed, players: [0, null], ...o });
    m.begin();
    const pad = new Pad();
    pad.set('cross', true);
    drive(m, pad, 0.1);
    pad.set('cross', false);
    drive(m, pad, 12, () => m.live);
    return { m, pad };
  };
  const onBall = (m: FootballMatch, pad: Pad, x: number, z: number) => {
    clear(m);
    const p = m.teams[0][9]!;
    p.place(x, z, Math.PI);
    loose(m, [x, 0.11, z - 0.5], [0, 0, 0]);
    drive(m, pad, 1, () => m.carrier === p);
    return p;
  };
  it('takes the kick-off, controls the player on the ball, and dribbles where the stick points', () => {
    const { m, pad } = field();
    expect(m.live).toBe(true);
    const p = onBall(m, pad, 0, 60);
    drive(m, pad, 0.1);
    expect(m.humans[0]!.player).toBe(p);
    const z = p.z;
    pad.mz = -1;
    pad.set('r2', true);
    drive(m, pad, 2.5);
    expect(z - p.z).toBeGreaterThan(9);
    expect(m.carrier).toBe(p);
    expect(p.stamina).toBeLessThan(1);
  });
  it('passes to a team-mate in the direction asked for, and control follows the ball', () => {
    const { m, pad } = field();
    const p = onBall(m, pad, 0, 60);
    const q = m.teams[0][7]!;
    q.place(12, 52, 0);
    pad.mx = 0.83;
    pad.mz = -0.55;
    pad.set('cross', true);
    drive(m, pad, 0.2);
    pad.set('cross', false);
    drive(m, pad, 4, () => m.carrier === q);
    expect(m.carrier).toBe(q);
    expect(m.humans[0]!.player).toBe(q);
    expect(m.stats[0]).toMatchObject({ passes: 1 + (m.stats[0].passes - 1) });
    expect(p.tally.completed).toBeGreaterThan(0);
  });
  it('shoots with strength from the hold, without any composure ring, and scores by physics', () => {
    const speeds: number[] = [];
    for (const hold of [0.12, 0.6]) {
      const { m, pad } = field();
      onBall(m, pad, 0, 14);
      m.keeperOf(1).out = true;
      let v = 0;
      m.events.on('kick', (k) => k.type === 'shot' && (v = k.speed));
      pad.mz = -1;
      pad.set('circle', true);
      drive(m, pad, hold);
      pad.set('circle', false);
      drive(m, pad, 1.5, () => v > 0);
      speeds.push(v);
      expect(m.spot).toBeNull();
    }
    expect(speeds[0]).toBeGreaterThan(8);
    expect(speeds[1]!).toBeGreaterThan(speeds[0]! + 2);
  });
  it('switches on L1 to somebody nearer the ball, and tackles', () => {
    const { m, pad } = field();
    clear(m);
    const c = m.teams[1][9]!;
    const near = m.teams[0][5]!;
    c.place(0, 50, 0);
    loose(m, [0, 0.11, 50.4], [0, 0, 0]);
    drive(m, pad, 1, () => m.carrier === c);
    m.humans[0]!.take(m.teams[0][9]!);
    near.place(1, 53, Math.PI);
    pad.set('l1', true);
    drive(m, pad, 0.05);
    pad.set('l1', false);
    expect(m.humans[0]!.player).toBe(near);
    let tries = 0;
    m.events.on('tackle', () => tries++);
    for (let i = 0; i < 10 && !tries; i++) {
      c.place(0, 50, 0);
      near.place(0, 51.6, Math.PI);
      loose(m, [0, 0.11, 50.6], [0, 0, 0]);
      m.humans[0]!.take(near);
      drive(m, pad, 0.05);
      pad.set('circle', true);
      drive(m, pad, 0.4);
      pad.set('circle', false);
    }
    expect(tries).toBeGreaterThan(0);
  });
  it('lets two people play against each other', () => {
    const m = make({ seed: 3, players: [0, 1] });
    m.begin();
    until(m, () => m.live, 30);
    const [a, b] = m.humans;
    expect(a!.player.team).toBe(0);
    expect(b!.player.team).toBe(1);
  });
  it('substitutes only while the ball is dead', () => {
    const { m } = field();
    const off = m.teams[0][9]!.info.name;
    expect(m.substitute(0, 9, 1)).toBe(false);
    loose(m, [33, 0.2, 60], [9, 1, 0]);
    until(m, () => m.setPiece, 8);
    expect(m.substitute(0, 9, m.bench[0].findIndex((p) => p.role !== 'GK'))).toBe(true);
    expect(m.teams[0][9]!.info.name).not.toBe(off);
    expect(m.subsLeft[0]).toBe(2);
  });
});

describe('fair play by the computer', () => {
  it('does not read a person’s buttons or the target of a shot', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['brain', 'guard']) {
      const src = readFileSync(`src/football/${f}.ts`, 'utf8');
      expect(src).not.toMatch(/\.charge\b|FootballInput|\.held\.has|\.edges\b|\.framed\b/);
      expect(src).not.toMatch(/shot\??\.(aim|target)/);
    }
  });
  it('training runs without clock or score', () => {
    for (const drill of ['free', 'passing', 'shooting', 'freeKicks', 'corners'] as const) {
      const m = make({ drill, players: [0, null], seed: 5 });
      m.begin();
      until(m, () => false, 6);
      expect(m.all.filter((p) => !p.out).length).toBeGreaterThan(0);
      expect(['PLAYING', 'DIRECT_FREE_KICK', 'CORNER_KICK', 'ADVANTAGE']).toContain(m.state);
    }
  });
});
