import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { idleFootball } from '../../src/football/human';
import { RIGS } from '../../tests/unit/support';
/** How attacks that reach the last 30 metres end: args are matches and first seed. */
export async function main(argv: string[]) {
  await initPhysics();
  const w = new PhysicsWorld();
  const n = Number(argv[0] ?? 4);
  const ends: Record<string, number> = {};
  const add = (k: string) => (ends[k] = (ends[k] ?? 0) + 1);
  for (let i = 0; i < n; i++) {
    const m = new FootballMatch(defaultFootball({ players: [null, null], level: 'professional', seed: Number(argv[1] ?? 1) + i }), w, RIGS);
    let on: 0 | 1 | null = null;
    let last = '';
    const end = (why: string) => { if (on !== null) add(why); on = null; };
    m.events.on('kick', (k) => { if (k.type !== 'touch' && k.type !== 'control') last = k.type; if (['shot', 'finesse', 'powerShot', 'chip'].includes(k.type)) end('SHOT ' + (m.ahead(k.by.team, k.z) > 88.5 ? 'inside' : 'outside')); });
    m.events.on('tackle', (t) => t.won && on !== null && t.by.team !== on && end('tackled'));
    m.events.on('foul', () => end('foul'));
    m.events.on('offside', () => end('offside'));
    m.begin();
    while (m.state !== 'MATCH_STATISTICS') {
      m.tick([idleFootball(), idleFootball()]);
      if (m.state === 'BALL_OUT_OF_PLAY') end('out after ' + last);
      if (!m.live) continue;
      const c = m.carrier;
      if (on !== null && c && c.team !== on) end('lost: ' + last);
      if (on !== null && m.ahead(on, m.ball.z) < 62) end('went back');
      if (on === null && c && m.ahead(c.team, m.ball.z) > 75) { on = c.team; last = 'dribble'; add('ATTACKS'); }
    }
  }
  console.log(Object.entries(ends).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${(v / n).toFixed(2)} ${k}`).join('\n'));
}
