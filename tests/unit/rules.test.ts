import { describe, expect, it } from 'vitest';
import { shapeStick } from '../../src/controls/stick';
import { SHOT } from '../../src/core/config';
import { stickToTarget, targetToStick } from '../../src/gameplay/aim';
import { TRANSITIONS } from '../../src/gameplay/penalty';
import { dispersion, gradeTiming, shotSpeed, strikeBall, type ShotIntent } from '../../src/gameplay/shotModel';
import { Shootout } from '../../src/gameplay/shootout';
import { TEAMS } from '../../src/gameplay/teams';
import { Rng } from '../../src/utils/rng';

/** 'g' scores, 'x' does not; kicks alternate from team 0. */
const play = (kicks: string, s = new Shootout()) => {
  for (const c of kicks) {
    if (s.winner !== null) throw new Error('kick after the end');
    s.kicks.push({ team: s.next, taker: 0, outcome: c === 'g' ? 'goal' : 'missed' });
  }
  return s;
};

describe('shootout rules', () => {
  it('ends as soon as one side cannot be caught', () => {
    expect(play('gxgxg').winner).toBe(null);
    expect(play('gxgxgx').winner).toBe(0);
    expect(play('xgxgxg').winner).toBe(1);
  });
  it('lets the trailing side level with its last kick', () => {
    expect(play('ggggggggg').winner).toBe(null);
    expect(play('ggggggggggx').winner).toBe(null);
    expect(play('gggggggggx').winner).toBe(0);
  });
  it('decides sudden death only after equal turns', () => {
    const s = play('gggggggggg');
    expect(s.suddenDeath).toBe(true);
    expect(play('g', s).winner).toBe(null);
    expect(play('x', s).winner).toBe(0);
  });
  it('supports sudden death from the first kick', () => {
    const s = new Shootout(1, 5, true);
    expect(s.suddenDeath).toBe(true);
    expect(play('gg', s).winner).toBe(null);
    expect(play('xg', s).winner).toBe(0);
  });
  it('knows what a kick is worth', () => {
    expect(play('gxgxg').stakes()).toEqual({ winsIfScored: false, losesIfMissed: true });
    expect(play('ggggggggx').stakes().winsIfScored).toBe(true);
  });
});

describe('timed finish', () => {
  const ideal = SHOT.timing.ideal;
  it.each([[0, 'excellent'], [-0.034, 'excellent'], [-0.06, 'good'], [-0.12, 'poor'], [-0.3, 'mistimed']] as const)('%f s from ideal is %s', (off, grade) => expect(gradeTiming(ideal + off)).toBe(grade));
  it('ignores a press at or after contact', () => {
    expect(gradeTiming(0)).toBe(null);
    expect(gradeTiming(0.05)).toBe(null);
  });
});

describe('shot model', () => {
  const p = TEAMS[0].takers[0]!;
  const base: ShotIntent = { aim: { x: 2.8, y: 1.6 }, power: 0.6, finesse: false, chip: false, timing: 'excellent', composure: null, aimMotion: 0, pressure: 0.2, fatigue: 0, weakFoot: false };
  it('charges risk for power, pressure, haste and poor timing', () => {
    const d = dispersion(p, base);
    expect(dispersion(p, { ...base, power: 1 })).toBeGreaterThan(d);
    expect(dispersion(p, { ...base, pressure: 1 })).toBeGreaterThan(d);
    expect(dispersion(p, { ...base, aimMotion: 1 })).toBeGreaterThan(d);
    expect(dispersion(p, { ...base, timing: 'poor' })).toBeGreaterThan(d);
    expect(dispersion(p, { ...base, timing: 'mistimed' })).toBeGreaterThan(dispersion(p, { ...base, timing: 'poor' }));
  });
  it('covers the intended speed range', () => {
    expect(shotSpeed(p, { ...base, power: 0.05 })).toBeGreaterThan(9.5);
    expect(shotSpeed(p, { ...base, power: 0.05 })).toBeLessThan(17);
    expect(shotSpeed(p, { ...base, power: 1 })).toBeGreaterThan(29);
    expect(shotSpeed(p, { ...base, power: 1 })).toBeLessThanOrEqual(35);
  });
  it('never corrects an aim that is off target', () => {
    const s = strikeBall(p, { ...base, aim: { x: 4.1, y: 1 } }, { x: 0, y: 0.11, z: 11 } as never, 'R', new Rng(2));
    expect(s.intended.x).toBeCloseTo(4.1, 5);
  });
  it('spreads shots as widely as the accuracy circle says', () => {
    const rng = new Rng(8);
    const d = Array.from({ length: 300 }, () => strikeBall(p, base, { x: 0, y: 0.11, z: 11 } as never, 'R', rng)).map((s) => s.target.x - s.intended.x);
    const sd = Math.sqrt(d.reduce((a, b) => a + b * b, 0) / d.length);
    expect(sd / dispersion(p, base)).toBeGreaterThan(0.75);
    expect(sd / dispersion(p, base)).toBeLessThan(1.25);
  });
});

describe('input shaping', () => {
  const t = { deadZone: 0.12, outer: 0.03, curve: 1.6, sensitivity: 1 };
  it('is silent inside the dead zone and full at the rim', () => {
    expect(shapeStick(0.08, 0.08, t)).toEqual({ x: 0, y: 0 });
    expect(shapeStick(0, 1, t).y).toBeCloseTo(1);
  });
  it('keeps direction and gives fine control near the centre', () => {
    const s = shapeStick(0.3, 0.4, t);
    expect(s.y / s.x).toBeCloseTo(4 / 3);
    expect(Math.hypot(s.x, s.y)).toBeLessThan(0.45);
  });
  it('maps stick to goal and back', () => {
    const a = targetToStick(2.1, 1.9);
    const b = stickToTarget(a.x, a.y);
    expect(b.x).toBeCloseTo(2.1);
    expect(b.y).toBeCloseTo(1.9);
    expect(stickToTarget(1, 0).x).toBeGreaterThan(3.66); // off target is allowed
  });
});

it('no penalty state is a dead end except the last', () => {
  const seen = new Set(['BALL_PLACEMENT']);
  for (const s of seen) for (const n of TRANSITIONS[s as keyof typeof TRANSITIONS]) seen.add(n);
  expect(seen.size).toBe(Object.keys(TRANSITIONS).length);
  expect(Object.values(TRANSITIONS).filter((n) => n.length === 0).length).toBeLessThanOrEqual(1);
});
