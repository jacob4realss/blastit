import { describe, expect, it } from 'vitest';
import { idleKeeper } from '../../src/gameplay/commands';
import { calculateColor, calculateRadius, ComposureRing, composureRating, cycleDuration, placementError } from '../../src/gameplay/composureRing';
import { SPOT } from '../../src/gameplay/penalty';
import { Shootout } from '../../src/gameplay/shootout';
import { strikeBall, type ShotIntent } from '../../src/gameplay/shotModel';
import { TEAMS } from '../../src/gameplay/teams';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { Rng } from '../../src/utils/rng';
import { play } from '../../tools/sim/play';
import { ringScript } from './script';

const at = (t: number, cycle = 1.8) => {
  const r = new ComposureRing(cycle);
  r.activate();
  r.update(t);
  return r;
};
const hex = (c: number[]) => c.map((v) => Math.round(v * 255));

describe('the composure ring', () => {
  it('swings between 0.68 m and 0.16 m, slowing at both ends, without jumps', () => {
    expect(calculateRadius(at(0).size())).toBeCloseTo(0.68);
    expect(calculateRadius(at(0.9).size())).toBeCloseTo(0.16);
    expect(calculateRadius(at(1.8).size())).toBeCloseTo(0.68);
    const r = at(0);
    const steps: number[] = [];
    for (let i = 0, last = r.size(); i < 432; i++) {
      r.update(1 / 120);
      steps.push(Math.abs(r.size() - last));
      last = r.size();
    }
    expect(Math.max(...steps)).toBeLessThan(0.016);
    expect(steps[0]!).toBeLessThan(0.001);
    expect(steps[107]!).toBeLessThan(0.001);
  });

  it('is the same at 30, 60, 90 and 120 updates a second', () => {
    for (const fps of [30, 60, 90, 120]) {
      const r = at(0);
      for (let i = 0; i < fps * 5; i++) r.update(1 / fps);
      expect(r.size()).toBeCloseTo(at(5).size(), 6);
    }
  });

  it('blends the palette continuously from green to red', () => {
    expect(hex(calculateColor(0))).toEqual([0x39, 0xff, 0x72]);
    expect(hex(calculateColor(0.15))).toEqual([0x8b, 0xef, 0x45]);
    expect(hex(calculateColor(0.335))).toEqual([0xff, 0xe1, 0x4a]);
    expect(hex(calculateColor(0.575))).toEqual([0xff, 0x95, 0x2f]);
    expect(hex(calculateColor(1))).toEqual([0xff, 0x38, 0x4d]);
    for (let x = 0; x < 1; x += 0.005) {
      const [a, b] = [calculateColor(x), calculateColor(x + 0.005)];
      expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(0.06);
    }
  });

  it('captures once, at the moment of the press, and then stands still', () => {
    const r = at(0.95);
    const c = r.captureComposure(0.05)!;
    expect(c.size).toBeCloseTo(0);
    expect(c.grade).toBe('perfect');
    expect(r.captureComposure()).toBe(null);
    r.update(0.4);
    expect(r.size()).toBe(c.size);
    expect(r.opacity).toBe(1); // charging: it waits
    r.fadeOut();
    r.update(0.15);
    expect(r.opacity).toBeGreaterThan(0);
    expect(r.opacity).toBeLessThan(1);
    r.update(0.16);
    expect(r.active).toBe(false);
    expect(at(0).captureComposure()!.grade).toBe('poor');
    r.reset();
    expect([r.elapsed, r.captured, r.active]).toEqual([0, null, false]);
  });

  it('turns slower for calmer players and faster when more is at stake', () => {
    expect(cycleDuration(97, 'normal')).toBeCloseTo(2.4);
    expect(cycleDuration(20, 'normal')).toBeCloseTo(1.1);
    for (let r = 2; r <= 99; r++) expect(cycleDuration(r, 'normal')).toBeGreaterThanOrEqual(cycleDuration(r - 1, 'normal'));
    const paces = (['normal', 'final', 'mustScore', 'suddenDeath'] as const).map((m) => cycleDuration(80, m));
    expect([...paces].sort((a, b) => b - a)).toEqual(paces);
    expect(composureRating(0)).toBe(1);
    expect(composureRating(1)).toBe(99);
    const s = new Shootout(0, 1);
    expect(new Shootout(0, 5).moment()).toBe('normal');
    s.record(0, 'goal');
    expect(s.moment()).toBe('mustScore');
    s.record(0, 'goal');
    expect(s.moment()).toBe('suddenDeath');
  });
});

describe('composure and the ball', () => {
  const intent = (composure: number | null, power = 0.6): ShotIntent => ({ aim: { x: 2.4, y: 1.2 }, power, finesse: false, chip: false, timing: 'none', composure, aimMotion: 0, pressure: 0.4, fatigue: 0, weakFoot: false });
  const taker = TEAMS[0].takers[0]!;

  it('groups real flights tightly on green, wider on yellow, widest on red', async () => {
    await initPhysics();
    const world = new PhysicsWorld();
    const spread = (size: number) => {
      const rng = new Rng(77);
      let sum = 0;
      const n = 50;
      for (let i = 0; i < n; i++) {
        world.resetBall(SPOT);
        const s = strikeBall(taker, intent(size), SPOT, 'R', rng);
        world.launch(s.velocity, s.spin);
        for (let k = 0; k < 240 && world.ballPos.z > 0.15; k++) world.step();
        // The bound is on the kick, before launch; the flight only carries it.
        expect(Math.abs(s.target.x - s.intended.x)).toBeLessThanOrEqual(placementError(size) + 0.15);
        sum += (world.ballPos.x - 2.4) ** 2 + (world.ballPos.y - 1.2) ** 2;
      }
      return Math.sqrt(sum / n);
    };
    const [green, yellow, red] = [spread(0.02), spread(0.33), spread(0.95)];
    console.log(`rms miss: green ${green.toFixed(2)} m, yellow ${yellow.toFixed(2)} m, red ${red.toFixed(2)} m`);
    world.dispose();
    expect(green).toBeLessThan(0.15);
    expect(yellow).toBeGreaterThan(green * 1.5);
    expect(red).toBeGreaterThan(yellow * 2);
  }, 60_000);

  it('makes hard shots harder even on perfect green', () => {
    const sigma = (p: number) => strikeBall(taker, intent(0, p), SPOT, 'R', new Rng(1)).sigma;
    expect(sigma(0.3)).toBeCloseTo(sigma(0.5));
    expect(sigma(1)).toBeGreaterThan(sigma(0.5) * 3);
  });

  it('charges power independently, takes one selection, and ignores a second press', async () => {
    for (const [size, power] of [[0.02, 0.25], [0.02, 0.95], [1, 0.25], [1, 0.95]] as const) {
      const base = ringScript(1.5, 1, power, size);
      const events: string[] = [];
      const r = await play({
        seed: 4, keep: () => idleKeeper(),
        shoot: (p, dt) => {
          if (!p.events) return base(p, dt);
          const c = base(p, dt);
          // Mashing the button through the run-up must change nothing.
          if (p.state === 'RUN_UP' || p.state === 'FOOT_PLANT') c.kickPressedAgo = 0;
          return c;
        },
        onTick: (p) => {
          if (p.time < 0.01) p.events.on('composure', () => events.push('composure'));
          if (p.sinceStrike >= 0) expect(p.ring!.opacity).toBe(0);
        },
      });
      expect(events).toEqual(['composure']);
      expect(r.result.power).toBeCloseTo(power, 1);
      expect(r.result.composure!.grade).toBe(size < 0.1 ? 'perfect' : 'poor');
      expect(r.result.timing).toBe('none');
    }
  }, 60_000);

  it('works with finesse and panenka', async () => {
    const f = await play({ seed: 6, shoot: ringScript(2.2, 1.2, 0.6, 0.02, { finesse: true }), keep: () => idleKeeper() });
    const c = await play({ seed: 6, shoot: ringScript(0, 1.4, 0.4, 0.02, { chip: true }), keep: () => idleKeeper() });
    expect([f.result.shot.type, f.result.composure!.grade]).toEqual(['finesse', 'perfect']);
    expect([c.result.shot.type, c.result.composure!.grade]).toEqual(['panenka', 'perfect']);
  }, 60_000);

  it('wants a fresh press: a button held since before READY selects nothing', async () => {
    let early = false;
    const r = await play({
      seed: 8, keep: () => idleKeeper(),
      shoot: (p, dt) => {
        const c = ringScript(1, 1, 0.5, 0.02)(p, dt);
        if (!p.ring!.captured && p.canShoot && p.ring!.elapsed < 1) {
          early ||= p.state === 'POWER_CHARGING';
          return { ...c, kick: true, kickPressedAgo: null };
        }
        return p.canShoot ? { ...c, kick: true, kickPressedAgo: 0 } : { ...c, kick: p.state === 'POWER_CHARGING' && p.power < 0.5 };
      },
    });
    expect(early).toBe(false);
    expect(r.result.composure).not.toBe(null);
  }, 60_000);

  it('tells the goalkeeper nothing', async () => {
    const watch = async (size: number) => {
      const seen: string[] = [];
      let start = -1;
      const s = ringScript(2, 1, 0.6, size);
      await play({ seed: 9, taker, shoot: s, keep: () => idleKeeper(), onTick: (p) => {
        if (p.state === 'POWER_CHARGING' && start < 0) start = p.time;
        if (p.state === 'POWER_CHARGING') seen.push(Object.keys(p.view()).sort().join());
      } });
      return new Set(seen);
    };
    const keys = 'approachYaw,ball,hipYaw,plantYaw,planted,running,struck,takerDistance,takerFoot';
    expect([...(await watch(0.02))]).toEqual([keys]);
    expect([...(await watch(1))]).toEqual([keys]);
  }, 60_000);

  it('has no ring in Classic Timing and no timed finish with the ring', async () => {
    const classic = await play({ seed: 3, timing: 'classic' });
    expect(classic.penalty.ring).toBe(null);
    expect(classic.result.composure).toBe(null);
    const ring = await play({ seed: 3 });
    expect(ring.result.composure).not.toBe(null);
    expect(ring.result.timing).toBe('none');
  }, 60_000);
});
