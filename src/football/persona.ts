import type { SquadPlayer } from './squads';

/** What kind of footballer somebody is: how they move and what they like to do with the ball. */
export type Persona = 'dribbler' | 'winger' | 'playmaker' | 'engine' | 'striker' | 'defender' | 'keeper';

/** Told apart by position, size and what they are good at. */
export function personaOf(p: SquadPlayer): Persona {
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

/** Leanings of a computer-controlled player. They tilt choices that are close; they do not change what anybody is able to do. */
export interface Leaning {
  /** Added to the worth of carrying the ball, multiplied into passing and shooting. */
  carry: number;
  pass: number;
  shoot: number;
  /** How often a trick is tried, and a run behind the defence made. */
  tricks: number;
  runs: number;
  /** How keen to step in rather than stand off. */
  bite: number;
}
export const LEANING: Record<Persona, Leaning> = {
  dribbler: { carry: 0.05, pass: 0.95, shoot: 1, tricks: 2.4, runs: 0.9, bite: 0.8 },
  winger: { carry: 0.035, pass: 0.95, shoot: 1, tricks: 1.4, runs: 1.35, bite: 0.8 },
  playmaker: { carry: 0, pass: 1.14, shoot: 0.95, tricks: 0.8, runs: 0.7, bite: 0.85 },
  engine: { carry: 0.01, pass: 1.02, shoot: 1, tricks: 0.5, runs: 0.9, bite: 1.05 },
  striker: { carry: 0, pass: 0.92, shoot: 1.2, tricks: 0.7, runs: 1.35, bite: 0.7 },
  defender: { carry: -0.03, pass: 1.02, shoot: 0.85, tricks: 0.15, runs: 0.3, bite: 1.15 },
  keeper: { carry: -0.2, pass: 1, shoot: 0, tricks: 0, runs: 0, bite: 1 },
};
