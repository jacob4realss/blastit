import { Vector3 } from 'three';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { type Button, type FootballInput } from '../../src/football/human';
import { RIGS } from '../../tests/unit/support';
/** One person runs with the ball alone: how far it leaves the body, how often it is touched, with which foot and when in the stride. */
export async function main(_argv: string[]) {
  await initPhysics();
  const w = new PhysicsWorld();
  const cases: [string, number, Button[]][] = [['walk', 0.3, []], ['jog', 0.62, []], ['run', 1, []], ['sprint', 1, ['r2']], ['close', 1, ['r1']]];
  for (const [name, stick, keys] of cases) {
    const m = new FootballMatch(defaultFootball({ players: [0, null], drill: 'free', seed: 3 }), w, RIGS);
    m.begin();
    const held = new Set(keys);
    const p = m.humans[0]!.player;
    for (const q of m.teams[1]) q.out = true;
    const input = (mx: number, mz: number): FootballInput => ({ mx, mz, rx: 0, rz: 0, held, edges: [] });
    const idle: FootballInput = { mx: 0, mz: 0, rx: 0, rz: 0, held: new Set(), edges: [] };
    let peaks: number[] = [];
    let peak = 0;
    let gaps: number[] = [];
    let last = 0;
    let feet = '';
    let phase: number[] = [];
    let lost = 0;
    let v = 0, n = 0;
    m.events.on('kick', (k) => {
      if (k.by !== p || k.type !== 'touch') return;
      if (last) peaks.push(peak), gaps.push(m.time - last);
      last = m.time;
      peak = 0;
      feet += p.touch.foot;
      phase.push(p.stride);
    });
    const reset = (z: number) => {
      p.place(0, z, Math.PI);
      m.world.resetBall(new Vector3(0, 0.11, z - 0.5));
      m.world.launch(new Vector3(), new Vector3());
      m.carrier = p;
      last = 0;
    };
    for (let trial = 0; trial < 6; trial++) {
      reset(100);
      for (let i = 0; i < 120 * 9 && p.z > 8; i++) {
        m.tick([input(0, -stick), idle]);
        const d = Math.hypot(m.ball.x - p.x, m.ball.z - p.z);
        peak = Math.max(peak, d);
        if (m.carrier !== p) { lost++; break; }
        v += p.speed; n++;
      }
    }
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const q = (a: number[], k: number) => [...a].sort((x, y) => x - y)[Math.floor(a.length * k)] ?? 0;
    const alt = [...feet].filter((f, i) => i && f !== feet[i - 1]).length / Math.max(1, feet.length - 1);
    console.log(`${name.padEnd(7)} ${(v / n).toFixed(1)} m/s  furthest ${mean(peaks).toFixed(2)} m (${q(peaks, 0.1).toFixed(2)}..${q(peaks, 0.9).toFixed(2)})  every ${mean(gaps).toFixed(2)} s  other foot ${(alt * 100).toFixed(0)}%  lost ${lost}/6`);

    // Changes of direction at this pace: how long until the body, and the ball, go the new way.
    const turns: string[] = [];
    for (const deg of [45, 90, 135, 180]) {
      let body = 0, ball = 0, away = 0, k = 0;
      for (let trial = 0; trial < 6; trial++) {
        reset(70);
        for (let i = 0; i < 200 + trial * 17; i++) m.tick([input(0, -stick), idle]);
        const a = (deg * Math.PI) / 180;
        const dx = Math.sin(a), dz = -Math.cos(a);
        let tb = 0, tp = 0;
        for (let i = 0; i < 300 && !(tb && tp); i++) {
          m.tick([input(dx * stick, dz * stick), idle]);
          const bv = m.world.ballVel;
          if (!tp && (p.vx * dx + p.vz * dz) > 0.85 * p.speed && p.speed > 1) tp = i / 120;
          if (!tb && (bv.x * dx + bv.z * dz) > 0.85 * Math.hypot(bv.x, bv.z) && Math.hypot(bv.x, bv.z) > 1) tb = i / 120;
          away = Math.max(away, Math.hypot(m.ball.x - p.x, m.ball.z - p.z));
        }
        if (m.carrier === p && tb && tp) (body += tp), (ball += tb), k++;
      }
      turns.push(`${deg}°: body ${(body / k).toFixed(2)} ball ${(ball / k).toFixed(2)} away ${away.toFixed(1)} kept ${k}/6`);
    }
    console.log('        ' + turns.join('  '));
  }
}
