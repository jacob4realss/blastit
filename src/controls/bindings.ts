export const ACTIONS = ['kick', 'finesse', 'chip', 'slow', 'fast', 'nextTaker', 'confirm', 'pause', 'reticle', 'raise', 'point', 'distract', 'intimidate'] as const;
export type Action = (typeof ACTIONS)[number];
/** Keyboard needs keys where a pad has sticks. */
export const AXES = ['left', 'right', 'up', 'down', 'startLeft', 'startRight'] as const;
export type Axis = (typeof AXES)[number];

export const ACTION_LABEL: Record<Action | Axis, string> = {
  kick: 'Kick: press on green, hold for power (keeper: dive)',
  finesse: 'Finesse modifier',
  chip: 'Panenka modifier',
  slow: 'Slow run-up',
  fast: 'Quicken run-up',
  nextTaker: 'Change taker',
  confirm: 'Confirm / skip',
  pause: 'Pause',
  reticle: 'Show or hide reticle',
  raise: 'Keeper: raise arms',
  point: 'Keeper: point',
  distract: 'Keeper: distract',
  intimidate: 'Keeper: intimidate',
  left: 'Aim / move left',
  right: 'Aim / move right',
  up: 'Aim up',
  down: 'Aim down',
  startLeft: 'Start position left',
  startRight: 'Start position right',
};

export type PadMap = Record<Action, number>;
export type KeyMap = Record<Action | Axis, string>;

/** Standard-mapping button indices. On a DualShock 4: 0 Cross, 1 Circle, 2 Square, 3 Triangle, 4/5 L1 R1, 6/7 L2 R2. */
export const DEFAULT_PAD: PadMap = { kick: 1, finesse: 5, chip: 4, slow: 6, fast: 7, nextTaker: 7, confirm: 0, pause: 9, reticle: 12, raise: 3, point: 2, distract: 1, intimidate: 0 };

export const DEFAULT_KEYS: [KeyMap, KeyMap] = [
  { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', startLeft: 'KeyZ', startRight: 'KeyX', kick: 'Space', finesse: 'ShiftLeft', chip: 'KeyC', slow: 'KeyQ', fast: 'KeyE', nextTaker: 'KeyR', confirm: 'Enter', pause: 'Escape', reticle: 'KeyH', raise: 'Digit1', point: 'Digit2', distract: 'Digit3', intimidate: 'Digit4' },
  { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', startLeft: 'Delete', startRight: 'PageDown', kick: 'ShiftRight', finesse: 'Slash', chip: 'Period', slow: 'Comma', fast: 'KeyM', nextTaker: 'Backslash', confirm: 'Enter', pause: 'Escape', reticle: 'KeyH', raise: 'Digit7', point: 'Digit8', distract: 'Digit9', intimidate: 'Digit0' },
];

/** Eleven-a-side play. Names follow a PlayStation pad; every input can be moved to another button or key. */
export const FOOTBALL_BUTTONS = ['cross', 'circle', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2', 'l3', 'r3', 'up', 'down', 'left', 'right', 'pad'] as const;
export type FootballButton = (typeof FOOTBALL_BUTTONS)[number];
export const FOOTBALL_AXES = ['moveUp', 'moveDown', 'moveLeft', 'moveRight', 'skillUp', 'skillDown', 'skillLeft', 'skillRight'] as const;
export type FootballAxis = (typeof FOOTBALL_AXES)[number];
export const FOOTBALL_LABEL: Record<FootballButton | FootballAxis, string> = {
  cross: 'Short pass / contain',
  circle: 'Shoot / standing tackle',
  square: 'Lob, cross / sliding tackle',
  triangle: 'Through ball / goalkeeper out',
  l1: 'Send a runner / switch player',
  r1: 'Close control, finesse, call for support / second presser',
  l2: 'Shield / jockey',
  r2: 'Sprint',
  l3: 'Player lock, together with the next one',
  r3: 'Lift the ball / goalkeeper to the far post',
  up: 'Attacking tactic',
  down: 'Defensive tactic',
  left: 'More defensive mentality',
  right: 'More attacking mentality',
  pad: 'Take over the goalkeeper',
  moveUp: 'Move up',
  moveDown: 'Move down',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  skillUp: 'Skill stick up',
  skillDown: 'Skill stick down',
  skillLeft: 'Skill stick left',
  skillRight: 'Skill stick right',
};
export type FootballPad = Record<FootballButton, number>;
export type FootballKeys = Record<FootballButton | FootballAxis, string>;
export const DEFAULT_FOOTBALL_PAD: FootballPad = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15, pad: 17 };
export const DEFAULT_FOOTBALL_KEYS: [FootballKeys, FootballKeys] = [
  { moveUp: 'KeyW', moveDown: 'KeyS', moveLeft: 'KeyA', moveRight: 'KeyD', skillUp: 'ArrowUp', skillDown: 'ArrowDown', skillLeft: 'ArrowLeft', skillRight: 'ArrowRight', cross: 'KeyK', circle: 'KeyL', square: 'KeyJ', triangle: 'KeyI', l1: 'KeyQ', r1: 'KeyE', l2: 'KeyC', r2: 'ShiftLeft', l3: 'KeyZ', r3: 'KeyX', up: 'Digit1', down: 'Digit2', left: 'Digit3', right: 'Digit4', pad: 'KeyF' },
  { moveUp: 'ArrowUp', moveDown: 'ArrowDown', moveLeft: 'ArrowLeft', moveRight: 'ArrowRight', skillUp: 'Home', skillDown: 'End', skillLeft: 'Delete', skillRight: 'PageDown', cross: 'Numpad2', circle: 'Numpad6', square: 'Numpad4', triangle: 'Numpad8', l1: 'Numpad7', r1: 'Numpad9', l2: 'Numpad0', r2: 'ShiftRight', l3: 'Numpad1', r3: 'Numpad3', up: 'Digit7', down: 'Digit8', left: 'Digit9', right: 'Digit0', pad: 'NumpadAdd' },
];

export const PAD_GLYPH = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→', 'PS', 'Touchpad'];
export const keyGlyph = (code: string): string =>
  code
    .replace(/^Key|^Digit/, '')
    .replace('Numpad', 'Num ')
    .replace('ShiftLeft', 'L Shift')
    .replace('ShiftRight', 'R Shift')
    .replace('ArrowLeft', '←')
    .replace('ArrowRight', '→')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
    .replace('Escape', 'Esc')
    .replace('Slash', '/')
    .replace('Period', '.')
    .replace('Comma', ',');
