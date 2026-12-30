import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { Clips } from '../../src/animation/clips';
import { type MotionWorld, OutfieldMotion } from '../../src/animation/outfieldMotion';
import { cadence, Footballer } from '../../src/football/footballer';
import { CLUBS } from '../../src/football/squads';
import { RIGS } from './support';

let clips: Clips;
beforeAll(() => {
  const b = readFileSync('public/assets/motion/clips.glb');
  clips = new Clips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
});
const DT = 1 / 120;
const body = (n: number) => {
  const info = CLUBS[0].squad[n]!;
  const p = new Footballer(0, n, info, { role: info.role, side: 0, depth: 0 } as never);
  p.place(0, 20, 0);
  const data = Object.values(RIGS)[0]!;
  const motion = new OutfieldMotion(data, 1, n, clips, info);
  const w: MotionWorld = { ball: new Vector3(0, 0.11, 60), ballVel: new Vector3(), time: 0, dive: null, hands: false, live: true, owner: false, meant: false, alert: false };
  return { p, motion, w, step: () => ((w.time += DT), p.move(DT), motion.update(DT, p, w)) };
};

describe('recorded movement', () => {
  it('holds every way of moving, and its mirror image', () => {
    for (const [name, [a, b]] of Object.entries(clips.gaits)) {
      expect(a.v, name).toBeGreaterThan(0);
      expect(a.trunk.every(Number.isFinite), name).toBe(true);
      expect(b.dir).toBeCloseTo(-a.dir, 5);
      for (const k of ['L', 'R'] as const) expect(a.duty[k], name).toBeGreaterThan(0.1), expect(a.duty[k], name).toBeLessThan(0.9);
    }
    // Both feet are down at times when walking, never when sprinting.
    expect(clips.gaits.walk[0].duty.L).toBeGreaterThan(0.5);
    expect(clips.gaits.sprint[0].duty.L).toBeLessThan(0.4);
  });

  it('steps quicker the faster a body goes, with a stride a human leg can make', () => {
    let last = 9;
    for (let v = 1.2; v < 9.6; v += 0.4) {
      const T = cadence(v);
      expect(T).toBeLessThanOrEqual(last + 1e-6);
      expect((v * T) / 2).toBeLessThan(2.6);
      last = T;
    }
  });
});

describe('feet on the grass', () => {
  /** Furthest a boot gets from where it landed before it lifts again, metres. */
  const slide = (speed: number, turning = 0) => {
    const { p, motion, step } = body(6);
    const start = [new Vector3(), new Vector3()];
    const down = [false, false];
    let far = 0;
    let planted = 0;
    for (let i = 0; i < 480; i++) {
      const a = turning * i * DT;
      p.toward(p.x + Math.sin(a) * 5, p.z + Math.cos(a) * 5, speed);
      step();
      (['L', 'R'] as const).forEach((k, j) => {
        const at = motion.rig.pos[motion.rig.b[k].toe]!;
        const pin = (motion as unknown as { pose: { foot: Record<'L' | 'R', { pin: number }> } }).pose.foot[k].pin === 1;
        if (pin && !down[j]) start[j]!.copy(at);
        else if (pin && i > 200) planted++, (far = Math.max(far, Math.hypot(at.x - start[j]!.x, at.z - start[j]!.z)));
        down[j] = pin;
      });
    }
    return { far, planted };
  };
  it('stay where they were put, straight and round a bend', () => {
    for (const [v, turn] of [[1.5, 0], [3.4, 0], [6, 0], [3.4, 0.9]] as const) {
      const s = slide(v, turn);
      expect(s.planted, `${v} m/s`).toBeGreaterThan(20);
      // A step carries the body one to three metres past; the boot only rolls from heel to toe.
      expect(s.far, `${v} m/s`).toBeLessThan(0.05);
    }
  });

  it('keep the body sane through starts, stops, turns and contact', () => {
    const { p, motion, step } = body(9);
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 120 * 40; i++) {
      if (i % 90 === 0) {
        const a = r() * 6.28;
        const v = r() < 0.25 ? 0 : r() * 8.5;
        if (v) p.toward(p.x + Math.sin(a) * 20, p.z + Math.cos(a) * 20, v);
        else p.wish = 0;
      }
      if (i % 700 === 350) p.start('stumble', 0.5, 0, p.yaw, { power: r() });
      if (i % 1100 === 800) p.start('fall', 1.6, 0, p.yaw, { style: 'trip', foot: 'L' });
      step();
      const { rig } = motion;
      const head = rig.pos[rig.b.head]!;
      const hips = rig.pos[rig.b.L.thigh]!;
      expect(Number.isFinite(head.x + head.y + head.z)).toBe(true);
      expect(Math.hypot(hips.x - p.x, hips.z - p.z)).toBeLessThan(1.1);
      if (p.free && i > 60) expect(head.y).toBeGreaterThan(0.25);
      for (const k of ['L', 'R'] as const) expect(rig.pos[rig.b[k].toe]!.y).toBeGreaterThan(-0.12);
    }
  });
});
