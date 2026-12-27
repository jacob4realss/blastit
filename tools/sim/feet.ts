// How well feet meet the ground, with and without the grounding layer: run.mjs tools/sim/feet.ts [penalties]
import { Vector3 } from 'three';
import { Grounding } from '../../src/animation/grounding';
import { castDown, groundHit } from '../../src/physics/ground';
import { SIDES } from '../../src/characters/rig';
import { PHYSICS } from '../../src/core/config';
import { play } from './play';

const hit = groundHit();
export async function main(args: string[]) {
const n = Number(args[0] ?? 12);
for (const on of [false, true]) {
  Grounding.enabled = on;
  const m = { slide: 0, worst: 0, planted: 0, float: 0, sunk: 0, jerk: 0, goals: 0 };
  for (let seed = 1; seed <= n; seed++) {
    const last = new Map<string, Vector3>();
    const hips = new Map<string, number[]>();
    const measure = (p: Parameters<NonNullable<Parameters<typeof play>[0]['onTick']>>[0]) => {
      for (const [who, motion] of [['taker', p.shooter], ['keeper', p.keeper]] as const) {
        const { rig } = motion;
        const pose = on ? motion.ground.pose : motion.pose;
        for (const s of SIDES) {
          const key = who + s;
          const f = pose.foot[s];
          const toe = rig.pos[rig.b[s].toe]!.clone();
          // Ball of the foot when it carries weight, whatever the motion says it wanted.
          const y = toe.y - rig.toeHeight - castDown(toe, hit).point.y;
          m.sunk = Math.max(m.sunk, -y);
          const flat = new Vector3(0, 0, 1).applyQuaternion(f.q).y <= 0.02;
          if (f.pin > 0.5 && flat) {
            const was = last.get(key);
            if (was) {
              const d = Math.hypot(toe.x - was.x, toe.z - was.z);
              m.slide += d;
              m.worst = Math.max(m.worst, d / PHYSICS.dt);
              m.planted += PHYSICS.dt;
            }
            m.float = Math.max(m.float, y);
            last.set(key, toe);
          } else last.delete(key);
        }
        const y = rig.pos[rig.b.hips]!.y;
        const h = hips.get(who) ?? [];
        h.push(y);
        if (h.length > 3) h.shift();
        hips.set(who, h);
        if (h.length === 3) m.jerk = Math.max(m.jerk, Math.abs(h[2]! - 2 * h[1]! + h[0]!) / PHYSICS.dt ** 2);
      }
    };
    const r = await play({ seed, onTick: measure });
    if (r.result.outcome === 'goal') m.goals++;
  }
  console.log(`grounding ${on ? 'on ' : 'off'}: slide ${((m.slide / m.planted) * 1000).toFixed(1)} mm per planted second, fastest ${m.worst.toFixed(2)} m/s | above turf ${(m.float * 1000).toFixed(1)} mm, below ${(m.sunk * 1000).toFixed(1)} mm | hips peak ${m.jerk.toFixed(0)} m/s2 | goals ${m.goals}/${n}`);
}
}
