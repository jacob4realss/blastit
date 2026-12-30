import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { lat, SIDES, type Rig, type Side } from '../characters/rig';
import { clamp, lerp } from '../utils/math';
import { clampAngle, curlFinger, fabrik } from './ik';

export class FootTarget {
  /** Ankle joint, world space. */
  pos = new Vector3();
  q = new Quaternion();
  toeBend = 0;
  /** 1 while load-bearing: the pelvis yields before a pinned foot may move. */
  pin = 1;
  /** Extra outward turn of the knee, radians. */
  kneeOut = 0;
}

export class ArmTarget {
  /** Hand position relative to the shoulder in chest space, in arm lengths: x outward, y up, z forward. */
  pos = new Vector3(0.18, -0.93, 0.08);
  /** Elbow direction in the same frame. */
  elbow = new Vector3(0.35, -0.2, -1);
  /** Optional world-space hand target (wrist joint). */
  world = new Vector3();
  worldW = 0;
  /** Optional world-space palm normal. */
  palm = new Vector3(0, 0, 1);
  palmW = 0;
  curl = 0.3;
  spread = 0;
  shrug = 0;
  /** 1 lets the palm rest on the head; otherwise hands keep clear of it. */
  onHead = 0;
}

/**
 * Everything the animation system says about a body, in terms an animator would use. Any two poses can
 * be blended, and because feet are world-space targets a blend never drags a planted foot.
 */
export class BodyPose {
  pelvis = new Vector3(0, 1, 0);
  pelvisQ = new Quaternion();
  /** Torso rotation relative to the pelvis: x forward lean, y twist to the left, z lean to the right. */
  spine = new Vector3();
  look = new Vector3(0, 1.5, 5);
  lookW = 0;
  /** Head pitch/yaw/roll added after the look target. */
  head = new Vector3();
  foot = { L: new FootTarget(), R: new FootTarget() };
  arm = { L: new ArmTarget(), R: new ArmTarget() };
  /** Most the hips may drop so that planted feet stay in reach, metres. */
  sink = 9;
  /** A ball in the hands: fingers close onto its surface. */
  grip = { centre: new Vector3(), radius: 0.11, w: 0 };

  copy(o: BodyPose): this {
    return this.blend(o, o, 0);
  }

  blend(a: BodyPose, b: BodyPose, t: number): this {
    this.pelvis.lerpVectors(a.pelvis, b.pelvis, t);
    this.pelvisQ.slerpQuaternions(a.pelvisQ, b.pelvisQ, t);
    this.spine.lerpVectors(a.spine, b.spine, t);
    this.look.lerpVectors(a.look, b.look, t);
    this.lookW = lerp(a.lookW, b.lookW, t);
    this.sink = b.sink;
    this.head.lerpVectors(a.head, b.head, t);
    this.grip.centre.copy(b.grip.w > 0 ? b.grip.centre : a.grip.centre);
    this.grip.w = lerp(a.grip.w, b.grip.w, t);
    for (const s of SIDES) {
      const f = this.foot[s];
      const fa = a.foot[s];
      const fb = b.foot[s];
      f.pos.lerpVectors(fa.pos, fb.pos, t);
      f.q.slerpQuaternions(fa.q, fb.q, t);
      f.toeBend = lerp(fa.toeBend, fb.toeBend, t);
      f.pin = lerp(fa.pin, fb.pin, t);
      f.kneeOut = lerp(fa.kneeOut, fb.kneeOut, t);
      const h = this.arm[s];
      const ha = a.arm[s];
      const hb = b.arm[s];
      h.pos.lerpVectors(ha.pos, hb.pos, t);
      h.elbow.lerpVectors(ha.elbow, hb.elbow, t);
      if (ha.worldW === 0) h.world.copy(hb.world);
      else if (hb.worldW === 0) h.world.copy(ha.world);
      else h.world.lerpVectors(ha.world, hb.world, t);
      h.worldW = lerp(ha.worldW, hb.worldW, t);
      h.palm.lerpVectors(ha.palm, hb.palm, t);
      h.palmW = lerp(ha.palmW, hb.palmW, t);
      h.curl = lerp(ha.curl, hb.curl, t);
      h.spread = lerp(ha.spread, hb.spread, t);
      h.shrug = lerp(ha.shrug, hb.shrug, t);
      h.onHead = lerp(ha.onHead, hb.onHead, t);
    }
    return this;
  }
}

const _e = new Euler();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _qa = new Quaternion();
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _d = new Vector3();
const _p = new Vector3();
const _t = new Vector3();
const _m = new Matrix4();
const _m2 = new Matrix4();
const FWD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
const SIDEWAYS = new Vector3(1, 0, 0);

/** Rotation taking the orthonormalised frame (a0,p0) to (a1,p1). */
export function frameRotation(a0: Vector3, p0: Vector3, a1: Vector3, p1: Vector3, out: Quaternion): Quaternion {
  const basis = (m: Matrix4, a: Vector3, p: Vector3) => {
    _a.copy(a).normalize();
    _b.copy(p).addScaledVector(_a, -p.dot(_a));
    if (_b.lengthSq() < 1e-8) _b.set(_a.y, _a.z, _a.x).addScaledVector(_a, -(_a.y * _a.x + _a.z * _a.y + _a.x * _a.z));
    _b.normalize();
    _c.crossVectors(_a, _b);
    return m.makeBasis(_a, _b, _c);
  };
  basis(_m, a1, p1);
  basis(_m2, a0, p0);
  return out.setFromRotationMatrix(_m.multiply(_m2.transpose()));
}

/** Ankle target for a foot resting on the ground. x,z is the ball of the foot; pitch > 0 lifts the heel, < 0 the toes. */
export function placeFoot(rig: Rig, f: FootTarget, side: Side, x: number, y: number, z: number, yaw: number, pitch = 0, roll = 0): void {
  f.q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ'));
  const toe = rig.offset[rig.b[side].toe]!;
  if (pitch >= 0) {
    f.pos.copy(toe).applyQuaternion(f.q).negate().add(_t.set(x, y + rig.toeHeight, z));
    f.toeBend = -pitch;
  } else {
    // Pivot on the heel: find it for the flat foot, then hang the rotated foot off it.
    const heel = _p.set(0, -rig.ankleHeight, -0.05);
    _q.setFromAxisAngle(UP, yaw);
    f.pos.copy(toe).applyQuaternion(_q).negate().add(_t.set(x, y + rig.toeHeight, z));
    f.pos.add(_t.copy(heel).applyQuaternion(_q)).sub(_t.copy(heel).applyQuaternion(f.q));
    f.toeBend = 0;
  }
}

const REACH = 0.9985;

function twoBone(rig: Rig, upper: number, lower: number, end: number, target: Vector3, pole: Vector3, restPole: Vector3): number {
  const origin = rig.pos[upper]!;
  const l1 = rig.offset[lower]!.length();
  const l2 = rig.offset[end]!.length();
  _d.subVectors(target, origin);
  const want = Math.max(_d.length(), 1e-4);
  const d = clamp(want, Math.abs(l1 - l2) * 1.05 + 0.02, (l1 + l2) * REACH);
  _d.divideScalar(want);
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, 1, 0).addScaledVector(_d, -_d.y);
  _p.normalize();
  const cos = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sin = Math.sqrt(1 - cos * cos);
  const dirU = new Vector3().copy(_d).multiplyScalar(cos).addScaledVector(_p, sin);
  const knee = new Vector3().copy(origin).addScaledVector(dirU, l1);
  const dirL = new Vector3().copy(origin).addScaledVector(_d, d).sub(knee);
  const polePerp = _p.clone();
  rig.setWorld(upper, frameRotation(rig.offset[lower]!, restPole, dirU, polePerp, _qa));
  rig.updateBone(lower);
  rig.setWorld(lower, frameRotation(rig.offset[end]!, restPole, dirL, polePerp, _qa));
  rig.updateBone(end);
  return want - d;
}

/** Turns a BodyPose into joint rotations: FK torso, two-bone IK limbs, look-at head, curled fingers. */
export function solveBody(rig: Rig, pose: BodyPose): void {
  const { b } = rig;
  rig.root.copy(pose.pelvis);
  // Pinned feet win over the pelvis: drop or shift it until both legs can reach.
  const lowest = pose.pelvis.y - pose.sink;
  for (let it = 0; it < 3; it++) {
    for (const s of SIDES) {
      const f = pose.foot[s];
      if (f.pin < 0.5) continue;
      _t.copy(rig.offset[b[s].thigh]!).applyQuaternion(pose.pelvisQ).add(rig.root);
      _t.sub(f.pos);
      const over = _t.length() - (rig.len.thigh + rig.len.shin) * REACH;
      if (over > 0) {
        // Prefer sinking to sliding sideways.
        _t.normalize();
        rig.root.y = Math.max(Math.min(lowest, rig.root.y), rig.root.y - over / Math.max(0.5, _t.y));
      }
    }
  }
  rig.setWorld(b.hips, pose.pelvisQ);

  for (const [i, k] of [[b.spine, 0.3], [b.spine1, 0.3], [b.chest, 0.4]] as const) {
    rig.local[i]!.setFromEuler(_e.set(pose.spine.x * k, pose.spine.y * k, -pose.spine.z * k, 'YXZ'));
    rig.updateBone(i);
  }
  for (const s of SIDES) stretchTorso(rig, pose, s);
  const chestQ = rig.world[b.chest]!;

  // Head: aim at the look target within human limits, neck sharing the turn.
  rig.local[b.neck]!.identity();
  rig.updateBone(b.neck);
  rig.updateBone(b.head);
  let yaw = 0;
  let pitch = 0;
  if (pose.lookW > 0) {
    _t.copy(pose.look).sub(rig.pos[b.head]!).applyQuaternion(_q.copy(chestQ).invert());
    yaw = clamp(Math.atan2(_t.x, _t.z), -1.25, 1.25) * pose.lookW;
    pitch = clamp(-Math.atan2(_t.y, Math.hypot(_t.x, _t.z)), -0.7, 0.75) * pose.lookW;
  }
  const hx = pitch + pose.head.x;
  const hy = yaw + pose.head.y;
  rig.local[b.neck]!.setFromEuler(_e.set(hx * 0.4, hy * 0.4, -pose.head.z * 0.4, 'YXZ'));
  rig.updateBone(b.neck);
  rig.local[b.head]!.setFromEuler(_e.set(hx * 0.6, hy * 0.6, -pose.head.z * 0.6, 'YXZ'));
  rig.updateBone(b.head);

  for (const s of SIDES) {
    const q = b[s];
    rig.local[q.eye]!.identity();
    rig.updateBone(q.eye);
    solveLeg(rig, pose, s);
    solveArm(rig, pose, s, chestQ);
  }
}

/** Most the torso will bend after a hand that cannot reach, radians per arm. */
const TORSO_REACH = 0.24;
const chain = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const links = [0, 0, 0, 0, 0];

/** When a hand cannot get to its target, the spine and shoulder go after it: FABRIK over hips to wrist. */
function stretchTorso(rig: Rig, pose: BodyPose, s: Side): void {
  const a = pose.arm[s];
  if (a.worldW < 0.5) return;
  const q = rig.b[s];
  const joints = [rig.b.hips, rig.b.spine1, rig.b.chest, q.upperarm, q.forearm, q.hand];
  for (const i of [q.clavicle, q.upperarm, q.forearm, q.hand]) rig.updateBone(i);
  const shoulder = rig.pos[q.upperarm]!;
  const L = rig.len.upperarm + rig.len.forearm;
  const missing = shoulder.distanceTo(a.world) - L * REACH - 0.05;
  if (missing <= 0) return;
  joints.forEach((j, i) => chain[i]!.copy(rig.pos[j]!));
  // Start from an arm already pointing at the target, so the solver only has to spend the spine.
  _t.subVectors(a.world, shoulder).normalize();
  chain[4]!.copy(shoulder).addScaledVector(_t, rig.len.upperarm);
  chain[5]!.copy(chain[4]!).addScaledVector(_t, rig.len.forearm);
  for (let i = 0; i < 5; i++) links[i] = chain[i]!.distanceTo(chain[i + 1]!);
  fabrik(chain, links, a.world, [0, 0.3, 0.35, 1.6, 3, 2.6]);
  _a.subVectors(shoulder, chain[0]!).normalize();
  _b.subVectors(chain[3]!, chain[0]!).normalize();
  const bend = clampAngle(_q.setFromUnitVectors(_a, _b), TORSO_REACH * clamp((a.worldW - 0.5) * 2, 0, 1)).clone();
  const bones = [rig.b.spine, rig.b.spine1, rig.b.chest];
  const target = bones.map((i) => rig.world[i]!.clone());
  bones.forEach((i, k) => rig.setWorld(i, target[k]!.premultiply(_q2.identity().slerp(bend, [0.35, 0.7, 1][k]!))));
}

/** Ankle range, radians: toes toward the shin and away from it. */
const ANKLE = { up: 0.7, down: 1.1 };

function solveLeg(rig: Rig, pose: BodyPose, s: Side): void {
  const q = rig.b[s];
  const f = pose.foot[s];
  rig.updateBone(q.thigh);
  // The knee tracks between where the pelvis and the toes point.
  _t.copy(FWD).applyQuaternion(pose.pelvisQ);
  const pole = new Vector3().copy(FWD).applyQuaternion(f.q);
  pole.y = Math.max(pole.y, -0.2);
  pole.multiplyScalar(0.6).add(_t);
  _t.set(lat(s), 0, 0).applyQuaternion(pose.pelvisQ);
  pole.addScaledVector(_t, 0.06 + f.kneeOut);
  twoBone(rig, q.thigh, q.shin, q.foot, f.pos, pole, FWD);
  if (f.pin < 0.5) {
    // A foot in the air obeys the ankle; one on the ground obeys the ground.
    _q.copy(rig.world[q.shin]!).invert().multiply(f.q);
    _t.copy(FWD).applyQuaternion(_q);
    const point = Math.atan2(-_t.y, _t.z);
    const over = point - clamp(point, -ANKLE.up, ANKLE.down);
    if (over !== 0) f.q.copy(rig.world[q.shin]!).multiply(_q.premultiply(_qa.setFromAxisAngle(SIDEWAYS, -over)));
  }
  rig.setWorld(q.foot, f.q);
  rig.local[q.toe]!.setFromEuler(_e.set(clamp(f.toeBend, -0.95, 0.3), 0, 0));
  rig.updateBone(q.toe);
}

const HEAD_CLEARANCE = 0.25;
const FOREARM_ROLL = 1.8;
const _t2 = new Vector3();
const _qa2 = new Quaternion();

function solveArm(rig: Rig, pose: BodyPose, s: Side, chestQ: Quaternion): void {
  const q = rig.b[s];
  const a = pose.arm[s];
  const m = lat(s);
  const L = rig.len.upperarm + rig.len.forearm;
  // Clavicle follows the hand: up when reaching high, forward when reaching across.
  rig.updateBone(q.clavicle);
  rig.updateBone(q.upperarm);
  const target = new Vector3(a.pos.x * m, a.pos.y, a.pos.z).multiplyScalar(L).applyQuaternion(chestQ).add(rig.pos[q.upperarm]!);
  if (a.worldW > 0) target.lerp(a.world, a.worldW);
  // Hands never pass through the skull: slide the wrist round a sphere that leaves room for the palm.
  const skull = _c.set(0, 0.1, 0.03).applyQuaternion(rig.world[rig.b.head]!).add(rig.pos[rig.b.head]!);
  _t.subVectors(target, skull);
  const near = _t.length();
  const clear = HEAD_CLEARANCE - 0.09 * a.onHead;
  if (near < clear) target.copy(skull).addScaledVector(_t.lengthSq() > 1e-6 ? _t.normalize() : _t.set(m, 0, 0).applyQuaternion(chestQ), clear);
  _t.subVectors(target, rig.pos[q.upperarm]!).applyQuaternion(_q.copy(chestQ).invert()).divideScalar(L);
  const lift = clamp(_t.y * 0.38 + 0.12, 0, 0.5) + a.shrug;
  const fwd = clamp(_t.z * 0.28, -0.15, 0.3);
  rig.local[q.clavicle]!.setFromEuler(_e.set(0, -fwd * m, lift * m, 'YXZ'));
  rig.updateBone(q.clavicle);
  rig.updateBone(q.upperarm);
  const pole = new Vector3(a.elbow.x * m, a.elbow.y, a.elbow.z).applyQuaternion(chestQ);
  const restPole = rig.elbowFold[s].clone().negate();
  twoBone(rig, q.upperarm, q.forearm, q.hand, target, pole, restPole);

  // Hand: continue the forearm, then turn the palm where asked, within wrist limits.
  const fore = rig.world[q.forearm]!;
  const handQ = _q2.copy(fore);
  if (a.palmW > 0) {
    const dir = new Vector3().copy(rig.handDir[s]).applyQuaternion(fore);
    const want = new Quaternion();
    frameRotation(rig.handDir[s], rig.palm[s], dir, a.palm, want);
    handQ.slerp(want, a.palmW);
  }
  const local = _qa.copy(fore).invert().multiply(handQ);
  // Share the roll between forearm and wrist so the skin does not wring at the joint.
  const axis = _t.copy(rig.offset[q.hand]!).normalize();
  let proj = axis.x * local.x + axis.y * local.y + axis.z * local.z;
  let real = local.w;
  if (real < 0) (proj = -proj), (real = -real);
  // A forearm turns about a hundred degrees either way and no further.
  const roll = 2 * Math.atan2(proj, real);
  const excess = roll - clamp(roll, -FOREARM_ROLL, FOREARM_ROLL);
  if (excess !== 0) {
    _t2.copy(axis).applyQuaternion(fore);
    handQ.premultiply(_qa2.setFromAxisAngle(_t2, -excess));
    proj = Math.sin((roll - excess) / 2);
    real = Math.cos((roll - excess) / 2);
  }
  rig.local[q.twist]!.set(axis.x * proj, axis.y * proj, axis.z * proj, real).normalize().slerp(_q.identity(), 0.4);
  rig.updateBone(q.twist);
  rig.setWorld(q.hand, handQ);
  const curlAxis = _c.crossVectors(rig.handDir[s], rig.palm[s]).normalize().clone();
  // A fist closes the thumb across the fingers, not alongside them.
  const thumbChain = q.fingers[0]!;
  const across = _d.subVectors(rig.restPos[q.fingers[4]![0]!]!, rig.restPos[q.fingers[1]![0]!]!).normalize().addScaledVector(rig.palm[s], 0.9);
  const thumbAxis = new Vector3().subVectors(rig.restPos[thumbChain[2]!]!, rig.restPos[thumbChain[0]!]!).cross(across).normalize();
  q.fingers.forEach((chain, fi) => {
    chain.forEach((bone, k) => {
      const thumb = fi === 0;
      const amount = thumb ? a.curl * [0.3, 0.45, 0.6][k]! : a.curl * [1.15, 1.45, 0.9][k]! * (1 + (fi - 2) * 0.05);
      rig.local[bone]!.setFromAxisAngle(thumb ? thumbAxis : curlAxis, amount);
      if (k === 0 && a.spread !== 0) rig.local[bone]!.premultiply(_q.setFromAxisAngle(rig.palm[s], (fi - 2) * 0.11 * a.spread * (thumb ? 1.8 : 1) * spreadSign(rig, s)));
      rig.updateBone(bone);
    });
  });
  const { grip } = pose;
  if (grip.w > 0.01 && rig.pos[q.hand]!.distanceTo(grip.centre) < grip.radius + 0.16) for (let fi = 1; fi < 5; fi++) curlFinger(rig, s, fi, grip.centre, grip.radius + 0.009, grip.w);
}

function spreadSign(rig: Rig, s: Side): number {
  // Turning about the palm normal must fan the index finger away from the little finger on both hands.
  const q = rig.b[s];
  const across = _d.subVectors(rig.restPos[q.fingers[4]![0]!]!, rig.restPos[q.fingers[1]![0]!]!);
  return Math.sign(_a.crossVectors(rig.palm[s], rig.handDir[s]).dot(across)) || 1;
}
