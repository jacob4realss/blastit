import { TEAMS } from '../../src/gameplay/teams';
import { ringScript } from '../../tests/unit/script';
import { play } from './play';

// Same aim, power, taker and seeds; only the captured ring size differs:
// node tools/sim/run.mjs tools/sim/composure.ts [kicks] [ring size 0..1] [power]
export async function main(argv: string[]) {
  const n = Number(argv[0] ?? 60);
  const size = Number(argv[1] ?? 0);
  const power = Number(argv[2] ?? 0.6);
  const out: Record<string, number> = { goal: 0, saved: 0, woodwork: 0, missed: 0 };
  let sum = 0;
  let worst = 0;
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1;
    const { result: r } = await play({ seed: 300 + i, taker: TEAMS[0].takers[0]!, shoot: ringScript(side * 3.1, 1.7, power, size) });
    out[r.outcome]!++;
    const e = r.shot.target.distanceTo(r.shot.intended);
    sum += e * e;
    worst = Math.max(worst, e);
  }
  console.log(`ring ${size.toFixed(2)} power ${power} n=${n}: rms miss ${Math.sqrt(sum / n).toFixed(2)} m, worst ${worst.toFixed(2)} m |`, Object.entries(out).map(([k, v]) => `${k} ${Math.round((v / n) * 100)}%`).join(', '));
}
