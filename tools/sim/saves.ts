// What kinds of save actually happen: run.mjs tools/sim/saves.ts [penalties] [level] [first seed]
import type { Difficulty } from '../../src/core/config';
import { play } from './play';
export async function main(args: string[]) {
  const n = Number(args[0] ?? 100);
  const from = Number(args[2] ?? 1);
  const kinds: Record<string, number> = {};
  const out: Record<string, number> = {};
  const ground: Record<string, number> = {};
  for (let seed = from; seed < from + n; seed++) {
    const r = await play({ seed, difficulty: (args[1] ?? 'professional') as Difficulty, skill: 0.6, onTick: (p) => { if (p.time < 0.02) p.events.on('ground', (g) => (ground[g.kind] = (ground[g.kind] ?? 0) + 1)); } });
    out[r.result.outcome] = (out[r.result.outcome] ?? 0) + 1;
    const s = r.result.save;
    if (s) { const k = `${s.kind}${s.height ? ' ' + s.height : ''}`; kinds[k] = (kinds[k] ?? 0) + 1; }
  }
  console.log(args[1] ?? 'professional', JSON.stringify(out), JSON.stringify(kinds), JSON.stringify(ground));
}
