import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { idleKeeper } from '../../src/gameplay/commands';
import { play } from '../../tools/sim/play';
import { observe } from '../../src/goalkeeper/perception';
import { script } from './script';

describe('a penalty', () => {
  it('launches the ball on the tick the boot reaches it, with the standing foot planted', async () => {
    let gap = Infinity;
    let still = 0;
    const plant = new Vector3();
    let have = false;
    const seen: string[] = [];
    await play({
      seed: 2, timing: 'classic', shoot: script(2, 1, 0.6, 0.035), keep: () => idleKeeper(),
      onTick: (p) => {
        if (seen.at(-1) !== p.state) seen.push(p.state);
        const { rig } = p.shooter;
        const foot = p.setup.taker.foot;
        if (p.sinceStrike >= 0 && gap === Infinity) {
          const toe = rig.pos[rig.b[foot].toe]!;
          gap = Math.min(toe.distanceTo(p.setup.world.ballPrev), rig.pos[rig.b[foot].foot]!.distanceTo(p.setup.world.ballPrev));
        }
        if (p.shooter.tau > -0.06 && p.shooter.tau < 0.06) {
          const f = rig.pos[rig.b[foot === 'R' ? 'L' : 'R'].foot]!;
          if (have) still = Math.max(still, Math.hypot(f.x - plant.x, f.z - plant.z));
          else (plant.copy(f), (have = true));
        }
      },
    });
    expect(gap).toBeLessThan(0.24);
    expect(have).toBe(true);
    expect(still).toBeLessThan(0.03);
    expect(seen).toContain('FOOT_PLANT');
    expect(seen.indexOf('KICK_CONTACT')).toBe(seen.indexOf('FOOT_PLANT') + 1);
  }, 60_000);

  it('gives the same answer for the same seed and commands', async () => {
    const [a, b] = [await play({ seed: 11 }), await play({ seed: 11 })];
    expect(b.result.end.toArray()).toEqual(a.result.end.toArray());
    expect(b.result.outcome).toBe(a.result.outcome);
  }, 60_000);

  it('ignores a press after the ball has gone', async () => {
    const late = script(2.5, 1, 0.6, -0.03);
    const a = await play({ seed: 5, timing: 'classic', shoot: late, keep: () => idleKeeper() });
    const b = await play({ seed: 5, timing: 'classic', shoot: script(2.5, 1, 0.6, null), keep: () => idleKeeper() });
    expect(a.result.timing).toBe('none');
    expect(a.result.shot.target).toEqual(b.result.shot.target);
  }, 60_000);

  it('shows the goalkeeper bodies and a ball, nothing else', async () => {
    let same = true;
    await play({
      seed: 3, timing: 'classic', shoot: script(-2.5, 1, 0.5, null), keep: () => idleKeeper(),
      onTick: (p) => {
        const v = p.view();
        expect(Object.keys(v).sort()).toEqual(['approachYaw', 'ball', 'hipYaw', 'plantYaw', 'planted', 'running', 'struck', 'takerDistance', 'takerFoot']);
        // The view is a function of the visible world only: hidden aim and power do not alter it.
        const { x } = p.aim.point;
        p.aim.point.x = 9;
        same &&= JSON.stringify(observe(p.shooter, p.setup.world.ballPos, new Vector3(0, 0.11, 11), p.setup.taker.foot)) === JSON.stringify(v);
        p.aim.point.x = x;
      },
    });
    expect(same).toBe(true);
  }, 60_000);
});
