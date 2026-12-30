import { Vector3 } from 'three';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { type Button, type FootballInput, idleFootball } from '../../src/football/human';
import { Rng } from '../../src/utils/rng';
import { RIGS } from '../../tests/unit/support';
/**
 * One person runs clear at another person's goalkeeper, the nearest defender six metres behind, and shoots from about ten metres
 * past the side where the keeper is not. When the keeper comes, one attacker in four each shoots at once, chips, goes round, or notices too late. How it ends for every way of using the goalkeeper. `node tools/sim/run.mjs tools/sim/keeper.ts 60 [way]`; add `trace` for one line per attack.
 */
const WAYS = ['nothing', 'out', 'late', 'tooEarly', 'contain', 'centre', 'steered', 'steeredAlone'] as const;
type Way = (typeof WAYS)[number];
const ANSWERS = ['late', 'early', 'chip', 'round'] as const;
export async function main(argv: string[]) {
  await initPhysics();
  const n = Number(argv[0] ?? 60);
  const only = argv.filter((a): a is Way => (WAYS as readonly string[]).includes(a));
  const w = new PhysicsWorld();
  for (const way of only.length ? only : WAYS) {
    const sum: Record<string, number> = {};
    const by: Record<string, number> = {};
    for (let k = 0; k < n; k++) {
      const m = new FootballMatch(defaultFootball({ players: [0, 1], level: 'professional', seed: 300 + k, drill: 'none' }), w, RIGS);
      m.options.help.saves = way === 'steeredAlone' ? 'manual' : 'assisted';
      const rng = new Rng(900 + k);
      m.begin();
      const held = new Set<Button>();
      let edges: { button: Button; down: boolean }[] = [];
      const set = (b: Button, v: boolean) => {
        if (v === held.has(b)) return;
        if (v) held.add(b);
        else held.delete(b);
        edges.push({ button: b, down: v });
      };
      const foe = { held: new Set<Button>(), edges: [] as { button: Button; down: boolean }[], x: 0, z: 0 };
      const send = (i: Partial<FootballInput> = {}) => {
        m.tick([{ ...idleFootball(), held, edges, ...i }, { ...idleFootball(), mx: foe.x, mz: foe.z, held: foe.held, edges: foe.edges }]);
        edges = [];
        foe.edges = [];
      };
      set('cross', true);
      send();
      set('cross', false);
      for (let i = 0; i < 1200 && !m.live; i++) send();
      const own = m.zAt(0, 0);
      const up = own === 0 ? 1 : -1;
      m.all.forEach((p, i) => p.place(i % 2 ? -30 : 30, own + up * (62 + (i % 9) * 3), 0));
      const g = m.keeperOf(0);
      g.place(0, own + up * 2, up > 0 ? 0 : Math.PI);
      const a = m.teams[1][9]!;
      const x = rng.range(-9, 9);
      a.place(x, own + up * 27, up > 0 ? Math.PI : 0);
      a.vz = -up * 5;
      const d = m.teams[0][4]!;
      d.place(x + 1, own + up * 33, up > 0 ? Math.PI : 0);
      m.play.pass = m.play.shot = m.play.struck = null;
      m.carrier = null;
      m.world.resetBall(new Vector3(x, 0.11, own + up * 26.3));
      m.world.launch(new Vector3(0, 0, -up * 5), new Vector3());
      m.possession = 1;
      m.lastTouch = a;
      m.humans[0]!.take(d);
      m.humans[1]!.take(a);
      const from = rng.range(13, 18);
      let hold = 0;
      let saidT = 0;
      let side = 0;
      let end = '';
      let shot = 0;
      let saw = 0;
      let at = 'no shot';
      m.events.on('kick', (q) => q.by === a && (q.type === 'shot' || q.type === 'chip') && ((shot = m.time), (at = `${q.type} ${q.speed.toFixed(0)} m/s from ${Math.abs(q.z - own).toFixed(0)} m, keeper ${Math.abs(g.z - own).toFixed(1)} out ${(g.x - q.x).toFixed(1)} across moving ${g.speed.toFixed(1)}`)));
      m.events.on('state', (q) => q !== 'ADVANTAGE' && q !== 'PLAYING' && (end ||= q === 'GOAL_CONFIRMATION' ? 'goal' : 'dead'));
      const launch = g.start.bind(g);
      g.start = (kind, dur, t, yaw, more) => (kind === 'dive' && (at += `; ${more?.style} after ${(m.time - shot).toFixed(2)} s to ${(m.guards[0].dive!.tx - g.x).toFixed(1)},${m.guards[0].dive!.ty.toFixed(1)}`), launch(kind, dur, t, yaw, more));
      const carries = () => m.carrier === a;
      const t0 = m.time;
      while (!end && m.time - t0 < 7) {
        const dist = Math.hypot(m.ball.x, m.ball.z - own);
        // The attacker: a full run at goal, a glance at the keeper, a shot into the other side. Reacts a fifth of a second late like anybody.
        const aim = (g.x > a.x * 0.35 ? -1 : 1) * 3.2;
        const gap = Math.hypot(g.x - a.x, g.z - a.z);
        const plan = ANSWERS[k % 4]!;
        // Coming, not just standing off the line.
        const comes = (g.vx * (a.x - g.x) + g.vz * (a.z - g.z)) / (gap || 1) > 3.5 && dist < 24;
        const seen = comes ? (saidT ||= m.time) && m.time - saidT > 0.2 : false;
        const round = seen && plan === 'round' && gap < 6.5;
        if (round) side ||= Math.sign(a.x - g.x) || 1;
        const ax = (hold ? aim : side ? a.x + side * 5 : 0) - a.x;
        const az = (own - a.z) * (side && gap < 6 ? 0.45 : 1);
        const al = Math.hypot(ax, az) || 1;
        foe.x = ax / al;
        foe.z = az / al;
        const now = seen && gap < 14 && (plan === 'early' || plan === 'chip');
        if (!hold && carries() && ((dist < from && !side) || (side && (a.z - g.z) * up < 0.5) || now || (gap < 3.6 && plan === 'late'))) {
          hold = m.time;
          if (now && plan === 'chip') foe.held.add('l1'), foe.edges.push({ button: 'l1', down: true });
          foe.held.add('circle');
          foe.edges.push({ button: 'circle', down: true });
        }
        if (hold && m.time - hold > (now && plan === 'early' ? 0.16 : 0.24) && foe.held.has('circle')) foe.held.delete('circle'), foe.edges.push({ button: 'circle', down: false });
        if (!hold) foe.held.add('r2');
        else foe.held.delete('r2');
        const i: Partial<FootballInput> = {};
        if (m.live && (m.possession as number) === 1) {
          if (way === 'out') set('triangle', dist < 17 || held.has('triangle'));
          else if (way === 'late') set('triangle', dist < 10.5);
          else if (way === 'tooEarly') set('triangle', true);
          else if (way === 'contain') {
            const t = m.time - t0;
            set('triangle', t < 0.06 || t > 0.14);
          } else if (way === 'centre') {
            const t = m.time - t0;
            set('triangle', t < 0.06 || (t > 0.14 && t < 0.2));
          } else if (way.startsWith('steered')) {
            const t = m.time - t0;
            set('pad', t > 0.05 && t < 0.15);
            // Walks out along the line to the ball, and dives when a shot has been seen for a fifth of a second.
            const far = Math.min(5.5, dist * 0.3);
            const tx = (m.ball.x / dist) * far;
            const tz = own + ((m.ball.z - own) / dist) * far;
            const l = Math.hypot(tx - g.x, tz - g.z);
            if (l > 0.3) (i.mx = ((tx - g.x) / l) * Math.min(1, l)), (i.mz = ((tz - g.z) / l) * Math.min(1, l));
            if (shot && !saw && m.time - shot > 0.2) {
              saw = m.time;
              const v = m.world.ballVel;
              const to = m.ball.x + (v.x * (g.z - m.ball.z)) / (v.z || 1);
              if (Math.abs(to - g.x) > 0.5) i.rx = Math.sign(to - g.x);
            }
            set('square', !shot && Math.hypot(m.ball.x - g.x, m.ball.z - g.z) < 1.7);
          }
        }
        send(i);
        if (g.holding) end ||= 'held';
        else if (m.carrier === g) end ||= 'won';
        else if ((m.possession as number) === 0 && m.carrier) end ||= 'won';
        else if (shot && m.time - shot > 1.6) end ||= 'saved, loose';
      }
      if (end === 'dead') end = m.restart?.kind === 'corner' ? 'corner' : m.restart?.kind === 'goalKick' ? 'wide' : (m.restart?.kind ?? 'other');
      sum[end || 'still going'] = (sum[end || 'still going'] ?? 0) + 1;
      const how = ANSWERS[k % 4]!;
      by[how] = (by[how] ?? 0) + +(end === 'goal');
      if (argv.includes('trace')) console.log(way, how, k, end || 'still going', (m.time - t0).toFixed(1), at);
    }
    console.log(way.padEnd(13), `goals ${String(Math.round(((sum.goal ?? 0) / n) * 100)).padStart(3)} %`, JSON.stringify(sum), way === 'nothing' ? '' : `goals by answer, of ${n / 4}: ${JSON.stringify(by)}`);
  }
}
