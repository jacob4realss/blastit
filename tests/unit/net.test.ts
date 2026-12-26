import { expect, it } from 'vitest';
import { main } from '../../tools/sim/net';
it('holds every ball that enters the goal', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (s: string) => void lines.push(s);
  try { await main(['40', '77']); } finally { console.log = log; }
  expect(lines).toEqual(['0 of 40 escaped']);
}, 110_000);
