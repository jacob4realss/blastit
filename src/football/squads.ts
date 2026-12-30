import { Rng } from '../utils/rng';
import type { KitColors, PlayerProfile, RunUpStyleId, Team } from '../gameplay/teams';
import type { Role } from './formations';

export const OUTFIELD = ['acceleration', 'sprintSpeed', 'agility', 'balance', 'strength', 'stamina', 'ballControl', 'dribbling', 'shortPassing', 'longPassing', 'crossing', 'finishing', 'shotPower', 'longShots', 'heading', 'jumping', 'tackling', 'interceptions', 'defensiveAwareness', 'attackingPositioning', 'vision', 'composure', 'reactions', 'weakFoot'] as const;
export const KEEPING = ['diving', 'handling', 'reflexes', 'positioning', 'distribution', 'oneOnOne'] as const;
export type Attribute = (typeof OUTFIELD)[number] | (typeof KEEPING)[number];
/** Every rating is on a scale from 1 to 99. */
export type Attributes = Record<Attribute, number>;

export interface SquadPlayer {
  id: string;
  name: string;
  number: number;
  role: Role;
  height: number;
  weight: number;
  build: 'slim' | 'average' | 'powerful';
  foot: 'L' | 'R';
  attributes: Attributes;
  look: { body: PlayerProfile['body']; skin: number; hair: number; hairColour: number; boots: string; tape: boolean };
}
export interface Club extends Team {
  squad: SquadPlayer[];
}

type Group = 'GK' | 'CB' | 'FB' | 'DM' | 'CM' | 'AM' | 'W' | 'ST';
const GROUP: Record<Role, Group> = { GK: 'GK', CB: 'CB', LB: 'FB', RB: 'FB', DM: 'DM', CM: 'CM', AM: 'AM', LW: 'W', RW: 'W', CF: 'ST', ST: 'ST' };
/** Typical ratings per kind of player, in the order of OUTFIELD. */
const TYPICAL: Record<Group, number[]> = {
  GK: [48, 50, 52, 55, 70, 60, 45, 30, 55, 60, 25, 20, 55, 25, 25, 72, 20, 30, 30, 20, 45, 66, 78, 45],
  CB: [62, 68, 58, 70, 83, 72, 64, 56, 70, 68, 45, 40, 64, 42, 80, 78, 82, 80, 82, 42, 58, 72, 76, 50],
  FB: [80, 82, 76, 72, 68, 84, 73, 72, 74, 70, 77, 50, 66, 55, 62, 70, 76, 75, 75, 62, 66, 68, 75, 55],
  DM: [68, 70, 70, 76, 78, 84, 76, 70, 80, 78, 60, 55, 72, 66, 68, 70, 80, 82, 80, 58, 74, 76, 78, 58],
  CM: [74, 74, 77, 76, 70, 86, 81, 78, 84, 80, 70, 66, 74, 74, 60, 66, 68, 72, 68, 72, 82, 77, 78, 65],
  AM: [80, 78, 85, 77, 62, 76, 86, 85, 84, 77, 76, 76, 74, 78, 56, 62, 45, 50, 42, 82, 86, 79, 79, 70],
  W: [87, 88, 86, 74, 60, 80, 83, 87, 76, 70, 82, 75, 74, 73, 52, 64, 42, 46, 40, 80, 76, 74, 78, 68],
  ST: [81, 83, 77, 76, 77, 76, 81, 79, 71, 62, 58, 86, 84, 77, 78, 78, 35, 38, 34, 87, 70, 82, 82, 70],
};
const HEIGHT: Record<Group, number> = { GK: 1.9, CB: 1.88, FB: 1.77, DM: 1.83, CM: 1.79, AM: 1.75, W: 1.75, ST: 1.83 };

type Entry = [name: string, number: number, role: Role, foot: 'L' | 'R', edge: number, stand?: Partial<Attributes>];
const BOOTS = ['#e9ece8', '#17191d', '#ff5a36', '#d8f23c', '#2f7bff', '#f3f3f3', '#d43f8d'];

function squad(id: string, seed: number, tones: number[], list: Entry[]): SquadPlayer[] {
  const rng = new Rng(seed);
  return list.map(([name, number, role, foot, edge, stand], i) => {
    const g = GROUP[role];
    const clampRating = (v: number) => Math.round(Math.min(99, Math.max(1, v)));
    const a = {} as Attributes;
    OUTFIELD.forEach((k, j) => (a[k] = clampRating(TYPICAL[g][j]! + edge + rng.gauss(2) * 4)));
    KEEPING.forEach((k) => (a[k] = clampRating(g === 'GK' ? 79 + edge + rng.gauss(2) * 4 : 8 + rng.next() * 8)));
    Object.assign(a, stand);
    const height = Math.round((HEIGHT[g] + rng.gauss(2) * 0.035) * 100) / 100;
    const build = a.strength > 78 ? 'powerful' : a.strength < 64 ? 'slim' : 'average';
    const bmi = build === 'powerful' ? 24.2 : build === 'slim' ? 21.8 : 23;
    return {
      id: `${id}-${number}`,
      name,
      number,
      role,
      height,
      weight: Math.round(bmi * height * height),
      build,
      foot,
      attributes: a,
      look: { body: g === 'GK' ? (rng.chance(0.5) ? 'keeper_a' : 'keeper_b') : i % 2 ? 'striker_a' : 'striker_b', skin: tones[i % tones.length]!, hair: Math.floor(rng.next() * 4), hairColour: Math.floor(rng.next() * 5), boots: rng.pick(BOOTS), tape: rng.chance(0.35) },
    };
  });
}

const STYLES: RunUpStyleId[] = ['metronome', 'strider', 'prowler', 'stutter', 'minimal'];
/** The same person at the penalty spot: ratings become the shootout's 0..1 attributes. */
export function penaltyProfile(p: SquadPlayer): PlayerProfile {
  const a = p.attributes;
  const f = (...v: number[]) => v.reduce((s, x) => s + x, 0) / v.length / 100;
  return { name: p.name, number: p.number, body: p.look.body, foot: p.foot, style: STYLES[p.number % STYLES.length]!, composure: f(a.composure), confidence: f(a.composure, a.finishing), penalty: f(a.finishing, a.composure), power: f(a.shotPower), accuracy: f(a.finishing, a.shortPassing), technique: f(a.ballControl, a.dribbling), deception: f(a.dribbling, a.agility) - 0.1 };
}

function club(id: string, name: string, short: string, emblem: Team['emblem'], kit: KitColors, keeperKit: KitColors, players: SquadPlayer[]): Club {
  const takers = [...players].filter((p) => p.role !== 'GK').slice(0, 10).sort((x, y) => y.attributes.finishing + y.attributes.composure - x.attributes.finishing - x.attributes.composure).slice(0, 5);
  return { id, name, short, emblem, kit, keeperKit, squad: players, takers: takers.map(penaltyProfile), keeper: penaltyProfile(players[0]!) };
}

/** Invented squads: any resemblance to real players is unintended. The first eleven start, the rest sit on the bench. */
export const CLUBS: [Club, Club] = [
  club(
    'algiers', 'Algiers', 'ALG', 'beacon',
    { primary: '#0f6b40', secondary: '#0a4f2f', accent: '#eef0ea', shorts: '#e8eae4', socks: '#0f6b40', boots: '#e9ece8', bootsAccent: '#0f6b40', text: '#f7f8f4', pattern: 'chevron', sponsor: 'voltra' },
    { primary: '#dd9a24', secondary: '#b5730f', accent: '#1c1a16', shorts: '#1c1a16', socks: '#dd9a24', boots: '#16191c', bootsAccent: '#dd9a24', text: '#1a1408', pattern: 'fade', sponsor: 'voltra' },
    squad('alg', 4101, [0.25, 0.4, 0.15, 0.5, 0.3, 0.7, 0.2, 0.35], [
      ['Anis Belharoud', 1, 'GK', 'R', 2], ['Idir Tamzerit', 3, 'LB', 'L', 1], ['Nassim Guerfala', 4, 'CB', 'R', 2], ['Walid Achouren', 5, 'CB', 'L', 0], ['Rayan Ouzmane', 2, 'RB', 'R', 1],
      ['Zaki Meddouri', 8, 'CM', 'R', 2], ['Ilyes Harchoub', 6, 'DM', 'R', 1], ['Samy Derrakhi', 10, 'CM', 'L', 4, { vision: 89, longPassing: 86 }], ['Lotfi Sahnouri', 11, 'LW', 'R', 3, { dribbling: 91 }], ['Karim Zerguat', 9, 'ST', 'R', 3], ['Amine Boukhessa', 7, 'RW', 'L', 3, { finishing: 83 }],
      ['Tarek Ouldrif', 16, 'GK', 'R', -5], ['Adem Khelloufa', 14, 'CB', 'R', -4], ['Massil Aitkaren', 15, 'LB', 'L', -4], ['Redha Benmazir', 18, 'CM', 'R', -3], ['Younes Tighzel', 20, 'ST', 'R', -3], ['Fares Oumeddah', 17, 'RW', 'R', -3],
    ]),
  ),
  club(
    'paris', 'Paris', 'PAR', 'arch',
    { primary: '#1a2a5e', secondary: '#2b428c', accent: '#d8434a', shorts: '#141f47', socks: '#1a2a5e', boots: '#17191d', bootsAccent: '#d8434a', text: '#f5f5f5', pattern: 'arcade', sponsor: 'lumenfold' },
    { primary: '#c9588f', secondary: '#963863', accent: '#ffe3f0', shorts: '#2a1020', socks: '#c9588f', boots: '#f0f0f0', bootsAccent: '#c9588f', text: '#22081a', pattern: 'fade', sponsor: 'lumenfold' },
    squad('par', 7733, [0.05, 0.85, 0.1, 0.6, 0, 0.95, 0.15, 0.4], [
      ['Lucas Fervanne', 1, 'GK', 'R', 2], ['Malik Soumarel', 12, 'LB', 'L', 2], ['Hugo Delvaunay', 5, 'CB', 'L', 1], ['Moussa Diarangel', 4, 'CB', 'R', 3], ['Theo Marchelin', 2, 'RB', 'R', 0],
      ['Adrien Quessart', 8, 'CM', 'R', 2], ['Jules Ormandin', 6, 'DM', 'L', 2], ['Enzo Talavigne', 10, 'CM', 'R', 3, { dribbling: 88 }], ['Bastien Loriquet', 7, 'LW', 'R', 2], ['Kevin Dorcelot', 9, 'ST', 'L', 3, { sprintSpeed: 92 }], ['Elias Vantoure', 11, 'RW', 'L', 3],
      ['Noe Castillard', 16, 'GK', 'R', -5], ['Maxence Roubrac', 13, 'CB', 'R', -4], ['Ismael Conteron', 22, 'RB', 'R', -4], ['Victor Hennequal', 14, 'CM', 'L', -3], ['Remi Sauvelin', 19, 'ST', 'R', -3], ['Oscar Belfontain', 17, 'LW', 'L', -3],
    ]),
  ),
];
