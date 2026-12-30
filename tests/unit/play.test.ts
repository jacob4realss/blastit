import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { TOUCH } from '../../src/football/config';
import { type Button, type FootballInput, idleFootball } from '../../src/football/human';
import { defaultFootball, FootballMatch, type FootballOptions } from '../../src/football/match';
import { LEANING, personaOf } from '../../src/football/persona';
import { CLUBS } from '../../src/football/squads';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { guessQuality } from '../../src/rendering/detect';
import { RIGS } from './support';

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = new PhysicsWorld();
});
const make = (o: Partial<FootballOptions> = {}) => new FootballMatch(defaultFootball({ players: [null, null], seed: 3, ...o }), world, RIGS);
const input = (mx = 0, mz = 0, held: Button[] = [], edges: FootballInput['edges'] = []): FootballInput => ({ mx, mz, rx: 0, rz: 0, held: new Set(held), edges });
/** One person alone with the ball at the far end, facing z = 0. */
const alone = () => {
  const m = make({ players: [0, null], drill: 'free' });
  m.begin();
  for (const q of m.teams[1]) q.out = true;
  const p = m.humans[0]!.player;
  p.place(0, 96, Math.PI);
  m.world.resetBall(new Vector3(0, 0.11, 95.5));
  m.world.launch(new Vector3(), new Vector3());
  m.carrier = p;
  return { m, p };
};

describe('running with the ball', () => {
  it('is a series of touches by a leg that is swinging forward, further apart the faster the run', () => {
    const run = (stick: number, keys: Button[]) => {
      const { m, p } = alone();
      const far: number[] = [];
      let peak = 0;
      let early = 0;
      let last = '';
      let other = 0;
      let speed = 0;
      m.events.on('kick', (k) => {
        if (k.by !== p || k.type !== 'touch') return;
        far.push(peak);
        peak = 0;
        const half = (p.stride * 2) % 1;
        if (p.speed > TOUCH.steps && (half < TOUCH.swing[0] - 0.02 || half > TOUCH.swing[1] + 0.02)) early++;
        if (last && last !== p.touch.foot) other++;
        last = p.touch.foot;
      });
      for (let i = 0; i < 120 * 7 && p.z > 12; i++) {
        m.tick([input(0, -stick, keys), idleFootball()]);
        peak = Math.max(peak, Math.hypot(m.ball.x - p.x, m.ball.z - p.z));
        speed = Math.max(speed, p.speed);
        // The ball always gets its movement from the physics world, never from the player's position.
        expect(m.carrier).toBe(p);
      }
      return { far: far.slice(2).reduce((a, b) => a + b, 0) / (far.length - 2), touches: far.length, early, other, speed };
    };
    const jog = run(0.62, []);
    const sprint = run(1, ['r2']);
    expect(jog.touches).toBeGreaterThan(5);
    expect(jog.far).toBeGreaterThan(0.6);
    expect(jog.far).toBeLessThan(1.25);
    expect(sprint.speed).toBeGreaterThan(jog.speed + 2);
    expect(sprint.far).toBeGreaterThan(jog.far + 0.3);
    expect(sprint.far).toBeLessThan(3);
    // A few touches happen between steps, when the ball would otherwise be run over.
    expect(sprint.early / sprint.touches).toBeLessThan(0.2);
    expect(sprint.other).toBeGreaterThan(0);
  });

  it('takes several touches and time to turn right round, and keeps the ball', () => {
    const { m, p } = alone();
    for (let i = 0; i < 240; i++) m.tick([input(0, -0.62), idleFootball()]);
    let touches = 0;
    m.events.on('kick', (k) => k.by === p && k.type === 'touch' && touches++);
    const v0 = p.vz;
    expect(v0).toBeLessThan(-2);
    let back = 0;
    for (let i = 1; i < 300; i++) {
      m.tick([input(0, 0.62), idleFootball()]);
      if (!back && p.vz > 1.5 && m.world.ballVel.z > 0.5) back = i / 120;
    }
    expect(back).toBeGreaterThan(0.25);
    expect(touches).toBeGreaterThan(1);
    expect(m.carrier).toBe(p);
  });
});

describe('bodies meeting', () => {
  it('knocks a player over the way they were pushed, and only when it was hard enough', () => {
    const m = make();
    const knock = (yaw: number, speed: number, dx: number, dz: number, force: number) => {
      const p = m.teams[0][5]!;
      p.place(0, 40, yaw);
      p.vx = Math.sin(yaw) * speed;
      p.vz = Math.cos(yaw) * speed;
      (m.play as unknown as { knock(p: unknown, dx: number, dz: number, f: number): void }).knock(p, dx, dz, force);
      return p.act;
    };
    expect(knock(0, 5, 1, 0, 3)?.kind).toBe('stumble');
    expect(knock(0, 5, 0, 1, 9)).toMatchObject({ kind: 'fall', style: 'trip' });
    expect(knock(0, 1, 0, -1, 9)).toMatchObject({ kind: 'fall', style: 'back' });
    expect(knock(0, 8, 0, 1, 14)).toMatchObject({ kind: 'fall', style: 'roll' });
  });

  it('never changes possession just because two players are close', () => {
    const { m, p } = alone();
    const q = m.teams[1][5]!;
    q.out = false;
    q.place(1.1, 95.4, Math.PI);
    for (let i = 0; i < 60; i++) {
      q.wish = 0;
      m.tick([input(0, 0), idleFootball()]);
    }
    expect(m.carrier).toBe(p);
  });
});

describe('a button pressed a little too early', () => {
  const pass = (lead: number) => {
    const { m, p } = alone();
    p.place(0, 60, Math.PI);
    // The ball is still with an opponent when the button goes down, and with this side `lead` seconds later.
    const q = m.teams[1][5]!;
    q.out = false;
    q.place(12, 60, 0);
    m.world.resetBall(new Vector3(12, 0.11, 60.4));
    m.carrier = q;
    m.possession = 1;
    let asked = false;
    m.events.on('kick', (k) => k.by === p && k.type !== 'touch' && (asked = true));
    m.tick([input(0, -1, ['cross'], [{ button: 'cross', down: true }]), idleFootball()]);
    m.tick([input(0, -1, [], [{ button: 'cross', down: false }]), idleFootball()]);
    for (let i = 0; i < lead * 120; i++) m.tick([input(0, -1), idleFootball()]);
    q.out = true;
    m.world.resetBall(new Vector3(0, 0.11, p.z - 0.45));
    m.carrier = p;
    m.possession = 0;
    for (let i = 0; i < 90; i++) m.tick([input(0, -1), idleFootball()]);
    return asked;
  };
  it('still counts within the chosen time, and not after it', () => {
    expect(pass(0.05)).toBe(true);
    expect(pass(0.4)).toBe(false);
  });
});

describe('reading the pitch', () => {
  it('gives ground to whoever would be there first, and the two views add up to one', () => {
    const m = make();
    m.begin();
    m.teams[0].forEach((p, i) => p.place(-30 + i * 2, 20, 0));
    m.teams[1].forEach((p, i) => p.place(-30 + i * 2, 85, 0));
    m.space.update();
    expect(m.space.at(0, -20, 15)).toBeGreaterThan(0.95);
    expect(m.space.at(1, -20, 90)).toBeGreaterThan(0.95);
    expect(m.space.at(0, 5, 40) + m.space.at(1, 5, 40)).toBeCloseTo(1, 5);
    const best = m.space.pick(0, 0, 40, 20, 30, () => 1, 3);
    expect(best).toHaveLength(3);
    expect(best[0]!.v).toBeGreaterThanOrEqual(best[2]!.v);
    expect(best[0]!.z).toBeLessThan(52.5);
  });

  it('keeps most of the team away from the ball', () => {
    const m = make({ seed: 11 });
    m.begin();
    let near = 0;
    let n = 0;
    for (let i = 0; i < 120 * 60 && n < 120 * 30; i++) {
      m.tick([idleFootball(), idleFootball()]);
      if (!m.live) continue;
      n++;
      for (const t of m.teams) near += t.filter((p) => Math.hypot(p.x - m.ball.x, p.z - m.ball.z) < 6).length;
    }
    expect(near / n / 2).toBeLessThan(2.5);
  });

  it('has players of different kinds, each with leanings of their own', () => {
    const kinds = new Set(CLUBS.flatMap((c) => c.squad.map(personaOf)));
    expect(kinds.size).toBeGreaterThanOrEqual(6);
    expect(LEANING.dribbler.tricks).toBeGreaterThan(LEANING.defender.tricks);
    expect(LEANING.striker.shoot).toBeGreaterThan(LEANING.defender.shoot);
  });

  it('takes a change of mentality in gradually', () => {
    const m = make();
    m.begin();
    m.mentality[0] = 4;
    const seen: number[] = [];
    for (let i = 0; i < 480; i++) {
      m.tick([idleFootball(), idleFootball()]);
      if (i % 60 === 0) seen.push(m.mood[0]);
    }
    expect(seen[0]!).toBeLessThan(0.3);
    expect(m.mood[0]).toBeGreaterThan(1.2);
    for (let i = 1; i < seen.length; i++) expect(seen[i]! - seen[i - 1]!).toBeLessThan(0.6);
  });
});

describe('automatic quality', () => {
  const m = { gpu: '', memory: 0, cores: 0, touch: false };
  it('fits the machine', () => {
    expect(guessQuality({ ...m, gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))' })).toBe('low');
    expect(guessQuality({ ...m, gpu: 'Apple GPU', touch: true })).toBe('medium');
    expect(guessQuality({ ...m, gpu: 'Adreno (TM) 610', touch: true, memory: 4 })).toBe('low');
    expect(guessQuality({ ...m, gpu: 'Mali-G78', touch: true, memory: 8 })).toBe('medium');
    expect(guessQuality({ ...m, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)' })).toBe('ultra');
    expect(guessQuality({ ...m, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' })).toBe('medium');
    expect(guessQuality({ ...m, gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)' })).toBe('high');
  });
});

describe('level', () => {
  it('a weaker computer team gives the player on the ball more room, and is no slower for it', () => {
    const room = (level: 'beginner' | 'professional') => {
      const m = make({ players: [0, null], drill: 'free', level });
      m.begin();
      const p = m.humans[0]!.player;
      for (const q of m.teams[0]) q.out = q !== p;
      p.place(0, 60, Math.PI);
      m.world.resetBall(new Vector3(0, 0.11, 59.4));
      m.world.launch(new Vector3(), new Vector3());
      m.carrier = p;
      const foes = m.teams[1].filter((q) => !q.keeper);
      foes.forEach((q, i) => ((q.out = i > 1), q.place(i ? 6 : 0, 48 - i * 4, 0)));
      const { top } = foes[0]!; // fresh: it falls a little with running
      let sum = 0;
      let n = 0;
      for (let i = 0; i < 120 * 3 && m.carrier === p; i++) {
        m.tick([idleFootball(), idleFootball()]);
        if (i > 120 * 1.4) (sum += Math.min(...foes.filter((q) => !q.out).map((q) => Math.hypot(q.x - m.ball.x, q.z - m.ball.z)))), n++;
      }
      return { gap: sum / Math.max(1, n), top };
    };
    const easy = room('beginner');
    const hard = room('professional');
    expect(easy.gap).toBeGreaterThan(hard.gap + 0.4);
    expect(easy.top).toBe(hard.top);
  });
});
