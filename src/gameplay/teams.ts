/** Fictional clubs and players. Any resemblance to real ones is unintended. */
export type RunUpStyleId = 'metronome' | 'prowler' | 'strider' | 'stutter' | 'minimal';

export interface KitColors {
  primary: string;
  secondary: string;
  accent: string;
  shorts: string;
  socks: string;
  boots: string;
  bootsAccent: string;
  text: string;
  pattern: 'sash' | 'pinstripe' | 'fade' | 'plain' | 'chevron' | 'arcade';
  /** Invented sponsor across the chest. */
  sponsor?: string;
}

export interface PlayerProfile {
  name: string;
  number: number;
  body: 'striker_a' | 'striker_b' | 'keeper_a' | 'keeper_b';
  foot: 'L' | 'R';
  style: RunUpStyleId;
  /** 0..1 attributes. */
  composure: number;
  confidence: number;
  penalty: number;
  power: number;
  accuracy: number;
  technique: number;
  deception: number;
}

export interface Team {
  id: string;
  name: string;
  short: string;
  kit: KitColors;
  keeperKit: KitColors;
  emblem: 'comet' | 'ember' | 'beacon' | 'arch';
  takers: PlayerProfile[];
  keeper: PlayerProfile;
}

const p = (
  name: string,
  number: number,
  body: PlayerProfile['body'],
  foot: 'L' | 'R',
  style: RunUpStyleId,
  [composure, confidence, penalty, power, accuracy, technique, deception]: [number, number, number, number, number, number, number],
): PlayerProfile => ({ name, number, body, foot, style, composure, confidence, penalty, power, accuracy, technique, deception });

export const TEAMS: [Team, Team] = [
  {
    id: 'vesper',
    name: 'Vesper Harbour',
    short: 'VES',
    emblem: 'comet',
    kit: { primary: '#0d2340', secondary: '#17406b', accent: '#5fd3c4', shorts: '#0d2340', socks: '#0d2340', boots: '#e9ece8', bootsAccent: '#5fd3c4', text: '#eef5f3', pattern: 'sash' },
    keeperKit: { primary: '#c9e04a', secondary: '#9fb62e', accent: '#1b2a18', shorts: '#1c2620', socks: '#c9e04a', boots: '#16191c', bootsAccent: '#c9e04a', text: '#18211a', pattern: 'fade' },
    takers: [
      p('Ilan Corvane', 9, 'striker_a', 'R', 'metronome', [0.86, 0.8, 0.88, 0.78, 0.84, 0.82, 0.6]),
      p('Dorrin Asku', 10, 'striker_b', 'L', 'stutter', [0.8, 0.9, 0.84, 0.7, 0.86, 0.92, 0.88]),
      p('Mato Bellweth', 7, 'striker_a', 'R', 'strider', [0.7, 0.78, 0.76, 0.92, 0.7, 0.7, 0.45]),
      p('Kesh Oduro-Lane', 4, 'striker_b', 'R', 'minimal', [0.75, 0.66, 0.7, 0.84, 0.72, 0.62, 0.5]),
      p('Teo Varenne', 22, 'striker_a', 'L', 'prowler', [0.64, 0.7, 0.72, 0.74, 0.78, 0.78, 0.7]),
    ],
    keeper: p('Rask Holmqvarn', 1, 'keeper_a', 'R', 'minimal', [0.82, 0.84, 0.3, 0.7, 0.5, 0.5, 0.6]),
  },
  {
    id: 'solane',
    name: 'Solane Athletic',
    short: 'SOL',
    emblem: 'ember',
    kit: { primary: '#f1ede3', secondary: '#e4ddcc', accent: '#d5482a', shorts: '#d5482a', socks: '#f1ede3', boots: '#17191d', bootsAccent: '#f08a3c', text: '#2a1712', pattern: 'pinstripe' },
    keeperKit: { primary: '#7a4bb8', secondary: '#52308a', accent: '#f3c7ff', shorts: '#2c1a4d', socks: '#7a4bb8', boots: '#f0f0f0', bootsAccent: '#7a4bb8', text: '#f7ecff', pattern: 'fade' },
    takers: [
      p('Amaro Quell', 11, 'striker_b', 'R', 'prowler', [0.84, 0.86, 0.86, 0.8, 0.82, 0.85, 0.74]),
      p('Sevrin Mott', 8, 'striker_a', 'R', 'minimal', [0.78, 0.7, 0.8, 0.72, 0.85, 0.8, 0.55]),
      p('Joss Tamberlin', 19, 'striker_a', 'L', 'metronome', [0.72, 0.75, 0.75, 0.82, 0.74, 0.7, 0.5]),
      p('Baye Lindqor', 6, 'striker_b', 'R', 'strider', [0.68, 0.72, 0.7, 0.93, 0.66, 0.6, 0.4]),
      p('Nilo Ferrand', 17, 'striker_a', 'R', 'stutter', [0.66, 0.85, 0.74, 0.7, 0.76, 0.86, 0.82]),
    ],
    keeper: p('Osei Marrond', 1, 'keeper_b', 'R', 'minimal', [0.8, 0.8, 0.3, 0.7, 0.5, 0.5, 0.65]),
  },
];
