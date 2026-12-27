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

export const PAD_GLYPH = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '↑', '↓', '←', '→', 'PS', 'Pad'];
export const keyGlyph = (code: string): string =>
  code
    .replace(/^Key|^Digit/, '')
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
