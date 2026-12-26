/**
 * The only way anything (gamepad, keyboard, AI, a future network peer) influences a penalty.
 * Plain serialisable data, sampled once per simulation tick.
 */
export interface ShooterCommand {
  /** Aim deflection -1..1; x to the shooter's right, y up. */
  aimX: number;
  aimY: number;
  /** Lateral start position adjustment before charging. */
  startX: number;
  kick: boolean;
  /** Set on the tick the kick button goes down; the value is how long ago that happened, seconds. */
  kickPressedAgo: number | null;
  finesse: boolean;
  chip: boolean;
  slow: number;
  fast: number;
}

export interface KeeperCommand {
  /** World x movement along the line. */
  move: number;
  /** Set once when the dive stick is flicked. World x, y up. */
  dive: { x: number; y: number } | null;
  raise: boolean;
  /** -1 / 1 to point at that side, 0 for none. */
  point: number;
  distract: boolean;
  intimidate: boolean;
}

export const idleShooter = (): ShooterCommand => ({ aimX: 0, aimY: 0, startX: 0, kick: false, kickPressedAgo: null, finesse: false, chip: false, slow: 0, fast: 0 });
export const idleKeeper = (): KeeperCommand => ({ move: 0, dive: null, raise: false, point: 0, distract: false, intimidate: false });
