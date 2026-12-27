import { Quaternion, Vector3 } from 'three';
import { SIDES, type Rig, type Side } from '../characters/rig';
import { GROUNDING } from '../core/config';
import { castDown, groundHit } from '../physics/ground';
import { bump, clamp, ramp, smooth } from '../utils/math';
import { BodyPose } from './bodyPose';

interface FootState {
  locked: boolean;
  /** World position the planted part of the sole is held at. */
  x: number;
  z: number;
  /** The heel carries the foot while the toes are up, the ball of the foot otherwise. */
  onHeel: boolean;
  /** 0..1 progress of a corrective step, or -1. */
  step: number;
  fromX: number;
  fromZ: number;
  tilt: Quaternion;
}

const UP = new Vector3(0, 1, 0);
/** Share of body mass near each joint, for the centre of mass. */
const MASS = { hips: 0.15, spine1: 0.17, chest: 0.2, head: 0.08, upperarm: 0.028, forearm: 0.022, thigh: 0.1, shin: 0.045, foot: 0.005 };

/**
 * Suspension for a body: rays from heel, ball and toe find the turf, the foot settles onto it, a planted
 * foot is held in world space, and the hips ride on a damped spring that gives with every footfall.
 * Runs between the animation and the joint solver, so it works for every motion alike.
 */
export class Grounding {
  /** Only for measurements: compare with and without. */
  static enabled = true;
  readonly pose = new BodyPose();
  /** Compression of the hips, metres, for tests and diagnostics. */
  sink = 0;
  private sinkV = 0;
  private readonly foot: Record<Side, FootState> = { L: state(), R: state() };
  private readonly balance = new Vector3();
  private readonly lastPelvis = new Vector3();
  private readonly heel: Vector3;
  private readonly tip: Record<Side, Vector3>;
  private still = 0;

  constructor(private readonly rig: Rig) {
    this.heel = new Vector3(0, -rig.ankleHeight, -0.05);
    const toe = (s: Side) => rig.offset[rig.b[s].toe]!;
    const tip = (s: Side) => new Vector3(toe(s).x, toe(s).y - rig.toeHeight, toe(s).z + 0.075);
    this.tip = { L: tip('L'), R: tip('R') };
  }

  /** The heel, or the ball of the foot: that is directly under the toe joint however far the heel is up. */
  private sole(s: Side, f: { pos: Vector3; q: Quaternion }, heel: boolean, out: Vector3): Vector3 {
    if (heel) return out.copy(this.heel).applyQuaternion(f.q).add(f.pos);
    out.copy(this.rig.offset[this.rig.b[s].toe]!).applyQuaternion(f.q).add(f.pos);
    out.y -= this.rig.toeHeight;
    return out;
  }

  /** Forget all contacts, for a teleport. */
  reset(): void {
    this.sink = this.sinkV = this.still = 0;
    this.balance.set(0, 0, 0);
    for (const s of SIDES) Object.assign(this.foot[s], { locked: false, step: -1 });
  }

  apply(from: BodyPose, dt: number): BodyPose {
    if (!Grounding.enabled) return from;
    const p = this.pose.copy(from);
    let settle = 0;
    let planted = 0;
    _support.set(0, 0, 0);
    for (const s of SIDES) {
      const f = p.foot[s];
      const st = this.foot[s];
      const pinned = f.pin > 0.5;
      const toesUp = _v.set(0, 0, 1).applyQuaternion(f.q).y > 0.02;
      const at = this.sole(s, f, toesUp, _at);
      if (pinned) {
        if (!st.locked) {
          // Touchdown: the hips give a little, more the faster they were travelling.
          if (this.still > 0) this.sinkV -= GROUNDING.footfall * clamp(_d.subVectors(p.pelvis, this.lastPelvis).length() / Math.max(dt, 1e-4) / 4, 0, 1);
          Object.assign(st, { locked: true, x: at.x, z: at.z, onHeel: toesUp, step: -1 });
        } else if (st.onHeel !== toesUp) {
          // Rolling over the foot: carry the hold from one part of the sole to the other.
          const other = this.sole(s, f, st.onHeel, _d);
          st.x += at.x - other.x;
          st.z += at.z - other.z;
          st.onHeel = toesUp;
        }
        const drift = Math.hypot(at.x - st.x, at.z - st.z);
        const other = this.foot[s === 'L' ? 'R' : 'L'];
        if (st.step < 0 && drift > GROUNDING.stepAt && (other.step < 0 || drift > GROUNDING.stepAt * 2.2)) {
          st.step = 0;
          st.fromX = st.x;
          st.fromZ = st.z;
        }
        let lift = 0;
        if (st.step >= 0) {
          // Too far from where the body now wants the foot: pick it up and put it there.
          st.step += dt / GROUNDING.stepTime;
          const k = smooth(st.step);
          st.x = st.fromX + (at.x - st.fromX) * k;
          st.z = st.fromZ + (at.z - st.fromZ) * k;
          lift = bump(0, 1, st.step) * GROUNDING.stepLift;
          if (st.step >= 1) st.step = -1;
        }
        f.pos.x += st.x - at.x;
        f.pos.z += st.z - at.z;
        f.pos.y += lift;
        if (st.step < 0) {
          _support.add(_v.set(st.x, 0, st.z));
          planted++;
        } else f.pin = 0;
      } else {
        st.locked = false;
        st.step = -1;
      }

      // Rays from the three parts of the sole. Near the turf the foot takes on its height and slope.
      this.sole(s, f, toesUp, _p);
      const main = castDown(_p, _hit);
      const near = pinned ? 1 : 1 - ramp(0.03, 0.3, main.distance);
      const height = main.point.y;
      const want = _q.setFromUnitVectors(UP, main.normal);
      st.tilt.slerp(want, (1 - Math.exp(-GROUNDING.tiltRate * dt)) * (pinned ? 1 : 0.5));
      if (near > 0) {
        f.pos.sub(_p).applyQuaternion(_q.copy(st.tilt).slerp(IDENTITY, 1 - near)).add(_p);
        f.q.premultiply(_q);
        f.pos.y += height * near;
        settle += height * near * 0.5;
      }
      let deepest = Math.min(0, castDown(this.sole(s, f, true, _p), _hit).distance, castDown(this.sole(s, f, false, _p), _hit).distance);
      // Bent toes lie flat on the turf, so the tip only counts for a straight foot.
      if (f.toeBend > -0.05) deepest = Math.min(deepest, castDown(_p.copy(this.tip[s]).applyQuaternion(f.q).add(f.pos), _hit).distance);
      f.pos.y -= deepest;
    }

    // Damped spring under the hips.
    const a = (settle - this.sink) * GROUNDING.stiffness - this.sinkV * GROUNDING.damping;
    this.sinkV += a * dt;
    this.sink = clamp(this.sink + this.sinkV * dt, -GROUNDING.maxSink, GROUNDING.maxSink);
    p.pelvis.y += this.sink;

    // Standing still, the hips drift until the centre of mass is over the feet.
    const speed = _d.subVectors(p.pelvis, this.lastPelvis).setY(0).length() / Math.max(dt, 1e-4);
    this.lastPelvis.copy(p.pelvis);
    this.still = planted === 2 && speed < 0.5 ? this.still + dt : 0.001;
    const target = _d.set(0, 0, 0);
    if (planted === 2 && this.still > 0.3) {
      centreOfMass(this.rig, target).negate().addScaledVector(_support, 0.5).setY(0).add(this.balance);
      target.clampLength(0, GROUNDING.maxBalance);
    }
    this.balance.lerp(target, 1 - Math.exp(-GROUNDING.balanceRate * dt));
    p.pelvis.x += this.balance.x;
    p.pelvis.z += this.balance.z;
    return p;
  }
}

export function centreOfMass(rig: Rig, out: Vector3): Vector3 {
  const { b, pos } = rig;
  out.set(0, 0, 0);
  let m = 0;
  const add = (i: number, w: number) => {
    out.addScaledVector(pos[i]!, w);
    m += w;
  };
  add(b.hips, MASS.hips);
  add(b.spine1, MASS.spine1);
  add(b.chest, MASS.chest);
  add(b.head, MASS.head);
  for (const s of SIDES) {
    const q = b[s];
    add(q.forearm, MASS.upperarm);
    add(q.hand, MASS.forearm);
    add(q.thigh, MASS.thigh * 0.55);
    add(q.shin, MASS.thigh * 0.45 + MASS.shin * 0.55);
    add(q.foot, MASS.shin * 0.45 + MASS.foot);
  }
  return out.divideScalar(m);
}

/** How far a lying or falling body has to be raised so that no hip, knee, elbow or head is inside the turf. */
export function penetration(rig: Rig): number {
  let up = 0;
  const test = (i: number, radius: number) => {
    up = Math.max(up, radius - castDown(rig.pos[i]!, _hit).distance);
  };
  const { b } = rig;
  test(b.hips, 0.1);
  test(b.chest, 0.1);
  test(b.head, 0.09);
  for (const s of SIDES) {
    test(b[s].thigh, 0.075);
    test(b[s].shin, 0.055);
    test(b[s].upperarm, 0.055);
    test(b[s].forearm, 0.042);
    test(b[s].hand, 0.03);
  }
  return up;
}

const state = (): FootState => ({ locked: false, x: 0, z: 0, onHeel: false, step: -1, fromX: 0, fromZ: 0, tilt: new Quaternion() });
const IDENTITY = new Quaternion();
const _hit = groundHit();
const _v = new Vector3();
const _p = new Vector3();
const _at = new Vector3();
const _d = new Vector3();
const _q = new Quaternion();
const _support = new Vector3();
