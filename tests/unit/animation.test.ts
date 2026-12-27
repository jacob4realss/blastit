import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { fabrik } from '../../src/animation/ik';
import { SIDES } from '../../src/characters/rig';
import { PHYSICS } from '../../src/core/config';
import { play } from '../../tools/sim/play';

it('FABRIK reaches what it can and keeps every bone its length', () => {
  const make = () => [new Vector3(0, 0, 0), new Vector3(0, 0.2, 0), new Vector3(0, 0.4, 0), new Vector3(0, 0.6, 0)];
  const len = [0.2, 0.2, 0.2];
  for (const [target, reachable] of [[new Vector3(0.25, 0.45, 0.05), true], [new Vector3(2, 0.5, 0), false]] as const) {
    const p = make();
    fabrik(p, len, target, [1.2, 1.2, 1.2], 30);
    len.forEach((l, i) => expect(p[i]!.distanceTo(p[i + 1]!)).toBeCloseTo(l, 4));
    if (reachable) expect(p[3]!.distanceTo(target)).toBeLessThan(0.02);
    else expect(p[3]!.length()).toBeLessThanOrEqual(0.6001);
  }
});

it('a foot carrying weight stays where it was planted, and boots leave real marks', async () => {
  let slid = 0;
  let planted = 0;
  const kinds = new Set<string>();
  for (let seed = 1; seed <= 4; seed++) {
    const last = new Map<string, Vector3>();
    await play({
      seed,
      onTick: (p) => {
        if (p.time < 0.02) p.events.on('ground', (g) => {
          kinds.add(g.kind);
          for (const v of [g.x, g.z, g.vx, g.vz, g.strength, g.yaw]) expect(Number.isFinite(v)).toBe(true);
        });
        const { rig, ground } = p.shooter;
        for (const s of SIDES) {
          const f = ground.pose.foot[s];
          const toe = rig.pos[rig.b[s].toe]!.clone();
          const was = last.get(s);
          if (f.pin > 0.5 && new Vector3(0, 0, 1).applyQuaternion(f.q).y <= 0.02) {
            if (was) {
              slid += Math.hypot(toe.x - was.x, toe.z - was.z);
              planted += PHYSICS.dt;
            }
            last.set(s, toe);
          } else last.delete(s);
        }
      },
    });
  }
  expect(planted).toBeGreaterThan(3);
  expect(slid / planted).toBeLessThan(0.003); // metres per second of standing
  for (const k of ['step', 'plant', 'boot']) expect(kinds).toContain(k);
}, 60_000);

it('a save is named only after the ball met the body, and by the part it met', async () => {
  let saves = 0;
  for (let seed = 1; seed <= 26; seed++) {
    const { result, contacts } = await play({ seed, difficulty: 'elite' });
    expect(result.save !== null).toBe(result.outcome === 'saved');
    if (!result.save) continue;
    saves++;
    const parts = contacts.filter((c) => !['ground', 'net', 'post', 'crossbar'].includes(c));
    expect(parts.length).toBeGreaterThan(0);
    if (result.save.kind === 'foot') expect(parts.join()).toMatch(/foot|shin|thigh/);
    if (/fingertip|oneHanded|parry/.test(result.save.kind)) expect(parts.join()).toMatch(/hand|fore|finger|palm|glove/);
  }
  expect(saves).toBeGreaterThan(0);
}, 90_000);
