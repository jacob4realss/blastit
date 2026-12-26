import { clamp } from '../utils/math';

export interface StickTuning {
  deadZone: number;
  outer: number;
  curve: number;
  sensitivity: number;
}

/** Radial dead zone, then a response curve on the magnitude, so direction is never distorted. */
export function shapeStick(x: number, y: number, t: StickTuning): { x: number; y: number } {
  const m = Math.hypot(x, y);
  if (m <= t.deadZone) return { x: 0, y: 0 };
  const n = clamp((m - t.deadZone) / Math.max(1e-3, 1 - t.outer - t.deadZone), 0, 1);
  const k = clamp(Math.pow(n, t.curve) * t.sensitivity, 0, 1) / m;
  return { x: x * k, y: y * k };
}
