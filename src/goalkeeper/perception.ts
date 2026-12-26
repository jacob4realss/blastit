import type { Quaternion, Vector3 } from 'three';
import { Vector3 as V3 } from 'three';
import type { ShooterMotion } from '../animation/shooterMotion';
import { other, type Side } from '../characters/rig';
import { PHYSICS } from '../core/config';

/**
 * Everything a goalkeeper is allowed to know. It is measured from the visible bodies and ball; the
 * type deliberately has no field for aim, power, input or the ball's launch data.
 */
export interface KeeperView {
  running: boolean;
  /** Plant foot is on the ground beside the ball. */
  planted: boolean;
  /** The ball has visibly left the spot. */
  struck: boolean;
  ball: { x: number; y: number; z: number };
  takerFoot: Side;
  /** Distance of the taker's hips from the ball. */
  takerDistance: number;
  /** Heading of the run-up and of the plant foot, radians around +y. */
  approachYaw: number;
  plantYaw: number;
  hipYaw: number;
}

const _v = new V3();
const headingOf = (q: Quaternion) => {
  _v.set(0, 0, 1).applyQuaternion(q);
  return Math.atan2(_v.x, _v.z);
};

export function observe(taker: ShooterMotion, ball: Vector3, spot: Vector3, foot: Side): KeeperView {
  const { rig } = taker;
  const hips = rig.pos[rig.b.hips]!;
  const plant = rig.b[other(foot)].foot;
  return {
    running: taker.phase === 'runup',
    planted: taker.planted,
    struck: ball.distanceTo(spot) > 0.05,
    ball: { x: ball.x, y: ball.y, z: ball.z },
    takerFoot: foot,
    takerDistance: Math.hypot(spot.x - hips.x, spot.z - hips.z),
    approachYaw: Math.atan2(spot.x - hips.x, spot.z - hips.z),
    plantYaw: headingOf(rig.world[plant]!),
    hipYaw: headingOf(rig.world[rig.b.hips]!),
  };
}

/** Remembers where the ball has been seen and extrapolates from sight alone, after a visual delay. */
export class BallTracker {
  private readonly seen: { t: number; x: number; y: number; z: number }[] = [];
  reset(): void {
    this.seen.length = 0;
  }
  see(t: number, b: { x: number; y: number; z: number }): void {
    this.seen.push({ t, ...b });
  }
  /** Where the ball should cross plane z, judged only from sightings at least `delay` old. */
  predict(now: number, z: number, delay: number): { x: number; y: number; eta: number } | null {
    const known = this.seen.filter((s) => s.t <= now - delay);
    const b = known[known.length - 1];
    if (!b) return null;
    let a = known[0]!;
    for (const s of known) if (b.t - s.t >= 0.05) a = s;
    const dt = b.t - a.t;
    if (dt < 0.015) return null;
    const vz = (b.z - a.z) / dt;
    if (vz > -2) return null;
    const vx = (b.x - a.x) / dt;
    const vy = (b.y - a.y) / dt - 0.5 * PHYSICS.gravity * dt;
    const T = (z - b.z) / vz;
    if (T < -0.1) return null;
    let y = b.y + vy * T - 0.5 * PHYSICS.gravity * T * T;
    if (y < 0.11) y = 0.11;
    return { x: b.x + vx * T, y, eta: b.t + T - now };
  }
}
