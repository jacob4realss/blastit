import { beforeAll, describe, expect, it } from 'vitest';
import { targetToStick } from '../../src/gameplay/aim';
import { idleInput, Match, type PlayerInput } from '../../src/gameplay/match';
import { Lockstep, loopback } from '../../src/multiplayer/lockstep';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { Recorder } from '../../src/replay/recorder';
import { options, RIGS } from './support';

beforeAll(() => initPhysics());

/** Someone who reacts to nothing but the state shown on screen. */
const person = (m: Match, role: 'p1' | 'p2'): PlayerInput => {
  const i = idleInput();
  i.confirm = Math.floor(m.stateTime * 120) % 24 === 12;
  const p = m.penalty;
  if (!p || m.state !== p.state) return i;
  if (m.controller('shooter') === role) {
    const side = m.history.length % 4 < 2 ? 1 : -1;
    const s = targetToStick(side * 2.8, 1.2);
    i.shoot.aimX = s.x;
    i.shoot.aimY = s.y;
    i.shoot.kickPressedAgo = p.canShoot && p.stateTime > 0.8 ? 0 : null;
    i.shoot.kick = p.canShoot ? p.stateTime > 0.8 : p.state === 'POWER_CHARGING' && p.power < 0.55;
  }
  if (m.controller('keeper') === role && p.sinceStrike > 0.05 && !p.keeper.dive) i.keep.dive = { x: m.history.length % 3 ? 2 : -2, y: 0.8 };
  return i;
};
const print = (m: Match) => m.history.map((h) => `${h.outcome}:${h.end.x.toFixed(6)},${h.end.y.toFixed(6)}`).join(' ');

describe('a match', () => {
  it('plays a whole shootout to a legal finish', () => {
    const m = new Match(options({ seed: 5 }), new PhysicsWorld(), RIGS);
    let finished = 0;
    m.events.on('finished', () => finished++);
    m.begin();
    let ticks = 0;
    while (m.state !== 'MATCH_FINISHED' && ticks++ < 120 * 900) m.tick(person(m, 'p1'), person(m, 'p2'));
    expect(finished).toBe(1);
    expect(m.shootout.winner).not.toBe(null);
    expect(m.stats[0].goals).toBe(m.shootout.score(0));
    expect(m.stats[0].shots + m.stats[1].shots).toBe(m.history.length);
    expect(Math.abs(m.stats[0].shots - m.stats[1].shots)).toBeLessThanOrEqual(1);
  }, 110_000);

  it('stays identical on two machines that share only inputs', () => {
    const make = () => {
      const m = new Match(options({ mode: 'local', seed: 9, suddenOnly: true }), new PhysicsWorld(), RIGS);
      m.begin();
      return m;
    };
    const [a, b] = [make(), make()];
    const [ta, tb, pump] = loopback(5);
    const la = new Lockstep(ta, 0, 4, (x, y) => a.tick(x, y));
    const lb = new Lockstep(tb, 1, 4, (x, y) => b.tick(x, y));
    for (let i = 0; i < 120 * 90 && a.history.length < 2; i++) {
      la.update(() => person(a, 'p1'));
      lb.update(() => person(b, 'p2'));
      pump();
    }
    while (lb.tick < la.tick) { lb.update(() => person(b, 'p2')); pump(); }
    expect(a.history.length).toBe(2);
    expect(la.stalled).toBeGreaterThan(0);
    expect(print(b)).toBe(print(a));
  }, 110_000);

  it('replays exactly what was recorded', () => {
    const w = new PhysicsWorld();
    const m = new Match(options({ mode: 'practice', seed: 2 }), w, RIGS);
    const rec = new Recorder();
    const path: { t: number; z: number }[] = [];
    m.events.on('penalty', () => rec.start());
    m.begin();
    for (let i = 0; i < 120 * 60 && !m.history.length; i++) {
      m.tick(person(m, 'p1'), idleInput());
      const p = m.penalty;
      if (p && m.state === p.state) {
        rec.record(p);
        if (p.sinceStrike >= 0) path.push({ t: p.time, z: w.ballPos.z });
      }
    }
    expect(rec.frames.length).toBeGreaterThan(60);
    const n = rec.frames[0]!.data.length;
    expect(rec.frames.every((f) => f.data.every(Number.isFinite) && f.data.length === n)).toBe(true);
    const before = JSON.stringify(Array.from(rec.at(rec.strikeAt + 0.2)[0].data));
    for (let i = 0; i < 200; i++) m.tick(idleInput(), idleInput());
    expect(JSON.stringify(Array.from(rec.at(rec.strikeAt + 0.2)[0].data))).toBe(before);
    expect(path.length).toBeGreaterThan(20);
  }, 110_000);
});
