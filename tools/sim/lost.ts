import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { idleFootball } from '../../src/football/human';
import type { Level } from '../../src/football/config';
import { RIGS } from '../../tests/unit/support';
/** How attacks end, computer against computer: `node tools/sim/run.mjs tools/sim/lost.ts 6 professional`. */
export async function main(argv: string[]) {
  await initPhysics();
  const n = Number(argv[0] ?? 4);
  const w = new PhysicsWorld();
  const why: Record<string, number> = {};
  const add = (k: string, v = 1) => (why[k] = (why[k] ?? 0) + v);
  let spells = 0, time = 0, gained = 0, best = 0, shots = 0;
  const kick: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const m = new FootballMatch(defaultFootball({ players: [null, null], level: (argv[1] ?? 'professional') as Level, seed: 100 + Number(argv[2] ?? 0) + i }), w, RIGS);
    m.begin();
    let team = m.possession, t0 = 0, a0 = 0, top = 0, tackled = -9, last: string = '', shot = false;
    m.events.on('tackle', (e) => e.won && (tackled = m.time));
    m.events.on('kick', (k) => { if (k.type !== 'touch') { last = k.type; kick[k.type] = (kick[k.type] ?? 0) + 1; } else last = 'touch'; if (['shot', 'finesse', 'chip', 'powerShot'].includes(k.type)) (shot = true), shots++; });
    let before = '';
    while (m.state !== 'MATCH_STATISTICS' && m.time < 900) {
      before = last;
      const p = m.play.pass;
      m.tick([idleFootball(), idleFootball()]);
      if (m.possession !== null && m.live) top = Math.max(top, m.ahead(m.possession, m.ball.z));
      if (m.possession !== team || (m.state === 'BALL_OUT_OF_PLAY' && team !== null)) {
        if (team !== null) {
          spells++;
          time += m.time - t0;
          gained += top - a0;
          best += top;
          add(shot ? 'after a shot' : m.state === 'BALL_OUT_OF_PLAY' ? `out: ${m.restart?.kind}` : m.time - tackled < 0.3 ? 'tackle' : p ? `cut out: ${p.type}` : `lost it: ${before}`);
        }
        team = m.state === 'BALL_OUT_OF_PLAY' ? null : m.possession;
        shot = false;
        t0 = m.time;
        a0 = team === null ? 0 : m.ahead(team, m.ball.z);
        top = a0;
      }
    }
  }
  console.log(`${(spells / n).toFixed(1)} spells a match, ${(time / spells).toFixed(1)} s each, +${(gained / spells).toFixed(1)} m, furthest ${(best / spells).toFixed(0)} m, ${(shots / n).toFixed(1)} shots`);
  console.log(Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(' | '));
  console.log(Object.entries(kick).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(' '));
}
