import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BALL, PHYSICS } from '../../src/core/config';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { bolt, MIN_GAP, Storm } from '../../src/rendering/lightning';
import { Shards, voronoi } from '../../src/rendering/shards';
import { Rng } from '../../src/utils/rng';

const area = (o: [number, number][]) => Math.abs(o.reduce((t, a, i) => { const b = o[(i + 1) % o.length]!; return t + a[0] * b[1] - a[1] * b[0]; }, 0)) / 2;

describe('torn turf', () => {
  it('Voronoi pieces fill the divot exactly, without gaps or overlap', () => {
    for (let s = 1; s < 6; s++) {
      const cells = voronoi(8, new Rng(s));
      expect(cells).toHaveLength(8);
      expect(cells.reduce((t, c) => t + area(c.outline), 0)).toBeCloseTo(7 * Math.sin((2 * Math.PI) / 14), 6);
    }
  });
  it('pieces fly, come to rest on the ground, stay, and are taken back for a replay', () => {
    const sh = new Shards(64);
    const run = () => { for (let i = 0; i < 480; i++) sh.update(1 / 120); };
    sh.burst(0, 11, 0.05, 0, 2.2, -2, 1);
    expect(sh.flying).toBeGreaterThan(0);
    run();
    const first = sh.resting;
    expect(sh.flying).toBe(0);
    expect(first).toBeGreaterThan(0);
    sh.mark();
    sh.burst(1, 11, 0.05, 0, 2.2, -2, 1);
    run();
    expect(sh.resting).toBeGreaterThan(first);
    sh.rewind();
    expect(sh.resting).toBe(first);
  });
});

describe('lightning', () => {
  const run = (critical: (t: number) => boolean, reduced = false, seconds = 600) => {
    const s = new Storm();
    s.on = true;
    s.reduced = reduced;
    const at: number[] = [];
    let peak = 0;
    let duringKick = 0;
    let ups = 0;
    let jump = 0;
    let was = 0;
    for (let i = 0; i < seconds * 60; i++) {
      const t = i / 60;
      const k = s.update(1 / 60, critical(t));
      if (k) {
        at.push(t);
        expect(k.delay).toBeCloseTo(k.distance / 343, 6);
      }
      const f = s.flash(critical(t));
      if (critical(t)) duringKick = Math.max(duringKick, f);
      if (f > was + 0.1) ups++;
      jump = Math.max(jump, f - was);
      peak = Math.max(peak, f);
      was = f;
    }
    return { at, peak, duringKick, ups, jump };
  };
  it('strikes between kicks, never during one', () => {
    const kick = (t: number) => t % 20 > 6;
    const r = run(kick);
    expect(r.at.length).toBeGreaterThan(5);
    expect(r.at.every((t) => !kick(t))).toBe(true);
    expect(r.duringKick).toBe(0);
  });
  it('keeps its distance in time, with at most two flashes a strike', () => {
    const r = run(() => false);
    r.at.slice(1).forEach((t, i) => expect(t - r.at[i]!).toBeGreaterThanOrEqual(MIN_GAP - 0.02));
    expect(r.ups).toBeLessThanOrEqual(r.at.length * 2);
  });
  it('reduced flashing is dim and never snaps on', () => {
    const r = run(() => false, true);
    expect(r.peak).toBeLessThan(0.25);
    expect(r.jump).toBeLessThan(0.02);
  });
  it('is off unless asked for', () => {
    const s = new Storm();
    for (let i = 0; i < 6000; i++) expect(s.update(1 / 60, false)).toBeNull();
    expect(s.flash(false)).toBe(0);
  });
  it('forks downward from one channel, thinner in the branches', () => {
    const seg = bolt([0, 330, 0], [0, 60, 0], new Rng(4));
    expect(seg.length).toBeGreaterThan(64);
    expect(seg[0]!.a).toEqual([0, 330, 0]);
    expect(seg.some((s) => s.b[0] === 0 && s.b[1] === 60)).toBe(true);
    expect(Math.min(...seg.map((s) => s.width))).toBeLessThan(0.3);
  });
});

it('the net hangs still when woken by nothing', async () => {
  await initPhysics();
  const { net } = new PhysicsWorld();
  net.step(1 / 120, new Vector3(0, 0.5, 0.33), new Vector3(0, 0, -1));
  for (let i = 0; i < 240; i++) {
    net.asleep = false;
    net.step(1 / 120, new Vector3(0, 0, 11), new Vector3());
    expect(net.maxDisplacement).toBeLessThan(0.02);
  }
});

it('the net gives far less to a chip than to a power shot, and comes to rest', async () => {
  await initPhysics();
  const shoot = (speed: number, up: number) => {
    const w = new PhysicsWorld();
    w.resetBall(new Vector3(0.6, BALL.radius + 0.9, 0.3));
    w.launch(new Vector3(0, up, -speed), new Vector3());
    const { net } = w;
    let most = 0;
    let moved = 0;
    for (let t = 0; t < 9 / PHYSICS.dt; t++) {
      w.step();
      most = Math.max(most, net.maxDisplacement);
      let k = 0;
      for (let i = 0; i < net.count * 3; i += 3) if (Math.hypot(net.pos[i]! - net.resting[i]!, net.pos[i + 1]! - net.resting[i + 1]!, net.pos[i + 2]! - net.resting[i + 2]!) > 0.15) k++;
      moved = Math.max(moved, k);
    }
    const rest = net.asleep;
    w.dispose();
    return { most, moved, rest };
  };
  const chip = shoot(6, 1);
  const power = shoot(28, 0.5);
  expect(power.most).toBeGreaterThan(chip.most * 2);
  expect(power.moved).toBeGreaterThan(chip.moved * 2);
  expect(chip.rest && power.rest).toBe(true);
}, 60_000);
