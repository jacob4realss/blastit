import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { PITCH } from '../../src/football/config';
import type { Footballer } from '../../src/football/footballer';
import { type Button, type FootballInput, idleFootball } from '../../src/football/human';
import { defaultFootball, FootballMatch, type FootballOptions } from '../../src/football/match';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { RIGS } from './support';

let world: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  world = new PhysicsWorld();
});

/** A person with a pad: buttons stay down until let go. */
class Pad {
  held = new Set<Button>();
  edges: { button: Button; down: boolean }[] = [];
  mx = 0;
  mz = 0;
  rx = 0;
  rz = 0;
  constructor(readonly m: FootballMatch) {}
  down(...b: Button[]) {
    for (const k of b) this.held.add(k), this.edges.push({ button: k, down: true });
    return this;
  }
  up(...b: Button[]) {
    for (const k of b) this.held.delete(k), this.edges.push({ button: k, down: false });
    return this;
  }
  stick(x: number, z: number) {
    this.mx = x;
    this.mz = z;
    return this;
  }
  right(x: number, z: number) {
    this.rx = x;
    this.rz = z;
    return this;
  }
  run(seconds: number, until: () => boolean = () => false) {
    for (let i = 0; i < seconds * 120 && !until(); i++) {
      const i0: FootballInput = { mx: this.mx, mz: this.mz, rx: this.rx, rz: this.rz, held: this.held, edges: this.edges.splice(0) };
      this.m.tick([i0, idleFootball()]);
    }
    return this;
  }
  tap(b: Button, seconds = 0.08) {
    return this.down(b).run(seconds).up(b).run(1 / 120);
  }
}

/** Open play with everybody far from the scene. The person's goal is at z = 105 and they attack z = 0. */
const scene = (o: Partial<FootballOptions> = {}) => {
  const m = new FootballMatch(defaultFootball({ players: [0, null], seed: 5, ...o }), world, RIGS);
  m.begin();
  const pad = new Pad(m);
  for (let i = 0; i < 1200 && !m.live; i++) {
    if (i === 60) pad.down('cross');
    if (i === 70) pad.up('cross');
    pad.run(1 / 120);
  }
  const own = m.zAt(0, 0);
  const up = own === 0 ? 1 : -1;
  m.all.forEach((p, i) => p.place(i % 2 ? -33 : 33, own + up * (52 + (i % 7) * 4), 0));
  m.play.pass = m.play.shot = m.play.struck = null;
  m.carrier = null;
  const h = m.humans[0]!;
  h.reset();
  return { m, pad, h, own, up, g: m.keeperOf(0), guard: m.guards[0], mates: m.teams[0], foes: m.teams[1] };
};
const ball = (m: FootballMatch, x: number, y: number, z: number, vx = 0, vy = 0, vz = 0) => {
  m.world.resetBall(new Vector3(x, y, z));
  // Free to roll: a ball that has only been put down is still held in place.
  m.world.launch(new Vector3(vx, vy, vz), new Vector3());
};
/** An opponent stands with the ball, looking at the goal, and has been told nothing. */
const threat = (s: ReturnType<typeof scene>, x: number, out: number): Footballer => {
  const f = s.foes[9]!;
  f.place(x, s.own + s.up * out, s.up > 0 ? Math.PI : 0);
  ball(s.m, x, 0.11, s.own + s.up * (out - 0.5));
  s.m.carrier = s.m.lastTouch = f;
  s.m.possession = 1;
  s.m.brains[1].update = () => undefined;
  s.g.place(0, s.own + s.up * 3, s.up > 0 ? 0 : Math.PI);
  s.h.take(s.mates[5]!);
  return f;
};
const out = (s: ReturnType<typeof scene>) => Math.abs(s.g.z - s.own);

describe('the goalkeeper on triangle', () => {
  it('stays home without it, and comes for the ball while it is held', () => {
    const a = scene();
    threat(a, 4, 24);
    a.pad.run(1.7);
    expect(out(a)).toBeLessThan(6);
    const b = scene();
    threat(b, 4, 24);
    b.pad.down('triangle').run(1.7);
    expect(b.guard.call.kind).toBe('out');
    expect(out(b)).toBeGreaterThan(8);
    const far = out(b);
    b.pad.up('triangle').run(1.5);
    expect(b.guard.call.kind).toBeNull();
    expect(out(b)).toBeLessThan(far);
  });
  it('goes down at the feet of an attacker and ends with the ball in the hands', () => {
    const s = scene();
    threat(s, 2, 12);
    let went = '';
    s.pad.down('triangle').run(3, () => ((went ||= s.guard.dive?.style ?? ''), s.g.holding));
    expect(went).toBe('smother');
    expect(s.g.holding).toBe(true);
    // The press that called the goalkeeper is not a kick once the ball is held.
    s.pad.run(0.3).up('triangle').run(0.5);
    expect(s.g.holding).toBe(true);
  });
  it('twice and held: comes out but keeps the distance and stays up', () => {
    const s = scene();
    const f = threat(s, 0, 16);
    let dived = false;
    s.pad.tap('triangle', 0.05).run(0.05).down('triangle').run(2.5, () => ((dived ||= !!s.guard.dive), false));
    expect(s.guard.call.kind).toBe('contain');
    expect(dived).toBe(false);
    const d = Math.hypot(f.x - s.g.x, f.z - s.g.z);
    expect(d).toBeGreaterThan(2);
    expect(d).toBeLessThan(5);
  });
  it('twice quickly: waits in the middle of the area until called off', () => {
    const s = scene();
    threat(s, 0, 32);
    s.pad.tap('triangle', 0.05).run(0.05).tap('triangle', 0.05).run(2);
    expect(s.guard.call.kind).toBe('centre');
    expect(out(s)).toBeGreaterThan(7);
    expect(out(s)).toBeLessThan(10);
    s.pad.tap('triangle', 0.05).run(2);
    expect(s.guard.call.kind).toBeNull();
    expect(out(s)).toBeLessThan(6);
  });
  it('covers the far post with R3, and moves over with the right stick', () => {
    const s = scene();
    threat(s, 15, 14);
    s.pad.run(1.5);
    const before = s.g.x;
    s.pad.down('r3').run(1.5);
    expect(before).toBeGreaterThan(0);
    expect(s.g.x).toBeLessThan(-1);
    s.pad.right(1, 0).run(1.5);
    expect(s.g.x).toBeGreaterThan(before);
    expect(s.h.player.keeper).toBe(false);
    s.pad.right(0, 0).up('r3').run(1.5);
    expect(s.g.x).toBeCloseTo(before, 0);
  });
  it('a computer side never receives such an order', () => {
    const s = scene();
    threat(s, 4, 24);
    s.pad.down('triangle').run(0.5);
    expect(s.m.guards[1].call.kind).toBeNull();
    expect(s.m.guards[1].led.on).toBe(false);
  });
});

describe('being the goalkeeper', () => {
  const taken = (o: Partial<FootballOptions> = {}) => {
    const s = scene(o);
    threat(s, 0, 30);
    s.pad.tap('pad');
    expect(s.h.player).toBe(s.g);
    expect(s.h.duty).toBe('goalie');
    return s;
  };
  it('walks where the stick points and stays where it is left', () => {
    const s = taken();
    s.pad.run(0.3);
    const x = s.g.x;
    s.pad.stick(1, 0).run(0.8);
    expect(s.g.x - x).toBeGreaterThan(1.6);
    s.pad.stick(0, 0).run(0.4);
    const rest = s.g.x;
    s.pad.run(1.5);
    expect(Math.abs(s.g.x - rest)).toBeLessThan(0.3);
    // Held, L1 leaves the place to the goalkeeper; a short press goes back to a player.
    s.pad.down('l1').run(1.8);
    expect(Math.abs(s.g.x)).toBeLessThan(1.5);
    s.pad.up('l1').run(0.1);
    expect(s.h.player).toBe(s.g);
    s.pad.tap('l1');
    expect(s.h.player.keeper).toBe(false);
  });
  it('dives to the side of the right stick and cannot take it back', () => {
    for (const side of [-1, 1]) {
      const s = taken();
      const x = s.g.x;
      s.pad.right(side, 0).run(0.05);
      expect(s.guard.dive).not.toBeNull();
      const { tx } = s.guard.dive!;
      expect(Math.sign(tx - x)).toBe(side);
      s.pad.right(-side, 0).stick(-side, 0).run(0.3);
      expect(s.guard.dive!.tx).toBe(tx);
      expect(Math.sign(s.g.x - x)).toBe(side);
    }
  });
  it('without help a shot goes past a goalkeeper who does nothing', () => {
    const shot = (saves: 'assisted' | 'manual') => {
      const s = taken();
      s.m.options.help.saves = saves;
      let dived = false;
      s.m.carrier = null;
      ball(s.m, 0, 0.3, s.own + s.up * 18, 1.6, 2, -s.up * 17);
      s.m.lastTouch = s.foes[9]!;
      s.pad.run(1.2, () => ((dived ||= !!s.guard.dive), dived));
      return dived;
    };
    expect(shot('assisted')).toBe(true);
    expect(shot('manual')).toBe(false);
  });
  it('keeps the goalkeeper when an opponent wins the ball, and goes to the player a team-mate becomes', () => {
    const s = taken();
    s.pad.run(1.5);
    expect(s.h.player).toBe(s.g);
    const q = s.mates[6]!;
    q.place(20, 60, 0);
    ball(s.m, 20, 0.11, 60.4);
    s.m.carrier = s.m.lastTouch = q;
    s.m.possession = 0;
    s.pad.run(0.1);
    expect(s.h.player).toBe(q);
  });
});

describe('the ball in the hands', () => {
  const holding = () => {
    const s = scene();
    s.g.place(0, s.own + s.up * 8, s.up > 0 ? 0 : Math.PI);
    ball(s.m, 0, 1, s.own + s.up * 8.3);
    s.m.lastTouch = s.foes[9]!;
    s.guard.collect(s.g);
    s.mates[3]!.place(4, s.own + s.up * 26, 0);
    s.pad.run(0.2);
    expect(s.h.duty).toBe('hands');
    return s;
  };
  const kicked = (s: ReturnType<typeof scene>) => {
    let type = '';
    let speed = 0;
    s.m.events.on('kick', (k) => k.by === s.g && !type && ((type = k.type), (speed = k.speed)));
    return () => ({ type, speed, vy: s.m.world.ballVel.y });
  };
  it('waits for the person instead of throwing by itself', () => {
    const s = holding();
    s.pad.run(4);
    expect(s.g.holding).toBe(true);
  });
  it('throws with cross, harder and flatter with R1', () => {
    const a = holding();
    const ka = kicked(a);
    a.pad.stick(0.2, a.up).tap('cross', 0.2).run(1, () => !!ka().type);
    const b = holding();
    const kb = kicked(b);
    b.pad.stick(0.2, b.up).down('r1').tap('cross', 0.2).run(1, () => !!kb().type);
    expect(ka().type).toBe('throw');
    expect(kb().type).toBe('throw');
    expect(kb().speed).toBeGreaterThan(ka().speed + 1);
  });
  it('kicks high with circle or square, low with R1', () => {
    const up = (r1: boolean, button: Button) => {
      const s = holding();
      const k = kicked(s);
      if (r1) s.pad.down('r1');
      s.pad.stick(0, s.up).tap(button, 0.35).run(1.2, () => !!k().type);
      const v = s.m.world.ballVel;
      return Math.atan2(v.y, Math.hypot(v.x, v.z));
    };
    const high = up(false, 'circle');
    expect(high).toBeGreaterThan(0.35);
    expect(up(false, 'square')).toBeGreaterThan(0.35);
    expect(up(true, 'square')).toBeLessThan(high - 0.1);
  });
  it('puts it down with triangle, plays on with the feet and may not pick it up again', () => {
    const s = holding();
    s.pad.tap('triangle').run(0.5);
    expect(s.g.holding).toBe(false);
    expect(s.m.carrier).toBe(s.g);
    s.pad.tap('r1').run(0.3);
    expect(s.g.holding).toBe(false);
  });
  it('picks up a loose ball that nobody passed back', () => {
    const s = scene();
    s.g.place(0, s.own + s.up * 8, 0);
    ball(s.m, 0, 0.11, s.own + s.up * 8.5);
    s.m.lastTouch = s.foes[9]!;
    s.m.carrier = s.g;
    s.m.possession = 0;
    s.guard.update(1 / 120);
    s.h.take(s.g);
    s.m.play.pass = null;
    expect(s.guard.pickUp()).toBe(true);
    expect(s.g.holding).toBe(true);
  });
});

describe('how much a pass is helped', () => {
  /** A team-mate 18 m ahead and a little to the side; the stick points straight up the pitch. Where does the ball go? */
  const play = (level: 'assisted' | 'semi' | 'manual', hold: number, x = 4) => {
    const s = scene();
    Object.assign(s.m.options.help, { ground: level });
    const p = s.mates[7]!;
    const q = s.mates[8]!;
    p.place(0, 60, s.up > 0 ? 0 : Math.PI);
    q.place(x, 60 + s.up * 18, 0);
    ball(s.m, 0, 0.11, 60 + s.up * 0.45);
    s.m.carrier = s.m.lastTouch = p;
    s.m.possession = 0;
    s.h.take(p);
    s.m.brains[0].update = () => undefined;
    s.pad.stick(0, s.up).tap('cross', hold).run(0.5, () => !!s.m.play.pass);
    s.pad.run(1 / 120);
    const v = s.m.world.ballVel;
    return { yaw: Math.atan2(v.x, v.z * s.up), speed: Math.hypot(v.x, v.z), to: s.m.play.pass?.to, q };
  };
  it('assisted finds the player, semi leans that way, manual goes where the stick points', () => {
    const at = Math.atan2(4, 18);
    const a = play('assisted', 0.25);
    const b = play('semi', 0.25);
    const c = play('manual', 0.25);
    expect(a.to).toBe(a.q);
    expect(b.to).toBe(b.q);
    expect(a.yaw).toBeGreaterThan(at * 0.75);
    expect(b.yaw).toBeGreaterThan(at * 0.3);
    expect(b.yaw).toBeLessThan(a.yaw);
    expect(Math.abs(c.yaw)).toBeLessThan(at * 0.3);
  });
  it('the hold sets the weight: little with full help, more with half, most with none', () => {
    const range = (l: 'assisted' | 'semi' | 'manual') => play(l, 0.5).speed - play(l, 0.06).speed;
    const [a, b, c] = [range('assisted'), range('semi'), range('manual')];
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(c).toBeGreaterThan(4);
  });
  it('semi does not reach for somebody far from the stick', () => {
    expect(play('semi', 0.25, 16).yaw).toBeLessThan(0.15);
  });
});

describe('the one who gets the pass', () => {
  /** A pass is on its way along z to a player who stands beside its line. */
  const coming = (receive: 'full' | 'light' | 'none', speed = 11) => {
    const s = scene();
    s.m.options.help.receive = receive;
    const p = s.mates[7]!;
    const q = s.mates[8]!;
    p.place(0, 70, 0);
    q.place(1.5, 70 - s.up * -16, 0);
    ball(s.m, 0, 0.11, 70, 0, 0, s.up * speed);
    s.m.carrier = null;
    s.m.lastTouch = p;
    s.m.possession = 0;
    s.m.play.pass = { by: p, to: q, team: 0, type: 'pass', t: s.m.time, x: 0, z: q.z } as unknown as NonNullable<typeof s.m.play.pass>;
    s.m.brains[0].update = () => undefined;
    s.h.take(q);
    return { ...s, q };
  };
  it('meets it alone while the stick rests, and only if asked to', () => {
    const a = coming('light');
    a.pad.run(2, () => a.m.carrier === a.q);
    expect(a.m.carrier).toBe(a.q);
    const b = coming('none');
    const { x, z } = b.q;
    b.pad.run(0.6);
    expect(Math.hypot(b.q.x - x, b.q.z - z)).toBeLessThan(0.3);
  });
  it('the stick chooses where: further on, or coming back for it', () => {
    const met = (dz: number) => {
      const s = coming('light', 15);
      s.pad.stick(0, dz * s.up).run(2.5, () => s.m.carrier === s.q);
      expect(s.m.carrier).toBe(s.q);
      return Math.abs(s.q.z - 70);
    };
    expect(met(1)).toBeGreaterThan(met(-1) + 2);
  });
  it('is never moved against the stick', () => {
    for (const [x, dz] of [[1, 0], [-1, 0], [0, 1], [0.7, 0.7]] as const) {
      const s = coming('light');
      s.pad.stick(x, dz * s.up);
      let worst = 9;
      s.pad.run(1, () => ((worst = Math.min(worst, s.q.wish > 0.05 ? s.q.wx * x + s.q.wz * dz * s.up : 9)), s.m.carrier === s.q));
      expect(worst).toBeGreaterThan(-0.01);
    }
  });
  it('lets it run with R1', () => {
    const s = coming('light');
    s.q.place(0, s.q.z, 0);
    s.pad.run(0.1).down('r1').run(3.4);
    expect(s.m.carrier).not.toBe(s.q);
    expect((s.m.ball.z - s.q.z) * s.up).toBeGreaterThan(0);
  });
});

describe('one player only', () => {
  it('L3 and R3 lock and unlock, and the pass button then asks for the ball', () => {
    const s = scene();
    const me = s.mates[9]!;
    const q = s.mates[6]!;
    me.place(8, 60 + s.up * 14, 0);
    q.place(0, 60, s.up > 0 ? 0 : Math.PI);
    ball(s.m, 0, 0.11, 60 + s.up * 0.45);
    s.m.carrier = s.m.lastTouch = q;
    s.m.possession = 0;
    s.h.take(me);
    s.pad.down('l3', 'r3').run(0.05).up('l3', 'r3').run(0.2);
    expect(s.h.locked).toBe(true);
    expect(s.h.player).toBe(me);
    s.m.brains[0].update = () => undefined;
    let to: Footballer | null = null;
    s.pad.tap('cross').run(1.2, () => !!(to = s.m.play.pass?.to ?? null));
    expect(to).toBe(me);
    s.pad.down('l3', 'r3').run(0.05).up('l3', 'r3');
    expect(s.h.locked).toBe(false);
  });
  it('L1 sends a runner and the right stick says where to', () => {
    const s = scene();
    const p = s.mates[6]!;
    const q = s.mates[9]!;
    p.place(0, 60, s.up > 0 ? 0 : Math.PI);
    q.place(3, 60 + s.up * 12, 0);
    ball(s.m, 0, 0.11, 60 + s.up * 0.45);
    s.m.carrier = s.m.lastTouch = p;
    s.m.possession = 0;
    s.h.take(p);
    s.pad.stick(0, s.up).tap('l1').stick(0, 0).right(-1, 0).run(0.2).right(0, 0).run(1);
    expect(q.x).toBeLessThan(-1);
    expect(Math.abs(q.x)).toBeLessThan(PITCH.halfWidth);
  });
});
