export type Role = 'GK' | 'LB' | 'RB' | 'CB' | 'DM' | 'CM' | 'AM' | 'LW' | 'RW' | 'CF' | 'ST';
export type FormationName = '4-3-3' | '4-4-2' | '4-2-3-1' | '4-1-2-1-2' | '3-5-2' | '5-3-2';

export interface Slot {
  role: Role;
  /** -1 left touchline to 1 right, looking at the opponent's goal. */
  side: number;
  /** 0 back line, 1 front line. */
  depth: number;
}
const s = (role: Role, side: number, depth: number): Slot => ({ role, side, depth });
const gk = s('GK', 0, -0.4);
const four = [s('LB', -0.78, 0.06), s('CB', -0.27, 0), s('CB', 0.27, 0), s('RB', 0.78, 0.06)];

export const FORMATIONS: Record<FormationName, Slot[]> = {
  '4-3-3': [gk, ...four, s('CM', -0.4, 0.45), s('DM', 0, 0.32), s('CM', 0.4, 0.45), s('LW', -0.8, 0.88), s('ST', 0, 1), s('RW', 0.8, 0.88)],
  '4-4-2': [gk, ...four, s('LW', -0.8, 0.52), s('CM', -0.25, 0.42), s('CM', 0.25, 0.42), s('RW', 0.8, 0.52), s('CF', -0.2, 0.95), s('ST', 0.2, 1)],
  '4-2-3-1': [gk, ...four, s('DM', -0.24, 0.33), s('DM', 0.24, 0.33), s('LW', -0.75, 0.72), s('AM', 0, 0.68), s('RW', 0.75, 0.72), s('ST', 0, 1)],
  '4-1-2-1-2': [gk, ...four, s('DM', 0, 0.28), s('CM', -0.45, 0.48), s('CM', 0.45, 0.48), s('AM', 0, 0.7), s('CF', -0.24, 0.96), s('ST', 0.24, 1)],
  '3-5-2': [gk, s('CB', -0.45, 0.02), s('CB', 0, 0), s('CB', 0.45, 0.02), s('LB', -0.88, 0.45), s('CM', -0.32, 0.45), s('DM', 0, 0.32), s('CM', 0.32, 0.45), s('RB', 0.88, 0.45), s('CF', -0.2, 0.95), s('ST', 0.2, 1)],
  '5-3-2': [gk, s('LB', -0.88, 0.14), s('CB', -0.42, 0), s('CB', 0, -0.03), s('CB', 0.42, 0), s('RB', 0.88, 0.14), s('CM', -0.4, 0.46), s('DM', 0, 0.36), s('CM', 0.4, 0.46), s('CF', -0.2, 0.93), s('ST', 0.2, 1)],
};
export const FORMATION_NAMES = Object.keys(FORMATIONS) as FormationName[];

/** How far from the shape a role may wander, metres sideways and forward. */
export const FREEDOM: Record<Role, [number, number]> = { GK: [0, 0], LB: [6, 12], RB: [6, 12], CB: [5, 5], DM: [8, 7], CM: [9, 11], AM: [12, 11], LW: [9, 12], RW: [9, 12], CF: [12, 11], ST: [12, 10] };
