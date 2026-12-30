import { writeFileSync } from 'node:fs';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { idleFootball } from '../../src/football/human';
import { RIGS } from '../../tests/unit/support';
/** Play seen from above, one picture every step seconds: strip.ts <seed> <from> <step> <out.svg> */
export async function main(argv: string[]) {
  await initPhysics();
  const [seed, from, step, out] = [Number(argv[0] ?? 1), Number(argv[1] ?? 10), Number(argv[2] ?? 0.5), argv[3] ?? 'strip.svg'];
  const w = new PhysicsWorld();
  const m = new FootballMatch(defaultFootball({ players: [null, null], seed }), w, RIGS);
  m.begin();
  const cells: string[] = [];
  const cols = 5, W = 330, H = 220;
  let next = from;
  while (cells.length < 20 && m.state !== 'MATCH_STATISTICS') {
    m.tick([idleFootball(), idleFootball()]);
    if (m.time < next) continue;
    next += step;
    const px = (z: number) => 7 + z * 3, py = (x: number) => 8 + (x + 34) * 3;
    const i = cells.length;
    const dots = m.all.filter((p) => !p.out).map((p) => `<circle cx="${px(p.z)}" cy="${py(p.x)}" r="4" fill="${p.team ? '#35f' : '#2c2'}" stroke="${m.carrier === p ? '#fff' : p.run > 0 ? '#ff0' : '#000'}"/><line x1="${px(p.z)}" y1="${py(p.x)}" x2="${px(p.z + p.vz)}" y2="${py(p.x + p.vx)}" stroke="#fff" stroke-width=".7"/><text x="${px(p.z)}" y="${py(p.x) + 2.5}" font-size="6" text-anchor="middle" fill="#fff">${p.slot.role}</text>`).join('');
    cells.push(`<g transform="translate(${(i % cols) * W},${Math.floor(i / cols) * H})"><rect x="7" y="8" width="315" height="204" fill="#153" stroke="#9b9"/><path d="M164.500 8V212M7 49.500h49.500v121H7M322 49.500h-49.500v121H322" fill="none" stroke="#7a7"/>${dots}<circle cx="${px(m.ball.z)}" cy="${py(m.ball.x)}" r="${2.2 + m.ball.y * 0.4}" fill="#fd0" stroke="#000" stroke-width=".5"/><text x="10" y="18" font-size="8" fill="#fff">${m.clock.text} ${m.state} ${m.play.pass?.type ?? ''}</text></g>`);
  }
  writeFileSync(out, `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * W}" height="${4 * H}" style="background:#000">${cells.join('')}</svg>`);
}
