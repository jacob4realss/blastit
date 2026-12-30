import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { defaultFootball, FootballMatch } from '../../src/football/match';
import { HELP, type Level } from '../../src/football/config';
import { type FootballInput, BUTTONS, type Button } from '../../src/football/human';
import { Rng } from '../../src/utils/rng';
import { RIGS } from '../../tests/unit/support';
/** A match with scripted people: `idle` never touches the pad, `mash` presses anything, `play` heads for goal, passes and shoots, `good` looks for room and plays it forward the way a decent player would. */
export async function main(argv: string[]) {
  await initPhysics();
  const how = argv[0] ?? 'play';
  const n = Number(argv[1] ?? 2);
  const two = argv.includes('two');
  const w = new PhysicsWorld();
  // `from=12` starts at another match, so that a long run can be split over processors.
  const from = Number(argv.find((a) => a.startsWith('from='))?.slice(5) ?? 0);
  for (const a of argv) for (const k of ['bend', 'early', 'carryOver'] as const) if (a.startsWith(k + '=')) Object.assign(HELP, { [k]: Number(a.slice(k.length + 1)) });
  for (let k = from; k < from + n; k++) {
    const m = new FootballMatch(defaultFootball({ players: two ? [0, 1] : [(k % 2) as 0 | 1, null], level: (argv.find((a) => ['beginner', 'amateur', 'semiPro', 'professional', 'worldClass', 'elite'].includes(a)) ?? 'semiPro') as Level, seed: 70 + k, intro: false, replays: false }), w, RIGS);
    // `ground=semi receive=none` and so on: any of the kinds of help, `passes=manual` for all passes at once.
    for (const [, key, v] of argv.map((q) => /^(\w+)=([a-z]+)$/.exec(q)).filter((q) => !!q)) Object.assign(m.options.help, key === 'passes' ? { ground: v, through: v, lofted: v, lob: v } : { [key!]: v });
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
    const plan = [{ until: 0, b: null as Button | null, x: 0, z: 0 }, { until: 0, b: null as Button | null, x: 0, z: 0 }];
    /** Sees what is on the screen, 0.2 s late, holds a button for as long as it means to. */
    const good = (i: 0 | 1, h: NonNullable<(typeof m.humans)[0]>, set: (b: Button, v: boolean) => void, edges: { button: Button; down: boolean }[]): FootballInput => {
      const p = h.player;
      const o = plan[i]!;
      const gz = m.goalZ(h.team);
      const d = Math.hypot(p.x, gz - p.z);
      const foes = m.active((1 - h.team) as 0 | 1);
      const out = (x: number, z: number): FootballInput => {
        const l = Math.hypot(x, z) || 1;
        return { mx: x / l, mz: z / l, rx: 0, rz: 0, held: held[i]!, edges };
      };
      if (o.b) {
        if (m.time < o.until) return out(o.x, o.z);
        set(o.b, false);
        o.b = null;
        o.until = m.time + 0.35;
        return out(o.x, o.z);
      }
      const press = (b: Button, t: number, x: number, z: number) => (set(b, true), (o.b = b), (o.until = m.time + t), (o.x = x), (o.z = z), out(x, z));
      if (m.setPiece) return m.restart?.taker === p && m.stateTime > 1.2 ? press(m.restart.kind === 'corner' ? 'square' : m.restart.kind === 'direct' && d < 28 ? 'circle' : 'cross', 0.25, -p.x * 0.1, gz - p.z) : out(0, 0);
      if (!h.attacking()) {
        const b = m.ball;
        const own = m.zAt(h.team, 0);
        const far = Math.hypot(b.x - p.x, b.z - p.z);
        set('r2', far > 5);
        set('l2', far < 4 && m.ahead(h.team, p.z) < m.ahead(h.team, b.z));
        if (m.carrier && far < 1.25 && ticks % 40 < 3) return press('circle', 0.05, b.x - p.x, b.z - p.z);
        if (far > 16 && ticks % 100 < 2) return press('l1', 0.05, b.x - p.x, b.z - p.z);
        return out(b.x + m.world.ballVel.x * 0.4 - p.x, b.z + m.world.ballVel.z * 0.4 + Math.sign(own - b.z) * 1.3 - p.z);
      }
      set('l2', false);
      // Waiting for a pass: runs on at goal, or with `meet` looks for the ball the way a person does.
      if (m.carrier !== p) return argv.includes('meet') ? out(m.ball.x - p.x, m.ball.z - p.z) : out(-p.x * 0.05, gz - p.z);
      if (d < 21 && Math.abs(p.x) < 14 && m.time > o.until) return press('circle', 0.3 + d * 0.012, (Math.sign(p.x || 1) * -3.2 - p.x) * 1, gz - p.z);
      // Widest gap ahead.
      let bx = 0, bz = gz - p.z, best = -9;
      for (let k = -3; k <= 3; k++) {
        const a = Math.atan2(-p.x * (d < 45 ? 1 : 0.2), gz - p.z) + k * 0.42;
        const x = Math.sin(a), z = Math.cos(a);
        let room = 9;
        for (const f of foes) { const fx = f.x - p.x, fz = f.z - p.z, al = fx * x + fz * z; if (al > -0.5) room = Math.min(room, Math.hypot(al, (fx * z - fz * x) * 1.7)); }
        const s = room - Math.abs(k) * 0.7 - Math.max(0, Math.abs(p.x + x * 5) - 32) * 3;
        if (s > best) (best = s), (bx = x), (bz = z);
      }
      set('r2', best > 3.5 && p.stamina > 0.3);
      if (m.time > o.until && (best < 3.4 || rng.chance(0.004))) {
        // Somebody clearly free, forward first.
        let mate: typeof p | null = null, s = 0.5, kind: Button = 'cross';
        for (const q of m.active(h.team)) {
          if (q === p || q.keeper) continue;
          const x = q.x - p.x, z = q.z - p.z, l = Math.hypot(x, z);
          if (l < 5 || l > 30) continue;
          const v = 1 - m.play.risk(p, x / l, z / l, l) + (m.ahead(h.team, q.z) - m.ahead(h.team, p.z)) * 0.02;
          if (v > s) (s = v), (mate = q), (kind = m.ahead(h.team, q.z) > m.play.offsideLine(h.team) - 6 && l < 24 ? 'triangle' : 'cross');
        }
        if (mate) { const l = Math.hypot(mate.x - p.x, mate.z - p.z); return press(kind, Math.min(0.6, 0.06 + l * 0.018), mate.x - p.x, mate.z - p.z); }
      }
      return out(bx, bz);
    };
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
      if (how === 'good') return good(i, h, set, edges);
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
