import { expect, it } from 'vitest';
import { TEAMS } from '../../src/gameplay/teams';
import { play } from '../../tools/sim/play';
import { script } from './script';

/** Same taker, same keeper, same seeds: only the person holding the controller differs. */
const rate = async (shots: (i: number) => ReturnType<typeof script>) => {
  let goals = 0;
  const n = 26;
  for (let i = 0; i < n; i++) goals += (await play({ seed: 100 + i, difficulty: 'worldClass', taker: TEAMS[0].takers[1]!, timing: 'classic', shoot: shots(i) })).result.outcome === 'goal' ? 1 : 0;
  return goals / n;
};

it('rewards placement and timing over blasting, without guaranteeing goals', async () => {
  const side = (i: number) => (i % 2 ? 1 : -1);
  const skilled = await rate((i) => script(side(i) * 2.95, 1.55, 0.62, 0.035));
  const careless = await rate((i) => script(side(i) * 1.5, 0.7, 1, 0.3));
  console.log(`skilled ${skilled.toFixed(2)} careless ${careless.toFixed(2)}`);
  expect(skilled).toBeGreaterThan(careless + 0.1);
}, 110_000);
