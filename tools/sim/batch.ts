import { type Difficulty, KEEPER } from '../../src/core/config';
import { play } from './play';

// npm run simulate -- [shots per level] [level ...]
export async function main(argv: string[]) {
const args = argv.filter((a) => !/\.(ts|mjs)$/.test(a));
const n = Number(args[0] ?? 60);
const levels = (args.length > 1 ? args.slice(1) : Object.keys(KEEPER.levels)) as Difficulty[];
const from = Number(process.env.SEED ?? 1);
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(0)}%` : '-').padStart(5);
for (const difficulty of levels) {
  const out: Record<string, number> = { goal: 0, saved: 0, woodwork: 0, missed: 0 };
  const plans: Record<string, [number, number]> = {};
  const types: Record<string, [number, number]> = {};
  let sides = 0, right = 0;
  let speed = 0, sigma = 0, caught = 0, errors = 0, touched = 0;
  const t0 = performance.now();
  let ticks = 0, worst = 0;
  for (let i = 0; i < n; i++) {
    try {
      let last = performance.now();
      const r = await play({ seed: i + from, difficulty, timing: process.env.TIMING === 'classic' ? 'classic' : 'ring', onTick: () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; ticks++; } });
      out[r.result.outcome]!++;
      speed += r.result.kmh / 3.6;
      sigma += r.result.shot.sigma;
      caught += +r.result.caught;
      touched += +r.contacts.some((c) => /\.|chest|head|pelvis/.test(c));
      const x0 = r.result.shot.target.x;
      if (Math.abs(x0) > 1 && r.penalty.keeper.dive) { sides++; right += +(!r.penalty.keeper.dive.standing && Math.sign(x0) === r.penalty.keeper.dive.dir); }
      const a = (plans[r.brain.plan] ??= [0, 0]);
      const b = (types[r.result.shot.type] ??= [0, 0]);
      for (const x of [a, b]) { x[1]++; x[0] += +(r.result.outcome === 'goal'); }
    } catch (e) {
      errors++;
      console.log('ERROR', i + 1, (e as Error).message);
    }
  }
  const ms = performance.now() - t0;
  console.log(`${difficulty.padEnd(13)} n=${n} goal${pct(out.goal!, n)} saved${pct(out.saved!, n)} woodwork${pct(out.woodwork!, n)} missed${pct(out.missed!, n)} | caught ${caught} touched ${touched} | speed ${(speed / n).toFixed(1)} m/s sigma ${(sigma / n).toFixed(2)} m | correct side${pct(right, sides)} | errors ${errors} | ${(ms / ticks).toFixed(3)} ms/tick, worst ${worst.toFixed(1)} ms`);
  console.log('   scored by keeper plan:', Object.entries(plans).map(([k, v]) => `${k}${pct(...v)} of ${v[1]}`).join(', '), '| by shot:', Object.entries(types).map(([k, v]) => `${k}${pct(...v)} of ${v[1]}`).join(', '));
}
}
