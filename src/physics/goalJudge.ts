import type { Vector3 } from 'three';
import { BALL, GOAL } from '../core/config';

export type LineCall = 'goal' | 'out';

/**
 * Watches the ball against the goal plane. The whole ball must be past the rear edge of the line (z = 0),
 * between the posts and under the bar. The crossing point is interpolated, so the call does not depend on
 * where a tick happens to land.
 */
export function judgeLine(prev: Vector3, cur: Vector3): LineCall | null {
  const plane = -BALL.radius;
  if (!(prev.z >= plane && cur.z < plane)) return null;
  const t = (prev.z - plane) / (prev.z - cur.z);
  const x = prev.x + (cur.x - prev.x) * t;
  const y = prev.y + (cur.y - prev.y) * t;
  return Math.abs(x) < GOAL.width / 2 && y < GOAL.height ? 'goal' : 'out';
}
