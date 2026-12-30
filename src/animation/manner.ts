import type { SquadPlayer } from '../football/squads';
import type { ActionName, StanceName } from './clips';

/** How somebody carries themselves. Multipliers and offsets on the recorded movement, in its own units. */
export interface Manner {
  label: string;
  /** Size of the arm swing and of the turn of the trunk. */
  arms: number;
  twist: number;
  /** Hands further from the body, arm lengths. */
  wide: number;
  /** Lean forward, radians, and height of the hips, leg lengths. */
  lean: number;
  hips: number;
  /** How high the foot is folded up behind. */
  heel: number;
  /** Shorter steps are taken with quicker feet by the simulation; here only the look of them. */
  bounce: number;
  rest: StanceName;
  kick: ActionName;
}

export const MANNERS = {
  dribbler: { label: 'Agile dribbler', arms: 1.05, twist: 1.15, wide: 0.07, lean: 0.03, hips: -0.025, heel: 0.9, bounce: 1.1, rest: 'relaxed', kick: 'kickPlaced' },
  winger: { label: 'Explosive winger', arms: 1.25, twist: 1.1, wide: 0.02, lean: 0.05, hips: 0, heel: 1.15, bounce: 1.1, rest: 'relaxed', kick: 'kickRun' },
  playmaker: { label: 'Technical midfielder', arms: 0.85, twist: 0.9, wide: 0.04, lean: -0.02, hips: 0.01, heel: 0.95, bounce: 0.85, rest: 'relaxed', kick: 'kickPlaced' },
  engine: { label: 'Box-to-box midfielder', arms: 1, twist: 1, wide: 0, lean: 0.01, hips: 0, heel: 1, bounce: 1, rest: 'relaxed', kick: 'kick' },
  striker: { label: 'Powerful striker', arms: 1.15, twist: 1, wide: 0.06, lean: 0.03, hips: -0.01, heel: 1.05, bounce: 0.95, rest: 'hips', kick: 'kickDrive' },
  defender: { label: 'Strong defender', arms: 0.95, twist: 0.8, wide: 0.08, lean: 0, hips: 0.005, heel: 0.92, bounce: 0.8, rest: 'hips', kick: 'kick' },
  keeper: { label: 'Tall goalkeeper', arms: 0.95, twist: 0.85, wide: 0.05, lean: 0, hips: 0.01, heel: 0.95, bounce: 0.85, rest: 'relaxed', kick: 'kick' },
} as const satisfies Record<string, Manner>;
export type MannerName = keyof typeof MANNERS;

/** Six kinds of footballer (and the engine-room one), told apart by position, size and what they are good at. */
export function mannerOf(p: SquadPlayer): MannerName {
  const a = p.attributes;
  switch (p.role) {
    case 'GK':
      return 'keeper';
    case 'CB':
      return 'defender';
    case 'DM':
      return a.strength > 74 ? 'defender' : 'engine';
    case 'LB':
    case 'RB':
      return a.sprintSpeed > 82 ? 'winger' : 'engine';
    case 'LW':
    case 'RW':
      return a.dribbling > a.sprintSpeed ? 'dribbler' : 'winger';
    case 'AM':
      return a.agility > 81 ? 'dribbler' : 'playmaker';
    case 'CM':
      return a.shortPassing > 80 ? 'playmaker' : 'engine';
    default:
      return a.strength >= a.agility - 4 ? 'striker' : 'winger';
  }
}
