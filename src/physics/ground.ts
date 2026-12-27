import { Vector3 } from 'three';
import { GOAL, TURF } from '../core/config';
import { Simplex } from '../utils/noise';

/**
 * The real shape of the pitch: a few millimetres of unevenness. Feet are placed on it and the visible
 * turf is built from it. The ball rolls on a true plane, because at this scale the difference is less
 * than the length of the grass, and the surface is exactly level where the ball is placed.
 */
const noise = new Simplex(2024);

export function groundHeight(x: number, z: number): number {
  const d = Math.hypot(x, z - GOAL.spotZ);
  const level = d <= TURF.levelRadius ? 0 : Math.min(1, (d - TURF.levelRadius) / TURF.levelFade);
  if (level === 0) return 0;
  return level * TURF.relief * (1.4 * noise.fbm(x * 0.22, z * 0.22, 2) + 0.35 * noise.at(x * 1.7, z * 1.7));
}

export interface GroundHit {
  /** Contact point on the turf. */
  point: Vector3;
  normal: Vector3;
  /** Height of the ray's origin above the turf; negative when it starts below. */
  distance: number;
}
export const groundHit = (): GroundHit => ({ point: new Vector3(), normal: new Vector3(0, 1, 0), distance: 0 });

/** A ray straight down from `from` to the turf. */
export function castDown(from: Vector3, out: GroundHit): GroundHit {
  const e = 0.03;
  const h = groundHeight(from.x, from.z);
  out.point.set(from.x, h, from.z);
  out.normal.set(groundHeight(from.x - e, from.z) - groundHeight(from.x + e, from.z), 2 * e, groundHeight(from.x, from.z - e) - groundHeight(from.x, from.z + e)).normalize();
  out.distance = from.y - h;
  return out;
}
