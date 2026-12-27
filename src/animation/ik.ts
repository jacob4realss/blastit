import { Quaternion, Vector3 } from 'three';
import type { Rig, Side } from '../characters/rig';
import { clamp } from '../utils/math';

const _a = new Vector3();
const _b = new Vector3();
const _q = new Quaternion();

/**
 * FABRIK: forward and backward reaching over joint positions. `points[0]` stays where it is, bone
 * lengths are kept, and each inner joint may bend at most `limits[i]` radians away from its parent bone.
 * Returns the distance still missing between the last joint and the target.
 */
export function fabrik(points: Vector3[], lengths: readonly number[], target: Vector3, limits: readonly number[], iterations = 6): number {
  const n = points.length - 1;
  const root = _b.copy(points[0]!).clone();
  for (let it = 0; it < iterations; it++) {
    points[n]!.copy(target);
    for (let i = n - 1; i >= 0; i--) points[i]!.sub(points[i + 1]!).setLength(lengths[i]!).add(points[i + 1]!);
    points[0]!.copy(root);
    for (let i = 1; i <= n; i++) {
      _a.subVectors(points[i]!, points[i - 1]!).normalize();
      if (i > 1) {
        // A vertebra or a shoulder only turns so far from the bone before it.
        _b.subVectors(points[i - 1]!, points[i - 2]!).normalize();
        const angle = _b.angleTo(_a);
        const max = limits[i - 1]!;
        if (angle > max) {
          _q.setFromUnitVectors(_b, _a);
          _a.copy(_b).applyQuaternion(_q.slerp(IDENTITY, 1 - max / angle));
        }
      }
      points[i]!.copy(points[i - 1]!).addScaledVector(_a, lengths[i - 1]!);
    }
    if (points[n]!.distanceTo(target) < 0.002) break;
  }
  return points[n]!.distanceTo(target);
}
const IDENTITY = new Quaternion();

/**
 * Cyclic coordinate descent for one finger, which can only curl: every joint turns about the same axis,
 * last joint first, until the fingertip rests on the ball. Joints stop at their anatomical limit, so a
 * finger that cannot reach simply lies as close as it can.
 */
export function curlFinger(rig: Rig, side: Side, finger: number, centre: Vector3, radius: number, weight: number): void {
  const chain = rig.b[side].fingers[finger]!;
  const thumb = finger === 0;
  const tip = _tip.subVectors(rig.restPos[chain[2]!]!, rig.restPos[chain[1]!]!).multiplyScalar(0.85).clone();
  const axis = _axis.crossVectors(rig.handDir[side], rig.palm[side]).normalize();
  const max = thumb ? 0.7 : 1.35;
  const angle = [0, 0, 0];
  const base = chain.map((b) => rig.local[b]!.clone());
  const place = () => {
    chain.forEach((b, i) => {
      rig.local[b]!.copy(base[i]!).slerp(IDENTITY, weight).multiply(_q.setFromAxisAngle(axis, angle[i]! * weight));
      rig.updateBone(b);
    });
    return _a.copy(tip).applyQuaternion(rig.world[chain[2]!]!).add(rig.pos[chain[2]!]!);
  };
  for (let it = 0; it < 3; it++)
    for (let j = 2; j >= 0; j--) {
      const end = place();
      const gap = end.distanceTo(centre) - radius;
      if (Math.abs(gap) < 0.002) return;
      const arm = end.distanceTo(rig.pos[chain[j]!]!);
      angle[j] = clamp(angle[j]! + clamp(gap / Math.max(arm, 0.02), -0.5, 0.5) * 0.8, thumb ? -0.2 : -0.12, max);
    }
  place();
}
const _tip = new Vector3();
const _axis = new Vector3();

/** Limits a rotation to `max` radians from rest, keeping its axis. */
export function clampAngle(q: Quaternion, max: number): Quaternion {
  const s = q.w < 0 ? -1 : 1;
  const angle = 2 * Math.acos(clamp(q.w * s, -1, 1));
  return angle > max ? q.slerp(_id.identity(), 1 - max / angle) : q;
}
const _id = new Quaternion();
