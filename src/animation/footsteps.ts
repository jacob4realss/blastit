import { Quaternion, Vector3 } from 'three';
import { lat, SIDES, type Rig, type Side } from '../characters/rig';
import { bump, clamp, lerp, ramp, smooth, smoother } from '../utils/math';
import { placeFoot, type BodyPose } from './bodyPose';

/** One foot contact: where the ball of the foot lands, and when it is on the ground (plan time). */
export interface Step {
  side: Side;
  x: number;
  z: number;
  yaw: number;
  down: number;
  up: number;
}

const UP = new Vector3(0, 1, 0);
const _q = new Quaternion();

/**
 * Locomotion as a list of footfalls. Feet are exactly still while down; the pelvis, spine and arms are
 * derived from where the feet are, so any tempo change of plan time stays grounded.
 */
export class StepPlan {
  private readonly bySide: { L: Step[]; R: Step[] };
  private readonly px: number[][];
  readonly end: number;

  constructor(
    readonly steps: Step[],
    /** 0 = walk, 1 = full run-up. */
    readonly run: number,
    private readonly stepWidth = 0.1,
  ) {
    steps.sort((a, b) => a.down - b.down);
    this.bySide = { L: steps.filter((s) => s.side === 'L'), R: steps.filter((s) => s.side === 'R') };
    this.end = steps[steps.length - 1]!.down;
    // Pelvis passes over each supporting foot (pulled toward the midline) at mid-stance.
    const keys: number[][] = [];
    for (const s of steps) {
      const inward = -lat(s.side) * this.stepWidth * 0.75;
      const c = Math.cos(s.yaw);
      const sn = Math.sin(s.yaw);
      const up = Math.min(s.up, s.down + 0.5);
      const mid = s.down + (up - s.down) * 0.45;
      const back = 0.09; // the ball of the foot is ahead of the ankle
      const key = [mid, s.x + c * inward - sn * back, s.z - sn * inward - c * back, s.yaw];
      const last = keys[keys.length - 1];
      if (last && key[0]! - last[0]! < 0.02) {
        // Both feet down together: stand between them.
        for (let i = 1; i < 4; i++) last[i] = (last[i]! + key[i]!) / 2;
      } else keys.push(key);
    }
    this.px = keys;
  }

  private pelvisAt(t: number): [number, number, number, number, number] {
    const k = this.px;
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1]![0]!) i++;
    const a = k[i]!;
    const b = k[Math.min(i + 1, k.length - 1)]!;
    const p = k[Math.max(0, i - 1)]!;
    const n = k[Math.min(k.length - 1, i + 2)]!;
    const dt = Math.max(1e-6, b[0]! - a[0]!);
    const u = clamp((t - a[0]!) / dt, 0, 1);
    const h = (c: number) => {
      const ma = i === 0 ? 0 : ((b[c]! - p[c]!) / Math.max(1e-6, b[0]! - p[0]!)) * dt;
      const mb = i >= k.length - 2 ? 0 : ((n[c]! - a[c]!) / Math.max(1e-6, n[0]! - a[0]!)) * dt;
      const u2 = u * u;
      const u3 = u2 * u;
      const v = (2 * u3 - 3 * u2 + 1) * a[c]! + (u3 - 2 * u2 + u) * ma + (-2 * u3 + 3 * u2) * b[c]! + (u3 - u2) * mb;
      const d = ((6 * u2 - 6 * u) * a[c]! + (3 * u2 - 4 * u + 1) * ma + (-6 * u2 + 6 * u) * b[c]! + (3 * u2 - 2 * u) * mb) / dt;
      return [v, d] as const;
    };
    const [x, vx] = h(1);
    const [z, vz] = h(2);
    return [x, z, h(3)[0], vx, vz];
  }

  evaluate(rig: Rig, t: number, pose: BodyPose): void {
    const [x, z, yaw, vx, vz] = this.pelvisAt(t);
    const speed = Math.hypot(vx, vz);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const along = vx * fx + vz * fz;
    const run = this.run * ramp(0.6, 3.2, speed);
    const rel = { L: 0, R: 0 };
    let airborne = 1;
    let support = 0;

    for (const s of SIDES) {
      const list = this.bySide[s];
      let i = 0;
      while (i < list.length - 1 && t >= list[i + 1]!.down) i++;
      const cur = list[i]!;
      const next = list[i + 1];
      const f = pose.foot[s];
      const push = lerp(0.5, 0.95, run) * ramp(0.2, 1.4, Math.abs(along)) * (along < -0.1 ? 0.7 : 1);
      const strike = -lerp(0.32, 0.12, run) * ramp(0.4, 1.3, along);
      const stance = Math.max(0.05, cur.up - cur.down);
      let bx = cur.x;
      let bz = cur.z;
      if (t <= cur.up || !next) {
        const k = (t - cur.down) / stance;
        const landing = i > 0 ? strike * (1 - ramp(0, 0.16, k)) : 0;
        const heel = next ? push * smooth((k - 0.62) / 0.38) : 0;
        placeFoot(rig, f, s, cur.x, 0, cur.z, cur.yaw, heel > 0 ? heel : landing);
        f.pin = 1;
        airborne = 0;
        support += (s === 'L' ? 1 : -1) * (1 - Math.abs(clamp(k, 0, 1) - 0.45));
      } else {
        const u = clamp((t - cur.up) / Math.max(0.01, next.down - cur.up), 0, 1);
        const e = lerp(smooth(u), smoother(u), 0.35);
        bx = lerp(cur.x, next.x, e);
        bz = lerp(cur.z, next.z, e);
        const stride = Math.hypot(next.x - cur.x, next.z - cur.z);
        const lift = (lerp(0.05, 0.2, run) + 0.035 * Math.min(1, stride)) * Math.pow(bump(0, 1, u), 0.9) * (along < 0 ? 0.5 : 1);
        const recover = lerp(0.55, 1.15, run) * bump(0, 0.75, u) * clamp(stride, 0, 1) * (along < 0 ? 0.4 : 1);
        const pitch = push * (1 - ramp(0, 0.5, u)) + recover * 0.55 + strike * ramp(0.62, 1, u);
        placeFoot(rig, f, s, bx, lift, bz, lerp(cur.yaw, next.yaw, smooth(u)), pitch);
        f.toeBend *= 1 - ramp(0.05, 0.4, u);
        f.pin = 0;
      }
      f.kneeOut = 0;
      rel[s] = (bx - x) * fx + (bz - z) * fz;
    }

    const sep = clamp(rel.L - rel.R, -1.4, 1.4);
    const stretch = Math.abs(sep);
    // Longer strides sit lower; running adds a flight phase between contacts.
    const stand = rig.hipHeight - 0.018 - 0.05 * run;
    pose.pelvis.set(x, stand - stretch * stretch * 0.085 + airborne * 0.03 * run, z);
    const hipYaw = -sep * lerp(0.12, 0.2, run);
    pose.pelvisQ.setFromAxisAngle(UP, yaw + hipYaw);
    pose.pelvisQ.multiply(_q.setFromAxisAngle(UP.clone().set(0, 0, 1), clamp(support, -1, 1) * 0.045));
    const lean = clamp(along * 0.045, -0.05, 0.24) * lerp(0.6, 1, run);
    pose.pelvisQ.multiply(_q.setFromAxisAngle(UP.clone().set(1, 0, 0), lean * 0.6));
    pose.spine.set(lean * 0.8 + 0.03, -hipYaw * 1.9, 0);
    pose.head.set(-lean * 0.4, 0, 0);
    for (const s of SIDES) {
      // Arms swing against the legs; elbows fold as pace rises.
      const sw = -(s === 'L' ? sep : -sep) * lerp(0.42, 0.62, run);
      const bend = lerp(0.12, 0.42, run) + Math.max(0, sw) * 0.25;
      const a = pose.arm[s];
      a.pos.set(0.2 + 0.05 * run - Math.max(0, sw) * 0.12, -0.95 + bend * 0.75 + Math.max(0, sw) * 0.3, 0.05 + sw * 0.95 + bend * 0.35);
      a.elbow.set(0.45, -0.25, -1);
      a.worldW = 0;
      a.palmW = 0;
      a.curl = lerp(0.35, 0.55, run);
      a.spread = 0;
      a.shrug = 0;
    }
  }
}

/** Evenly timed alternating steps between two standing positions. Facing may differ from travel (walking backward). */
export function walkPlan(from: { x: number; z: number; yaw: number }, to: { x: number; z: number; yaw: number }, stride: number, stepTime: number, first: Side, run = 0, width = 0.1): StepPlan {
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const n = Math.max(1, Math.round(dist / stride));
  const at = (k: number, s: Side): Pick<Step, 'x' | 'z' | 'yaw'> => {
    const yaw = lerp(from.yaw, to.yaw, smooth(k));
    const o = lat(s) * width;
    return { x: lerp(from.x, to.x, k) + Math.cos(yaw) * o + Math.sin(yaw) * 0.09, z: lerp(from.z, to.z, k) - Math.sin(yaw) * o + Math.cos(yaw) * 0.09, yaw: yaw + lat(s) * 0.12 };
  };
  const second: Side = first === 'L' ? 'R' : 'L';
  const swing = stepTime * lerp(0.72, 1.05, run);
  const steps: Step[] = [
    { side: first, ...at(0, first), down: -1, up: 0.05 },
    { side: second, ...at(0, second), down: -1, up: 0 },
  ];
  let prev = steps[0]!;
  let prev2 = steps[1]!;
  for (let i = 1; i <= n + 1; i++) {
    const side = i % 2 ? first : second;
    const k = Math.min(1, i / n);
    const down = 0.05 + swing + (i - 1) * stepTime;
    prev = side === first ? steps.filter((s) => s.side === first).pop()! : steps.filter((s) => s.side === second).pop()!;
    prev.up = Math.max(prev.down + 0.02, down - swing);
    prev2 = { side, ...at(k, side), down, up: Infinity };
    steps.push(prev2);
  }
  return new StepPlan(steps, run, width);
}
