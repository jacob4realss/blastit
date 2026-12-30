import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch, type FootballState } from '../../src/football/match';
import { idleFootball } from '../../src/football/human';
import type { Level } from '../../src/football/config';
import { RIGS } from '../../tests/unit/support';
/** Watched matches, computer against computer: results, statistics and anything that looks broken. */
export async function main(argv: string[]) {
  await initPhysics();
  const n = Number(argv[0] ?? 4);
  const level = (argv[1] ?? 'professional') as Level;
  const seed = Number(argv[2] ?? 1);
  const w = new PhysicsWorld();
  const sum: Record<string, number> = {};
  const add = (k: string, v: number) => (sum[k] = (sum[k] ?? 0) + v);
  const t0 = performance.now();
  let ticks = 0;
  for (let i = 0; i < n; i++) {
    const m = new FootballMatch(defaultFootball({ players: [null, null], level, seed: seed + i, first: (i % 2) as 0 | 1 }), w, RIGS);
    const seen: Partial<Record<FootballState, number>> = {};
    m.events.on('state', (s) => (seen[s] = (seen[s] ?? 0) + 1));
    m.events.on('foul', () => add('foulEvents', 1));
    const still = new Map(m.all.map((p) => [p, 0]));
    let worstStill = 0;
    let stuck = 0;
    let worstStuck = 0;
    let crowd = 0;
    let live = 0;
    let bx = 0, bz = 0;
    let runs = 0, controls = 0;
    m.events.on('kick', (k) => { if (k.type === 'touch') runs++; else if (k.type === 'control') controls++; });
    const kinds: Record<string, [number, number]> = {};
    let zone = [0, 0, 0, 0, 0];
    let speedSum = 0, sprinting = 0, samples = 0, runners = 0;
    const take = m.play.take.bind(m.play);
    m.play.take = (p, f) => { const q = m.play.pass; if (q) { const e = (kinds[q.type] ??= [0, 0]); e[0]++; if (argv.includes('through') && q.type === 'loftedThrough') console.log('  >', m.clock.text, 'by', q.by.slot.role, 'to', q.to?.slot.role, q.to === p ? 'OK' : `${p.team === q.team ? 'mate' : 'opp'} ${p.slot.role}`, `aim ${m.ahead(q.team, q.z).toFixed(0)} got ${m.ahead(q.team, m.ball.z).toFixed(0)} line ${m.play.offsideLine(q.team).toFixed(0)} off ${q.to ? Math.hypot(q.to.x - m.ball.x, q.to.z - m.ball.z).toFixed(1) : ''} t ${(m.time - q.t).toFixed(1)}`); if (q.team === p.team) e[1]++; } take(p, f); };
    m.begin();
    const trace = argv.includes('trace');
    if (trace) m.events.on('state', (s) => console.log(m.clock.text, s, m.restart?.kind ?? '', m.restart ? `${m.restart.x.toFixed(0)},${m.restart.z.toFixed(0)} for ${m.restart.team}` : ''));
    if (trace) m.events.on('kick', (k) => k.type !== 'touch' && console.log(m.clock.text, k.by.team, k.by.info.name, k.by.slot.role, k.type, k.speed.toFixed(1), `at ${k.x.toFixed(0)},${k.z.toFixed(0)}`));
    if (trace) m.events.on('save', (k) => console.log(m.clock.text, 'SAVE', k.kind, k.speed.toFixed(1)));
    while (m.state !== 'MATCH_STATISTICS' && m.time < 900) {
      m.tick([idleFootball(), idleFootball()]);
      ticks++;
      if (Math.floor(m.time * 120) % 12 === 0 && m.live) {
        live++;
        let near = 0;
        if (m.possession !== null) zone[Math.min(4, Math.floor(m.ahead(m.possession, m.ball.z) / 21))]!++;
        for (const p of m.all) { speedSum += p.speed; samples++; if (p.speed > 6.8) sprinting++; if (p.run > 0) runners++; }
        for (const p of m.all) {
          if (p.out) continue;
          if (Math.abs(p.x) > 37.5 || p.z < -4 || p.z > 109 || !Number.isFinite(p.x)) add('outOfPitch', 1);
          if (p.speed < 0.15 && !p.keeper) still.set(p, still.get(p)! + 0.1);
          else still.set(p, 0);
          worstStill = Math.max(worstStill, still.get(p)!);
          if (!p.keeper && Math.hypot(p.x - m.ball.x, p.z - m.ball.z) < 4) near++;
        }
        crowd += near;
        if (Math.hypot(m.ball.x - bx, m.ball.z - bz) < 0.6) worstStuck = Math.max(worstStuck, (stuck += 0.1));
        else (stuck = 0), (bx = m.ball.x), (bz = m.ball.z);
      }
    }
    const [a, b] = m.stats;
    if (argv.includes('why')) console.log(JSON.stringify((globalThis as any).WHY));
    const line = (s: typeof a) => `${s.goals}g ${s.shots}sh ${s.onTarget}on ${s.blocked}bl ${s.passes}p ${Math.round((100 * s.completed) / Math.max(1, s.passes))}% tk${s.tackles} int${s.interceptions} sv${s.saves} c${s.corners} off${s.offsides} f${s.fouls} y${s.yellows} r${s.reds}`;
    console.log(`#${seed + i} ${a.goals}-${b.goals} real ${m.time.toFixed(0)}s | ${line(a)} | ${line(b)} | poss ${Math.round((100 * a.possession) / (a.possession + b.possession))}% still ${worstStill.toFixed(1)} stuck ${worstStuck.toFixed(1)} crowd ${(crowd / live).toFixed(1)} touch ${runs} ctl ${controls} | ${m.goals.map((g) => `${g.time} ${g.scorer.info.name}${g.own ? '(og)' : ''}${g.assist ? '+' + g.assist.info.name : ''}`).join(', ')}`);
    if (argv.includes('more')) console.log('  ', Object.entries(kinds).map(([k, [a, b]]) => `${k} ${b}/${a}`).join(' '), '| fifths', zone.map((z) => Math.round((100 * z) / live)).join(' '), `| mean speed ${(speedSum / samples).toFixed(2)} sprinting ${((100 * sprinting) / samples).toFixed(1)}% runners ${(runners / live).toFixed(2)}`);
    for (const s of m.stats) for (const [k, v] of Object.entries(s)) add(k, v);
    for (const [k, v] of Object.entries(seen)) add('#' + k, v!);
    add('km', m.all.reduce((s, p) => s + p.tally.distance, 0) / 22000);
    add('stamina', m.all.reduce((s, p) => s + p.stamina, 0) / 22);
  }
  console.log(`per match: ${Object.entries(sum).map(([k, v]) => `${k} ${(v / n).toFixed(2)}`).join('  ')}`);
  console.log(`${((performance.now() - t0) / ticks).toFixed(3)} ms per tick`);
}
