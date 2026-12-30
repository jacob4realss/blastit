import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { type FootballInput, BUTTONS, type Button } from '../../src/football/human';
import { Rng } from '../../src/utils/rng';
import { RIGS } from '../../tests/unit/support';
/** A match with scripted people: `idle` never touches the pad, `mash` presses anything, `play` heads for goal, passes and shoots. */
export async function main(argv: string[]) {
  await initPhysics();
  const how = argv[0] ?? 'play';
  const n = Number(argv[1] ?? 2);
  const two = argv.includes('two');
  const w = new PhysicsWorld();
  for (let k = 0; k < n; k++) {
    const m = new FootballMatch(defaultFootball({ players: two ? [0, 1] : [(k % 2) as 0 | 1, null], level: 'semiPro', seed: 70 + k, intro: false, replays: false }), w, RIGS);
    const rng = new Rng(k + 5);
    const held = [new Set<Button>(), new Set<Button>()];
    const seen: Record<string, number> = {};
    const skills: Record<string, number> = {};
    m.events.on('state', (s) => (seen[s] = (seen[s] ?? 0) + 1));
    m.events.on('kick', (q) => m.controlled(q.by) && (skills[q.type] = (skills[q.type] ?? 0) + 1));
    if (argv.includes('passes')) {
      const take = m.play.take.bind(m.play);
      m.play.take = (p, f) => { const q = m.play.pass; if (q && m.human(q.team)) console.log(m.clock.text, q.type, q.by.info.name, '>', q.to?.info.name ?? '-', 'taken by', p.team === q.team ? (p === q.to ? 'him' : 'mate') : 'opponent', p.info.name, `${Math.hypot(q.by.x - m.ball.x, q.by.z - m.ball.z).toFixed(0)} m, ${(m.time - q.t).toFixed(1)} s, aimed ${Math.hypot(q.x - m.ball.x, q.z - m.ball.z).toFixed(1)} off`); take(p, f); };
      m.events.on('whistle', () => console.log(m.clock.text, 'whistle', m.restart?.kind, m.restart?.team));
    }
    m.begin();
    let ticks = 0;
    const stick = [{ x: 0, z: 0 }, { x: 0, z: 0 }];
    const person = (i: 0 | 1): FootballInput => {
      const h = m.humans[i];
      const edges: { button: Button; down: boolean }[] = [];
      const set = (b: Button, v: boolean) => {
        if (v === held[i]!.has(b)) return;
        if (v) held[i]!.add(b); else held[i]!.delete(b);
        edges.push({ button: b, down: v });
      };
      if (!h || how === 'idle') return { mx: 0, mz: 0, rx: 0, rz: 0, held: held[i]!, edges };
      if (how === 'mash') {
        if (ticks % 30 === 0) { const a = rng.range(0, 6.3); stick[i] = { x: Math.cos(a), z: Math.sin(a) }; }
        if (rng.chance(0.06)) { const b = BUTTONS[Math.floor(rng.next() * BUTTONS.length)]!; set(b, !held[i]!.has(b)); }
        return { mx: stick[i]!.x, mz: stick[i]!.z, rx: ticks % 200 < 20 ? 1 : 0, rz: 0, held: held[i]!, edges };
      }
      const p = h.player;
      const gz = m.goalZ(h.team);
      let mate: typeof p | null = null;
      let mx = -p.x * 0.5, mz = gz - p.z;
      const d = Math.hypot(p.x, gz - p.z);
      if (h.attacking()) {
        set('r2', d > 25 && !m.setPiece);
        // The way a person looks up: the nearest open team-mate, forward if possible.
        const foes = m.active((1 - h.team) as 0 | 1);
        let best = -1e9;
        for (const q of m.active(h.team)) {
          if (q === p || q.keeper) continue;
          const qx = q.x - p.x, qz = q.z - p.z, len = Math.hypot(qx, qz);
          if (len < 5 || len > 32) continue;
          let open = 9;
          for (const f of foes) { const t = Math.max(0, Math.min(1, ((f.x - p.x) * qx + (f.z - p.z) * qz) / (len * len))); open = Math.min(open, Math.hypot(p.x + qx * t - f.x, p.z + qz * t - f.z)); }
          const s = Math.min(open, 4) * 3 + Math.sign(gz - 52.5) * qz * 0.18 - Math.abs(len - 14) * 0.1;
          if (s > best) { best = s; mate = q; }
        }
        if (mate && (m.setPiece || held[i]!.has('cross') || foes.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 5)) && d > 24) { mx = mate.x - p.x; mz = mate.z - p.z; }
        const near = m.active(m.humans[i]!.team === 0 ? 1 : 0).some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 3.5);
        if (m.setPiece) { set('cross', ticks % 200 > 150 && ticks % 200 < 175); set('circle', false); }
        else if (d < 24) { set('cross', false); set('circle', ticks % 70 < 42); }
        else { set('circle', false); set('cross', near && ticks % 60 < 24); }
      } else {
        const b = m.ball;
        mx = b.x + (0 - b.x) * 0.05 - p.x; mz = b.z - Math.sign(gz - 52.5) * 1.2 - p.z;
        set('r2', Math.hypot(mx, mz) > 4);
        set('circle', m.carrier !== null && Math.hypot(b.x - p.x, b.z - p.z) < 1.7 && ticks % 90 < 10);
        set('cross', false);
        set('l1', Math.hypot(b.x - p.x, b.z - p.z) > 18 && ticks % 80 < 8);
      }
      const l = Math.hypot(mx, mz) || 1;
      return { mx: mx / l, mz: mz / l, rx: 0, rz: 0, held: held[i]!, edges };
    };
    for (; ticks < 120 * 60 * 9 && m.state !== 'MATCH_STATISTICS'; ticks++) {
      m.tick([person(0), person(1)]);
      if (how === 'idle' && ticks % 1200 === 0 && ticks < 6000) console.log((ticks / 120).toFixed(0), m.state, m.clock.text, m.restart?.taker ? `${m.restart.taker.x.toFixed(2)},${m.restart.taker.z.toFixed(2)}` : '');
      if (![m.ball.x, m.ball.z, ...m.all.flatMap((p) => [p.x, p.z])].every(Number.isFinite)) throw new Error('not finite at ' + m.clock.text);
    }
    const h = m.humans[0]!.team;
    const [a, b] = [m.stats[h], m.stats[1 - h]!];
    console.log(how, 'state', m.state, `${(ticks / 120).toFixed(0)} s`, `person ${a.goals} (${a.shots}/${a.onTarget} shots, ${a.completed}/${a.passes} passes, ${Math.round((a.possession / (a.possession + b.possession)) * 100)}%, ${a.tackles} tackles)`, `cpu ${b.goals} (${b.shots}/${b.onTarget}, ${b.completed}/${b.passes}, ${b.tackles})`, JSON.stringify(skills), JSON.stringify(seen));
  }
}
