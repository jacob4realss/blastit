import type { SquadPlayer } from '../football/squads';
import { Rng } from '../utils/rng';
import type { Person } from './body';

/** What a player looks like beyond the kit. Follows from who they are, so the same player always looks the same. */
export interface Looks {
  person: Person;
  /** Which of three light skins, how much of the dark one lies over it. */
  skin: 0 | 1 | 2;
  tone: number;
  hairColour: number;
  /** 0 clean shaven to 1 full. */
  beard: number;
  /** How much cropped hair shows on the scalp. */
  scalp: number;
  tape: boolean;
}

/** Body shapes by position: a winger and a centre back are built differently, not scaled differently. */
const SHAPE: Record<string, Record<string, number>> = {
  GK: { reach: 0.6, wall: 0.4 },
  CB: { stopper: 0.8, anchor: 0.2 },
  LB: { engine: 0.45, winger: 0.55 },
  RB: { engine: 0.45, winger: 0.55 },
  DM: { anchor: 0.8, stopper: 0.2 },
  CM: { engine: 0.75, creator: 0.25 },
  AM: { creator: 0.9, winger: 0.1 },
  LW: { winger: 0.9, creator: 0.1 },
  RW: { winger: 0.9, creator: 0.1 },
  CF: { striker: 0.9, engine: 0.1 },
  ST: { striker: 0.95, stopper: 0.05 },
};
const LIGHT = [0, 1, 2, 3];
const MIXED = [4, 5];
const DARK = [6, 7, 8];
const EAST = [9, 10];

function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function cast(p: SquadPlayer): Looks {
  const rng = new Rng(seedOf(p.id + p.name));
  const keeper = p.role === 'GK';
  const shapes: Record<string, number> = { ...SHAPE[p.role] };
  // The playmaker of a midfield is slighter than the rest of it.
  if (p.role === 'CM' && p.attributes.vision > 85) Object.assign(shapes, { engine: 0.25, creator: 0.75 });
  for (const k of Object.keys(shapes)) shapes[k] = Math.max(0, shapes[k]! + rng.gauss(2) * 0.07);
  if (!keeper) {
    if (p.build === 'powerful') shapes.stopper = (shapes.stopper ?? 0) + 0.12;
    if (p.build === 'slim') shapes.creator = (shapes.creator ?? 0) + 0.15;
  }
  const tone = p.look.skin;
  const east = tone < 0.22 && rng.chance(0.12);
  const pool = tone > 0.62 ? DARK : tone > 0.28 ? [...MIXED, ...MIXED, ...LIGHT] : east ? EAST : LIGHT;
  const a = rng.pick(pool);
  const b = rng.pick(pool.filter((f) => f !== a));
  const w = rng.range(0.55, 1);
  const styles = tone > 0.62 ? ['short04', 'short04', 'afro01', 'short01', null, null] : tone > 0.28 ? ['short02', 'short04', 'short01', 'short02', 'afro01', null] : ['short02', 'short01', 'short02', 'short03', 'short04', null];
  const hair = rng.pick(styles);
  return {
    person: { family: keeper ? 'keeper' : 'outfield', shapes, faces: [[a, w], [b, 1 - w]], hair, height: p.height },
    skin: (east ? 2 : rng.chance(0.5) ? 0 : 1) as 0 | 1 | 2,
    tone,
    hairColour: tone > 0.6 || east ? 0 : p.look.hairColour,
    beard: rng.pick([0, 0, 0.3, 0.45, 0.6, 0.9]) * (east ? 0.4 : 1),
    scalp: hair ? 0.8 : rng.range(0.35, 0.75),
    tape: p.look.tape,
  };
}
