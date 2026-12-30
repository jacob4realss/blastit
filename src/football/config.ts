/** Tunables of the eleven-a-side match. Units are SI. Axes as in core/config: near goal line z = 0, far goal line z = 105. */
export const PITCH = { length: 105, halfWidth: 34, boxDepth: 16.5, boxHalf: 20.16, sixDepth: 5.5, sixHalf: 9.16, circle: 9.15, spot: 11 } as const;

export const CLOCK = {
  /** Real seconds of active play in a half. */
  half: 90,
  /** Scoreboard seconds per real second. */
  scale: 30,
  halftime: 8,
  /** A person who leaves a restart alone this long has it taken for them, seconds. */
  patience: 12,
} as const;

export const MOVE = {
  /** Every n-th 120 Hz tick moves the players. */
  every: 2,
  walk: 1.6,
  jog: 3.9,
  run: 6,
  /** Top speed at sprint rating 1 and 99. */
  sprint: [7.1, 9.4],
  accel: [5.2, 7.6],
  brake: [7.5, 10.5],
  /** Sideways grip: turning radius is speed squared over this. */
  turn: [8, 13],
  withBall: 0.9,
  jockey: 3.6,
  fastJockey: 5,
  shield: 2,
  radius: 0.34,
} as const;

export const STAMINA = {
  /** Seconds of flat-out sprinting from fresh to empty at average stamina: tuned to a three-minute match. */
  sprintSeconds: 62,
  recover: 0.012,
  halftime: 0.35,
  skill: 0.012,
  tackle: 0.012,
  /** Share of speed, touch and precision lost when empty. */
  penalty: 0.16,
} as const;

/** Seconds per stride by speed (m/s): measured from motion capture, the last forward value from sprinters' cadence. */
export const STRIDE = {
  forward: [[0.3, 1.45], [1.37, 1.12], [2.21, 0.84], [3.56, 0.74], [4.46, 0.65], [8.7, 0.47]],
  side: [[0.3, 1.0], [1.16, 0.77], [2.85, 0.48], [4.5, 0.42]],
  back: [[0.3, 1.3], [1.2, 1.0], [2, 0.68], [4.5, 0.52]],
  /** Below this a player is standing. */
  still: 0.34,
  /** Longest stride while striking the ball, and how long before contact the standing foot lands. */
  kick: 0.62,
  plant: 0.11,
} as const;

export const TOUCH = {
  reach: 0.78,
  /** Share of that reach left to an opponent for a pass going by at 13 m/s. */
  cutOut: 0.38,
  /** Seconds between touches: standing, running, sprinting. */
  gap: [0.26, 0.4, 0.6],
  /** Fastest ball, relative to the body, that can be brought down at control 0 and 1, m/s. */
  hardest: [13, 24],
  kickAgain: 0.3,
  body: 0.3,
} as const;

export const KICK = {
  windup: { pass: 0.17, lob: 0.26, shot: 0.28, header: 0.3, throw: 0.36 },
  recover: 0.3,
  charge: { pass: 0.65, shot: 0.95, lob: 0.95 },
  /** Hardest open-play shot at shot power 1 and 99, m/s. */
  shot: [25, 34],
  /** One-sigma shot error at 11 m, metres, for finishing 1 and 99. */
  spread: [0.95, 0.3],
} as const;

export const FOUL = { callback: 1.6, wall: 9.15, yellow: 0.62, red: 0.93 } as const;

export type Level = 'beginner' | 'amateur' | 'semiPro' | 'professional' | 'worldClass' | 'elite';
export interface LevelTuning {
  label: string;
  /** Seconds before a change in play is acted on. */
  delay: number;
  /** 0..1 quality of choices. */
  mind: number;
  /** Multiplies the player's own kicking error. */
  error: number;
  press: number;
}
/** Computer players think faster and choose better on higher levels. Speed, strength and ball physics are the same on all. */
export const LEVELS: Record<Level, LevelTuning> = {
  beginner: { label: 'Beginner', delay: 0.55, mind: 0.15, error: 1.7, press: 0.35 },
  amateur: { label: 'Amateur', delay: 0.42, mind: 0.35, error: 1.4, press: 0.5 },
  semiPro: { label: 'Semi-Pro', delay: 0.33, mind: 0.5, error: 1.2, press: 0.65 },
  professional: { label: 'Professional', delay: 0.25, mind: 0.68, error: 1.05, press: 0.78 },
  worldClass: { label: 'World Class', delay: 0.18, mind: 0.84, error: 0.95, press: 0.9 },
  elite: { label: 'Elite', delay: 0.12, mind: 0.97, error: 0.88, press: 1 },
};

export type Mentality = 0 | 1 | 2 | 3 | 4;
export const MENTALITY = ['Ultra defensive', 'Defensive', 'Balanced', 'Attacking', 'Ultra attacking'] as const;
export const TACTICS = {
  balanced: { label: 'Balanced', press: 0.5, line: 0, width: 1, direct: 0.5, overlap: 0.4 },
  highPress: { label: 'High press', press: 1, line: 7, width: 1, direct: 0.55, overlap: 0.4 },
  deepBlock: { label: 'Deep block', press: 0.15, line: -8, width: 0.9, direct: 0.6, overlap: 0.1 },
  counter: { label: 'Counterattack', press: 0.3, line: -5, width: 1, direct: 0.95, overlap: 0.3 },
  possession: { label: 'Possession', press: 0.6, line: 3, width: 1.05, direct: 0.15, overlap: 0.5 },
  direct: { label: 'Direct passing', press: 0.5, line: 0, width: 1, direct: 1, overlap: 0.3 },
  wide: { label: 'Wide attack', press: 0.5, line: 1, width: 1.2, direct: 0.5, overlap: 0.7 },
  overlap: { label: 'Overlapping full-backs', press: 0.5, line: 3, width: 1.1, direct: 0.45, overlap: 1 },
} as const;
export type Tactic = keyof typeof TACTICS;
/** D-pad up and down step through these. */
export const ATTACKING: Tactic[] = ['balanced', 'highPress', 'possession', 'direct', 'wide', 'overlap'];
export const DEFENDING: Tactic[] = ['balanced', 'counter', 'deepBlock'];
