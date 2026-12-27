import { readdirSync, readFileSync } from 'node:fs';
import type { RigData } from '../../src/characters/rig';
import type { MatchOptions } from '../../src/gameplay/match';
const DIR = 'public/assets/characters';
export const RIGS = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith('.rig.json')).map((f) => [f.replace('.rig.json', ''), JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as RigData]));
export const options = (o: Partial<MatchOptions> = {}): MatchOptions => ({ mode: 'versus', difficulty: 'professional', home: 0, first: 0, suddenOnly: false, rounds: 5, assist: 0, seed: 1, replays: false, intro: false, shotTiming: 'ring', ...o });
