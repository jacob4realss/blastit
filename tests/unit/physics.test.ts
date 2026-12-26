import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BALL, GOAL, PHYSICS } from '../../src/core/config';
import { FixedLoop } from '../../src/core/fixedLoop';
import { judgeLine } from '../../src/physics/goalJudge';
import { solveLaunch } from '../../src/physics/trajectory';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';

const spot = new Vector3(0, BALL.radius, GOAL.spotZ);
const none = new Vector3();

beforeAll(initPhysics);

interface Run {
  calls: string[];
  kinds: string[];
  minZ: number;
  /** Deepest push beyond the sloping rest plane of the back net. */
  depth: number;
  end: Vector3;
  crossing: Vector3 | null;
}
function shoot(target: Vector3, speed: number, spin = none, seconds = 3): Run {
  const w = new PhysicsWorld();
  w.resetBall(spot);
  w.launch(solveLaunch(spot, target, speed, spin).velocity, spin);
  const r: Run = { calls: [], kinds: [], minZ: 99, depth: 0, end: new Vector3(), crossing: null };
  for (let i = 0; i < seconds * PHYSICS.hz; i++) {
    w.step();
    if (w.lineCall) r.calls.push(w.lineCall);
    for (const c of w.contacts) r.kinds.push(c.kind);
    if (!r.crossing && w.ballPos.z <= target.z) {
      const t = (w.ballPrev.z - target.z) / (w.ballPrev.z - w.ballPos.z);
      r.crossing = w.ballPrev.clone().lerp(w.ballPos, t);
    }
    r.minZ = Math.min(r.minZ, w.ballPos.z);
    r.depth = Math.max(r.depth, -w.ballPos.z - (GOAL.netDepthBottom - ((GOAL.netDepthBottom - GOAL.netDepthTop) * w.ballPos.y) / GOAL.height));
  }
  r.end.copy(w.ballPos);
  w.dispose();
  return r;
}

describe('trajectory solver', () => {
  it('hits any reachable target through the real physics world', () => {
    for (const speed of [15, 20, 27, 33])
      for (const [x, y] of [[-3.3, 0.4], [3.3, 2.1], [0, 1.2]] as const)
        for (const s of [none, new Vector3(0, 40, 0), new Vector3(35, 0, 0)]) {
          const target = new Vector3(x, y, 0.3);
          const run = shoot(target, speed, s, 1);
          expect(run.crossing!.distanceTo(target), `v=${speed} ${x},${y}`).toBeLessThan(0.06);
        }
  });
  it('side spin bends the ball sideways, back spin holds it up', () => {
    const v = new Vector3(0, 4, -22);
    const fly = (spin: Vector3) => {
      const w = new PhysicsWorld();
      w.resetBall(spot);
      w.launch(v, spin);
      while (w.ballPos.z > 0.5) w.step();
      const p = w.ballPos.clone();
      w.dispose();
      return p;
    };
    const flat = fly(none);
    expect(fly(new Vector3(0, 50, 0)).x - flat.x).toBeLessThan(-0.25);
    expect(fly(new Vector3(0, -50, 0)).x - flat.x).toBeGreaterThan(0.25);
    expect(fly(new Vector3(50, 0, 0)).y - flat.y).toBeGreaterThan(0.2);
  });
});

describe('goal frame', () => {
  it('counts goals only between the posts and under the bar', () => {
    expect(shoot(new Vector3(0, 1.2, 0), 25).calls).toEqual(['goal']);
    expect(shoot(new Vector3(-3.4, 0.3, 0), 30).calls[0]).toBe('goal');
    expect(shoot(new Vector3(4.2, 1, 0), 25).calls[0]).toBe('out');
    expect(shoot(new Vector3(0, 3, 0), 25).calls[0]).toBe('out');
  });
  it('requires the whole ball over the line', () => {
    const a = new Vector3(0, 1, 0.1);
    expect(judgeLine(a, new Vector3(0, 1, -BALL.radius + 0.01))).toBeNull();
    expect(judgeLine(a, new Vector3(0, 1, -BALL.radius - 0.01))).toBe('goal');
  });
  it('rebounds off the outside of the post and can go in off the inside', () => {
    const outside = shoot(new Vector3(GOAL.width / 2 + 0.14, 1, 0.06), 26);
    expect(outside.kinds).toContain('post');
    expect(outside.calls).not.toContain('goal');
    const inside = shoot(new Vector3(GOAL.width / 2 - 0.07, 1, 0.06), 26);
    expect(inside.kinds).toContain('post');
    expect(inside.calls).toContain('goal');
    const bar = shoot(new Vector3(0.5, GOAL.height + 0.05, 0.12), 28);
    expect(bar.kinds).toContain('crossbar');
  });
});

describe('net', () => {
  it('never lets the ball through, even at the top corner and beyond maximum speed', () => {
    for (const speed of [12, 24, 35])
      for (const [x, y] of [[0, 1.2], [3.45, 2.2], [-3.45, 2.2], [3.4, 0.2], [0, 2.2], [-2, 0.2]] as const) {
        const r = shoot(new Vector3(x, y, 0), speed, none, 2.5);
        expect(r.calls, `${speed} ${x},${y}`).toEqual(['goal']);
        expect(r.minZ).toBeGreaterThan(-3.3);
        expect(r.end.z).toBeLessThan(0);
        expect(r.end.z).toBeGreaterThan(-3);
        expect(Math.abs(r.end.x)).toBeLessThan(4.4);
      }
  });
  it('deforms more for harder shots and settles again', () => {
    const soft = shoot(new Vector3(0, 1.7, 0), 16, none, 1.2);
    const hard = shoot(new Vector3(0, 1.7, 0), 33, none, 1.2);
    expect(hard.depth).toBeGreaterThan(soft.depth * 1.15);
  });
});

describe('frame-rate independence', () => {
  it('runs the same ticks for the same elapsed time at any frame rate', () => {
    const run = (fps: number) => {
      let n = 0;
      const loop = new FixedLoop(() => n++);
      for (let i = 0; i < fps * 2; i++) loop.advance(1 / fps);
      return n;
    };
    for (const fps of [30, 60, 75, 144, 240]) expect(Math.abs(run(fps) - 240)).toBeLessThanOrEqual(1);
  });
});
