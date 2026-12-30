import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import type { Button, FootballInput } from '../../src/football/human';
import { RIGS } from '../../tests/unit/support';
/** The shooting drill with a scripted person: run at goal, shoot from a distance with a hold and a side. */
export async function main() {
  await initPhysics();
  const w = new PhysicsWorld();
  for (const [from, hold, side] of [[9, 0.25, 1], [13, 0.4, 1], [13, 0.4, 0], [18, 0.5, 1], [24, 0.65, 1], [13, 0.9, 1]] as const) {
    let shots = 0, goals = 0, saves = 0, wide = 0;
    for (let k = 0; k < 40; k++) {
      const m = new FootballMatch(defaultFootball({ players: [0, null], drill: 'shooting', level: 'professional', seed: 500 + k }), w, RIGS);
      let done = '';
      let pressed = -1;
      m.events.on('kick', (q) => { if (q.type === 'shot') shots++; });
      m.events.on('contact', (c) => { if (c.kind === 'net' && !done && Math.abs(m.ball.x) < 3.7 && m.ball.y < 2.5) done = 'goal'; });
      m.events.on('save', () => (done ||= 'save'));
      m.begin();
      const held = new Set<Button>();
      const keep = m.keeperOf(1);
      for (let i = 0; i < 120 * 9 && !done; i++) {
        const p = m.humans[0]!.player;
        const edges: { button: Button; down: boolean }[] = [];
        const d = Math.hypot(p.x, p.z);
        let mx = -p.x, mz = -p.z;
        if (pressed < 0 && d < from) { pressed = i; held.add('circle'); edges.push({ button: 'circle', down: true }); }
        if (pressed >= 0) { const a = side ? (keep.x > 0 ? -1 : 1) : 0; mx = a * 3 - p.x; mz = -p.z; if (side) { mx = a * 0.75; mz = -0.65; } if (i === pressed + Math.round(hold * 120)) { held.delete('circle'); edges.push({ button: 'circle', down: false }); } if (i > pressed + 330) break; }
        const l = Math.hypot(mx, mz) || 1;
        const input: FootballInput = { mx: mx / l, mz: mz / l, rx: 0, rz: 0, held, edges };
        m.tick([input, { mx: 0, mz: 0, rx: 0, rz: 0, held: new Set(), edges: [] }]);
        if (pressed >= 0 && m.stats[0].goals) done = 'goal';
      }
      if (done === 'goal') goals++; else if (done === 'save') saves++; else wide++;
    }
    console.log(`from ${from} m, hold ${hold}, ${side ? 'corner' : 'centre'}: ${shots} shots, ${goals} goals, ${saves} saves, ${wide} other`);
  }
}
