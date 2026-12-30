import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { lat, SIDES, Rig, type RigData, type Side } from '../characters/rig';
import type { Footballer } from '../football/footballer';
import { bump, clamp, damp, lerp, ramp, smooth } from '../utils/math';
import { BodyPose, placeFoot, solveBody } from './bodyPose';
import { PoseBlender } from './blender';

export interface MotionWorld {
  ball: Vector3;
  ballVel: Vector3;
  time: number;
  /** Set for a keeper who is off the ground or reaching: the points the save is judged by. */
  dive: { hips: Vector3; hands: Vector3; style: string; t: number; dur: number } | null;
  /** The player has the ball in the hands. */
  hands: boolean;
}

interface Foot {
  x: number;
  z: number;
  y: number;
  yaw: number;
  fromX: number;
  fromZ: number;
  down: boolean;
  /** Progress of a small corrective step while standing, or -1. */
  step: number;
  toX: number;
  toZ: number;
  toYaw: number;
}

const _e = new Euler();
const _v = new Vector3();
const _w = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();
const X = new Vector3();
const Y = new Vector3();
const Z = new Vector3();

/**
 * Turns what a footballer is doing into a body. Everything is generated: strides are planned from the real
 * speed and each foot is planted on one spot of grass until it leaves it, so nothing slides; kicks, headers,
 * tackles, dives and falls are layered on top and aimed at the real ball. Only pictures depend on this.
 */
export class OutfieldMotion {
  readonly rig: Rig;
  private readonly pose = new BodyPose();
  private readonly mix = new PoseBlender();
  private readonly feet: Record<Side, Foot>;
  private cycle = 0;
  private x = 0;
  private z = 0;
  private vx = 0;
  private vz = 0;
  private ax = 0;
  private az = 0;
  private lastKind = '';
  private moving = false;
  private crouch = 0;
  private readonly hit = new Vector3();
  private fresh = true;
  private idle = 0;

  constructor(
    data: RigData,
    /** Real height over the height of the model: the animation works in the model's own metres. */
    readonly scale: number,
    private readonly seed: number,
  ) {
    this.rig = new Rig(data);
    const foot = (): Foot => ({ x: 0, z: 0, y: 0, yaw: 0, fromX: 0, fromZ: 0, down: true, step: -1, toX: 0, toZ: 0, toYaw: 0 });
    this.feet = { L: foot(), R: foot() };
    this.cycle = (seed * 0.37) % 1;
  }

  /** Forget the past, after everybody has been moved somewhere else. */
  reset(): void {
    this.fresh = true;
  }

  update(dt: number, p: Footballer, w: MotionWorld): void {
    const s = 1 / this.scale;
    const px = p.x * s;
    const pz = p.z * s;
    if (this.fresh || Math.hypot(px - this.x, pz - this.z) > 2.5) {
      this.x = px;
      this.z = pz;
      this.vx = p.vx * s;
      this.vz = p.vz * s;
      this.fresh = false;
      this.moving = false;
      for (const k of SIDES) {
        const f = this.feet[k];
        this.rest(p.yaw, k, f);
        f.x = f.toX;
        f.z = f.toZ;
        f.yaw = f.toYaw;
        f.y = 0;
        f.step = -1;
        f.down = true;
      }
      this.lastKind = '';
      this.mix.start(0);
    }
    // Follow the simulation smoothly between its steps.
    this.x += p.vx * s * dt;
    this.z += p.vz * s * dt;
    const k = damp(p.down ? 40 : 22, dt);
    this.x += (px - this.x) * k;
    this.z += (pz - this.z) * k;
    const kv = damp(16, dt);
    const ax = (p.vx * s - this.vx) * 16;
    const az = (p.vz * s - this.vz) * 16;
    this.vx += (p.vx * s - this.vx) * kv;
    this.vz += (p.vz * s - this.vz) * kv;
    this.ax += (ax - this.ax) * damp(9, dt);
    this.az += (az - this.az) * damp(9, dt);
    this.idle += dt;

    const act = p.act;
    const kind = w.dive ? 'dive' : (act?.kind ?? '');
    if (kind !== this.lastKind) {
      this.mix.start(kind === 'kick' || kind === 'dive' || kind === 'slide' ? 0.09 : kind === 'fall' || kind === 'stumble' ? 0.14 : this.lastKind === 'dive' || this.lastKind === 'fall' || this.lastKind === 'slide' ? 0.5 : 0.18);
      if (kind === 'kick' || kind === 'header') this.hit.copy(w.ball);
      this.lastKind = kind;
    }
    this.walk(dt, p, w);
    if (w.dive) this.dive(w.dive, p);
    else if (act) this.act(p, w, dt);
    else if (w.hands) this.carry(w);
    else this.touch(p, w);
    solveBody(this.rig, this.mix.update(dt, this.pose));
  }

  /** Where a foot belongs when standing. */
  private rest(yaw: number, k: Side, f: Foot): void {
    const wide = (0.115 + this.crouch * 0.12) * lat(k);
    const stagger = this.crouch * 0.12 * lat(k);
    f.toX = this.x + Math.cos(yaw) * wide + Math.sin(yaw) * (0.05 + stagger);
    f.toZ = this.z - Math.sin(yaw) * wide + Math.cos(yaw) * (0.05 + stagger);
    f.toYaw = yaw + lat(k) * 0.16;
  }

  // --- Standing, walking, running --------------------------------------------------------------------

  private walk(dt: number, p: Footballer, w: MotionWorld): void {
    const { rig, pose } = this;
    const v = Math.hypot(this.vx, this.vz);
    const run = clamp((v - 1.8) / 2.6, 0, 1);
    const fast = clamp((v - 4.5) / 4.5, 0, 1);
    const yaw = p.yaw;
    const want = p.jockey ? 0.9 : p.keeper && !w.hands && Math.hypot(p.x - w.ball.x, p.z - w.ball.z) < 28 && v < 4 ? 0.65 : p.shield ? 0.7 : 0;
    this.crouch += (want - this.crouch) * damp(6, dt);
    const c = this.crouch;
    const sx = Math.cos(yaw);
    const sz = -Math.sin(yaw);
    const duty = v < 1.9 ? 0.62 : lerp(0.44, 0.27, clamp((v - 1.9) / 6.5, 0, 1));
    const length = (0.72 + 0.42 * v) * (p.jockey ? 0.72 : 1);
    const T = length / Math.max(v, 0.3);

    if (v > 0.42 && !this.moving) {
      this.moving = true;
      // The foot further behind leaves first.
      const back = (k: Side) => (this.feet[k].x - this.x) * this.vx + (this.feet[k].z - this.z) * this.vz;
      this.cycle = back('L') < back('R') ? duty : duty + 0.5;
      for (const k of SIDES) this.feet[k].step = -1;
    } else if (v < 0.28 && this.moving) {
      this.moving = false;
      for (const k of SIDES) {
        this.feet[k].step = -1;
        this.feet[k].down = true;
      }
    }
    if (this.moving) this.cycle = (this.cycle + dt / T) % 1;

    for (const k of SIDES) {
      const f = this.feet[k];
      const out = pose.foot[k];
      const m = lat(k);
      out.kneeOut = c * 0.35;
      if (!this.moving) {
        this.rest(yaw, k, f);
        const other = this.feet[k === 'L' ? 'R' : 'L'];
        const off = Math.hypot(f.toX - f.x, f.toZ - f.z);
        const turn = Math.abs(Math.atan2(Math.sin(f.toYaw - f.yaw), Math.cos(f.toYaw - f.yaw)));
        if (f.step < 0 && other.step < 0 && (off > 0.13 || turn > 0.4 || f.y > 0.02)) {
          f.step = 0;
          f.fromX = f.x;
          f.fromZ = f.z;
        }
        if (f.step >= 0) {
          f.step += dt / 0.26;
          const q = smooth(Math.min(1, f.step));
          f.x = lerp(f.fromX, f.toX, q);
          f.z = lerp(f.fromZ, f.toZ, q);
          f.yaw += Math.atan2(Math.sin(f.toYaw - f.yaw), Math.cos(f.toYaw - f.yaw)) * damp(14, dt);
          f.y = Math.max(f.y * (1 - q), Math.sin(Math.PI * Math.min(1, f.step)) * 0.07);
          if (f.step >= 1) (f.step = -1), (f.y = 0);
        }
        placeFoot(rig, out, k, f.x, f.y, f.z, f.yaw, f.step >= 0 ? 0.2 * (1 - f.step) : 0);
        out.pin = f.step >= 0 ? 0 : 1;
        continue;
      }
      const ph = (this.cycle + (k === 'R' ? 0.5 : 0)) % 1;
      const wide = lerp(0.1, 0.055, run) + c * 0.08;
      const ahead = (duty * length) / 2 + 0.03;
      const dx = this.vx / v;
      const dz = this.vz / v;
      if (ph < duty) {
        if (!f.down) {
          f.down = true;
          f.y = 0;
        }
        const q = ph / duty;
        // Planted: the body travels over a foot that stays where it is.
        const pitch = v < 1.9 ? (q < 0.18 ? -0.22 * (1 - q / 0.18) : ramp(0.55, 1, q) * 0.7) : (1 - ramp(0, 0.2, q)) * 0.12 + ramp(0.45, 1, q) * lerp(0.75, 1.05, fast);
        placeFoot(rig, out, k, f.x, 0, f.z, f.yaw, pitch);
        out.pin = 1;
        if (q > 0.97) {
          f.fromX = f.x;
          f.fromZ = f.z;
        }
        // Never left behind by more than a leg can reach.
        const lag = Math.hypot(f.x - this.x, f.z - this.z);
        if (lag > 0.95) out.pin = 0;
      } else {
        if (f.down) {
          f.down = false;
          f.fromX = f.x;
          f.fromZ = f.z;
        }
        const q = (ph - duty) / (1 - duty);
        const left = (1 - q) * (1 - duty) * T;
        const tx = this.x + this.vx * left + dx * ahead + sx * m * wide;
        const tz = this.z + this.vz * left + dz * ahead + sz * m * wide;
        const e = smooth(q);
        f.x = lerp(f.fromX, tx, e);
        f.z = lerp(f.fromZ, tz, e);
        f.yaw += Math.atan2(Math.sin(yaw + m * 0.08 - f.yaw), Math.cos(yaw + m * 0.08 - f.yaw)) * damp(18, dt);
        const lift = lerp(0.07, lerp(0.24, 0.42, fast), run) * (p.jockey ? 0.4 : 1);
        f.y = lift * Math.sin(Math.PI * Math.pow(q, 0.78));
        // Heel to the seat behind, toes up again before landing.
        const back = clamp(dx * Math.sin(yaw) + dz * Math.cos(yaw), -0.3, 1);
        const pitch = lerp(0.5, lerp(1.15, 1.75, fast), run) * back * Math.pow(Math.sin(Math.PI * Math.min(1, q * 0.95 + 0.18)), 1.2) * (1 - ramp(0.55, 0.95, q)) + (v < 1.9 ? -0.2 : 0.08) * ramp(0.7, 1, q);
        placeFoot(rig, out, k, f.x, f.y, f.z, f.yaw, pitch);
        out.pin = 0;
      }
    }

    // Trunk.
    const hip = rig.hipHeight;
    const fwdA = this.ax * Math.sin(yaw) + this.az * Math.cos(yaw);
    const sideA = this.ax * sx + this.az * sz;
    const fwdV = this.vx * Math.sin(yaw) + this.vz * Math.cos(yaw);
    const tired = 1 - p.stamina;
    const lean = clamp(fwdV * 0.02 + fwdA * 0.028, -0.28, 0.5) + c * 0.22 + tired * 0.06;
    const bank = clamp(sideA * 0.042, -0.42, 0.42);
    const bob = this.moving ? (v < 1.9 ? 0.016 * Math.cos(2 * Math.PI * (2 * this.cycle - duty)) : lerp(0.02, 0.045, run) * Math.cos(2 * Math.PI * (2 * this.cycle - duty - 0.5))) : Math.sin(this.idle * 1.7 + this.seed) * 0.004;
    const sink = 0.018 + run * 0.035 + fast * 0.02 + c * 0.13;
    pose.pelvis.set(this.x - Math.sin(yaw) * 0.02, hip * (1 - sink) + bob, this.z - Math.cos(yaw) * 0.02);
    if (!this.moving) {
      // Weight sits between the feet.
      const mx = (this.feet.L.x + this.feet.R.x) / 2;
      const mz = (this.feet.L.z + this.feet.R.z) / 2;
      pose.pelvis.x = lerp(pose.pelvis.x, mx, 0.5) + sx * Math.sin(this.idle * 0.45 + this.seed * 3) * 0.02;
      pose.pelvis.z = lerp(pose.pelvis.z, mz, 0.5) + sz * Math.sin(this.idle * 0.45 + this.seed * 3) * 0.02;
    }
    const cyc = 2 * Math.PI * this.cycle;
    const twist = this.moving ? Math.cos(cyc) * lerp(0.08, 0.2, run) : 0;
    pose.pelvisQ.setFromEuler(_e.set(lean * 0.45, yaw + twist, -bank * 0.6, 'YXZ'));
    pose.spine.set(lean * 0.62, -twist * 1.8, bank * 0.35);
    pose.look.set(w.ball.x / this.scale, clamp(w.ball.y / this.scale, 0.3, 4), w.ball.z / this.scale);
    pose.lookW = 0.85;
    pose.head.set(0, 0, 0);
    pose.grip.w = 0;
    for (const k of SIDES) {
      const a = pose.arm[k];
      const swing = this.moving ? (k === 'L' ? -1 : 1) * Math.cos(cyc) : 0;
      const m = Math.max(run * 0.9, c * 0.55);
      const drive = lerp(0.2, lerp(0.42, 0.62, fast), run);
      a.pos.set(lerp(0.2, 0.26, run) + c * 0.3, lerp(-0.93, -0.58 - 0.12 * -Math.abs(swing), m) + (swing > 0 ? swing * 0.28 * run : 0), lerp(0.06, 0.1, run) + swing * drive + c * 0.18);
      a.elbow.set(0.45 + c * 0.4, -0.25, -1);
      a.worldW = 0;
      a.palmW = 0;
      a.curl = lerp(0.35, 0.95, run);
      a.spread = 0;
      a.shrug = 0;
      a.onHead = 0;
    }
  }

  /** Reach for the ball with whichever foot is about to play it. */
  private touch(p: Footballer, w: MotionWorld): void {
    const s = 1 / this.scale;
    const bx = w.ball.x * s;
    const bz = w.ball.z * s;
    const by = w.ball.y * s;
    const d = Math.hypot(bx - this.x, bz - this.z);
    if (by > 0.6 || p.touch.age > 1.2) return;
    const w0 = 1 - ramp(0.04, 0.2, p.touch.age);
    const due = d < 0.85 && p.touchCool < 0.09 ? 0.7 : 0;
    const k = Math.max(w0, due);
    if (k <= 0) return;
    const side: Side = w0 > 0.05 ? p.touch.foot : this.feet.L.down ? 'R' : 'L';
    const f = this.pose.foot[side];
    const tx = w0 > 0.05 ? p.touch.x * s : bx;
    const tz = w0 > 0.05 ? p.touch.z * s : bz;
    const ux = Math.sin(p.yaw);
    const uz = Math.cos(p.yaw);
    _v.set(tx - ux * 0.2, 0.12, tz - uz * 0.2);
    if (Math.hypot(_v.x - this.x, _v.z - this.z) > 0.95) return;
    f.pos.lerp(_v, k * 0.85);
    f.pin = Math.min(f.pin, 0.4);
  }

  /** Ball held against the chest. */
  private carry(w: MotionWorld): void {
    const s = 1 / this.scale;
    const { pose } = this;
    pose.lookW = 0.3;
    this.toBall(_v.copy(w.ball).multiplyScalar(s), 0.13);
  }
  private toBall(c: Vector3, half: number): void {
    const { pose } = this;
    _w.set(1, 0, 0).applyQuaternion(pose.pelvisQ);
    for (const k of SIDES) {
      const a = pose.arm[k];
      a.world.copy(c).addScaledVector(_w, lat(k) * half);
      a.world.y -= 0.03;
      a.worldW = 1;
      a.palm.copy(_w).multiplyScalar(-lat(k));
      a.palmW = 0.9;
      a.curl = 0.35;
      a.elbow.set(0.8, -0.8, -0.3);
    }
  }

  // --- Actions ---------------------------------------------------------------------------------------

  private act(p: Footballer, w: MotionWorld, dt: number): void {
    const { pose, rig } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const tau = a.t - a.at;
    const dx = Math.sin(a.yaw);
    const dz = Math.cos(a.yaw);
    const lx = Math.cos(a.yaw);
    const lz = -Math.sin(a.yaw);
    switch (a.kind) {
      case 'kick': {
        // Meet the ball where it will be; afterwards remember where it was.
        if (!a.done) this.hit.set(w.ball.x - w.ballVel.x * Math.min(0, tau), w.ball.y, w.ball.z - w.ballVel.z * Math.min(0, tau));
        const c = _v.copy(this.hit).multiplyScalar(s);
        const shot = a.style === 'shot' || a.style === 'powerShot' || a.style === 'clear' || a.style === 'lob' || a.style === 'loftedThrough' || a.style === 'cross' || a.style === 'highCross' || a.style === 'drivenCross';
        const big = shot ? lerp(0.6, 1, a.power) : a.style === 'finesse' ? 0.7 : 0.32;
        const k = a.foot;
        const m = lat(k);
        const other: Side = k === 'L' ? 'R' : 'L';
        const lead = clamp(1 + tau / a.at, 0, 1);
        const fade = 1 - ramp(0.2, 0.42, tau);
        // Standing foot beside the ball.
        const plant = pose.foot[other];
        const sx = c.x - dx * 0.1 - lx * m * 0.25;
        const sz = c.z - dz * 0.1 - lz * m * 0.25;
        if (Math.hypot(sx - this.x, sz - this.z) < 0.85) {
          const g = ramp(0.05, 0.6, lead) * fade;
          const was = _w.copy(plant.pos).clone();
          placeFoot(rig, plant, other, sx, 0.05 * bump(0, 0.6, lead), sz, a.yaw + lat(other) * 0.1);
          plant.pos.lerpVectors(was, plant.pos, g);
          plant.pin = 1;
          this.feet[other].x = lerp(this.feet[other].x, sx, g * 0.5);
          this.feet[other].z = lerp(this.feet[other].z, sz, g * 0.5);
        }
        // Kicking leg: back, through the ball, and on.
        const f = pose.foot[k];
        const height = clamp(c.y, 0.1, 1.1);
        const at = new Vector3(c.x - dx * 0.17, height + 0.01, c.z - dz * 0.17);
        const back = new Vector3(this.x - dx * (0.34 + 0.3 * big) + lx * m * 0.14, 0.24 + 0.42 * big, this.z - dz * (0.34 + 0.3 * big) + lz * m * 0.14);
        const on = new Vector3(c.x + dx * (0.16 + 0.42 * big) - lx * m * 0.16 * big, height + 0.12 + 0.62 * big, c.z + dz * (0.16 + 0.42 * big) - lz * m * 0.16 * big);
        const swing = a.at * 0.45;
        if (tau < -swing) _w.lerpVectors(f.pos, back, ramp(0, 1, (tau + a.at) / (a.at - swing)));
        else if (tau < 0) {
          const q = 1 + tau / swing;
          _w.lerpVectors(back, at, q * q * (0.4 + 0.6 * q));
          _w.y -= 0.1 * big * bump(0, 1, q);
        } else _w.lerpVectors(at, on, 1 - (1 - ramp(0, 0.17, tau)) ** 2);
        f.pos.lerp(_w, tau < 0 ? ramp(0, 0.25, lead) : fade);
        const inside = !shot && a.style !== 'driven';
        const point = tau < -swing ? 0.9 : tau < 0 ? 0.6 : lerp(0.5, -0.1, ramp(0, 0.2, tau));
        _q.setFromEuler(_e.set(inside ? 0.05 : point, a.yaw + (inside ? m * 1.05 * ramp(0.3, 0.9, lead) : m * 0.2), 0, 'YXZ'));
        f.q.slerp(_q, tau < 0 ? ramp(0, 0.4, lead) : fade);
        f.pin = 0;
        f.toeBend = 0;
        // Hips open and close, opposite arm balances.
        const turn = (tau < 0 ? -0.5 * ramp(0, 0.7, lead) + 0.4 * ramp(0.65, 1, lead) : -0.1 + 0.5 * ramp(0, 0.16, tau)) * -m * big * fade;
        pose.pelvisQ.setFromEuler(_e.set(lerp(0.05, shot && a.style !== 'shot' ? -0.18 : 0.1, big) * fade, p.yaw + turn, -m * 0.12 * big * fade, 'YXZ'));
        pose.spine.set(0.12 + 0.12 * big * ramp(-0.05, 0.15, tau), -turn * 1.5, 0);
        pose.pelvis.y -= 0.05 * big * bump(0, 1.4, lead + Math.max(0, tau));
        const o = pose.arm[other];
        o.pos.lerp(_w.set(0.75, -0.25 + 0.2 * big, lerp(-0.25, 0.55, ramp(-0.12, 0.14, tau))), big * fade);
        pose.arm[k].pos.lerp(_w.set(0.55, -0.55, lerp(0.3, -0.5, ramp(-0.12, 0.14, tau))), big * fade);
        pose.look.lerp(c, 0.8);
        break;
      }
      case 'header': {
        const jumpOnly = a.style === 'jump';
        const air = jumpOnly ? 0.56 : 0.62;
        const t = jumpOnly ? a.t - 0.05 : tau + air / 2;
        const top = rig.restPos[rig.b.head]!.y + 0.17;
        const need = jumpOnly ? 0.34 : clamp(a.y * s - top, 0, 0.6);
        const h = t > 0 && t < air ? 4 * need * (t / air) * (1 - t / air) : 0;
        const load = bump(-0.16, 0.06, t) * 0.14;
        pose.pelvis.y += h - load;
        const flex = jumpOnly ? 0 : lerp(-0.32, 0.38, ramp(-0.12, 0.06, tau)) * (1 - ramp(0.1, 0.35, tau));
        pose.spine.x += flex;
        pose.head.x = flex * 0.7;
        for (const k of SIDES) {
          const f = pose.foot[k];
          if (h > 0.01) {
            f.pos.y += h * 0.9 + (k === 'L' ? 0.12 : 0.03) * bump(0, air, t);
            f.pin = 0;
            f.pos.x -= dx * 0.16 * bump(0, air, t);
            f.pos.z -= dz * 0.16 * bump(0, air, t);
          }
          pose.arm[k].pos.set(0.62, lerp(-0.7, -0.05, ramp(-0.2, 0.05, t)), jumpOnly ? 0.4 : lerp(0.35, -0.2, ramp(-0.1, 0.1, tau)));
          pose.arm[k].curl = 0.9;
        }
        break;
      }
      case 'throw': {
        const q = clamp(a.t / a.at, 0, 1);
        const c = _v.copy(w.ball).multiplyScalar(s);
        if (!a.done) {
          pose.spine.x = lerp(0, -0.35, smooth(q));
          this.toBall(c, 0.12);
          for (const k of SIDES) pose.arm[k].elbow.set(0.7, 0.4, 0.8);
        } else {
          const f = 1 - ramp(0.1, 0.4, tau);
          pose.spine.x = lerp(pose.spine.x, 0.35, f);
          for (const k of SIDES) pose.arm[k].pos.lerp(_w.set(0.2, 0.35, 0.85), f);
        }
        break;
      }
      case 'tackle': {
        const q = ramp(0, a.at, a.t) * (1 - ramp(a.at + 0.12, a.dur, a.t));
        const c = _v.copy(w.ball).multiplyScalar(s);
        const k: Side = (c.x - this.x) * lx + (c.z - this.z) * lz > 0 ? 'L' : 'R';
        const f = pose.foot[k];
        const reach = Math.min(0.85, Math.hypot(c.x - this.x, c.z - this.z));
        placeFoot(rig, f, k, lerp(f.pos.x, this.x + dx * reach, q), 0.05 * q, lerp(f.pos.z, this.z + dz * reach, q), a.yaw + lat(k) * 0.7 * q, -0.15 * q);
        f.pin = 0;
        pose.pelvis.y -= 0.2 * q;
        pose.pelvis.x += dx * 0.16 * q;
        pose.pelvis.z += dz * 0.16 * q;
        pose.spine.x += 0.25 * q;
        for (const j of SIDES) pose.arm[j].pos.lerp(_w.set(0.8, -0.35, 0.1), q);
        break;
      }
      case 'slide': {
        const q = ramp(0, 0.2, a.t) * (1 - ramp(a.dur - 0.45, a.dur, a.t));
        pose.pelvis.y = lerp(pose.pelvis.y, 0.17, q);
        pose.pelvisQ.slerp(_q.setFromEuler(_e.set(-0.75, a.yaw + 0.25, 0.35, 'YXZ')), q);
        pose.spine.set(lerp(pose.spine.x, 0.35, q), 0, 0);
        const reach = (k: Side, along: number, side: number, y: number) => {
          const f = pose.foot[k];
          f.pos.lerp(_w.set(this.x + dx * along + lx * side, y, this.z + dz * along + lz * side), q);
          f.q.slerp(_q.setFromEuler(_e.set(-0.5, a.yaw - 0.3, 0, 'YXZ')), q);
          f.pin = 1 - q;
        };
        reach('R', 0.86, -0.08, 0.13);
        reach('L', 0.28, 0.2, 0.12);
        pose.arm.L.pos.lerp(_w.set(0.6, -0.55, -0.55), q);
        pose.arm.R.pos.lerp(_w.set(0.9, 0.05, -0.1), q);
        break;
      }
      case 'stumble': {
        const q = bump(0, a.dur, a.t);
        pose.spine.x += 0.45 * q;
        pose.pelvis.y -= 0.1 * q;
        pose.pelvisQ.multiply(_q.setFromEuler(_e.set(0.2 * q, 0, 0.18 * q * (this.seed % 2 ? 1 : -1))));
        for (const k of SIDES) pose.arm[k].pos.lerp(_w.set(0.85, k === 'L' ? 0 : -0.4, 0.35), q);
        break;
      }
      case 'fall':
      case 'rise': {
        const up = a.kind === 'rise';
        const q = up ? 1 - ramp(0.05, a.dur, a.t) : ramp(0, 0.38, a.t) * (1 - ramp(a.dur - 0.5, a.dur, a.t));
        pose.pelvis.y = lerp(pose.pelvis.y, up ? 0.3 : 0.17, q);
        pose.pelvisQ.slerp(_q.setFromEuler(_e.set(up ? 0.7 : 1.35, a.yaw, up ? 0 : 0.35, 'YXZ')), q);
        pose.spine.set(lerp(pose.spine.x, up ? 0.5 : -0.25, q), 0, 0);
        pose.lookW *= 1 - q * 0.7;
        for (const k of SIDES) {
          const f = pose.foot[k];
          f.pos.lerp(_w.set(this.x - dx * (up ? 0.25 : 0.8) + lx * lat(k) * 0.14, up ? 0.1 : 0.16, this.z - dz * (up ? 0.25 : 0.8) + lz * lat(k) * 0.14), q);
          f.q.slerp(_q.setFromEuler(_e.set(1.2, a.yaw, 0, 'YXZ')), q);
          f.pin = 1 - q;
          pose.arm[k].pos.lerp(_w.set(0.45, -0.1, 0.75), q);
        }
        break;
      }
      case 'control': {
        const q = bump(0, a.dur, a.t);
        if (a.style === 'chest') {
          pose.spine.x -= 0.4 * q;
          for (const k of SIDES) pose.arm[k].pos.lerp(_w.set(0.85, -0.3, -0.05), q);
        } else {
          const k = p.touch.foot;
          const f = pose.foot[k];
          const h = a.style === 'thigh' ? 0.45 : 0.16;
          f.pos.lerp(_w.set(this.x + dx * 0.32 + lx * lat(k) * 0.1, h, this.z + dz * 0.32 + lz * lat(k) * 0.1), q);
          f.pin = 0;
        }
        break;
      }
      case 'skill': {
        const q = clamp(a.t / a.dur, 0, 1);
        const b = bump(0, 1, q);
        const k = a.foot;
        const m = lat(k);
        const f = pose.foot[k];
        const c = _v.copy(w.ball).multiplyScalar(s);
        if (a.style === 'roulette') {
          pose.pelvisQ.premultiply(_q.setFromAxisAngle(Y.set(0, 1, 0), a.power * 2 * Math.PI * smooth(q)));
          for (const j of SIDES) pose.arm[j].pos.lerp(_w.set(0.8, -0.4, 0), b);
        } else if (a.style === 'stepOver' || a.style === 'reverseStepOver') {
          const r = (a.style === 'stepOver' ? 1 : -1) * m;
          const o = lerp(2.4, -2.2, q) * r;
          f.pos.lerp(_w.set(c.x + Math.sin(a.yaw + o) * 0.27, 0.2, c.z + Math.cos(a.yaw + o) * 0.27), b);
          f.pin = 0;
          pose.pelvis.x += lx * 0.12 * a.power * b;
          pose.pelvis.z += lz * 0.12 * a.power * b;
        } else {
          const roll = a.style === 'ballRoll' || a.style === 'dragBack' || a.style === 'stopTurn';
          f.pos.lerp(_w.set(c.x - dx * 0.08, roll ? 0.3 : 0.13, c.z - dz * 0.08), Math.hypot(c.x - this.x, c.z - this.z) < 0.95 ? b : 0);
          f.pin = 0;
          const sway = a.style === 'bodyFeint' || a.style === 'fakeShot' || a.style === 'fakePass' ? -a.power : a.power;
          pose.pelvisQ.multiply(_q.setFromEuler(_e.set(0, 0, -0.22 * sway * b)));
          pose.spine.z += 0.2 * sway * b;
        }
        pose.pelvis.y -= 0.07 * b;
        break;
      }
      case 'celebrate':
        this.joy(a.style, a.t, a.yaw);
        break;
      case 'dejected': {
        const q = ramp(0, 0.5, a.t) * (1 - ramp(a.dur - 0.5, a.dur, a.t));
        pose.spine.x += 0.25 * q;
        pose.head.x = 0.35 * q;
        pose.lookW *= 1 - q;
        for (const k of SIDES) {
          const o = pose.arm[k];
          if (a.style === 'head') {
            o.pos.lerp(_w.set(0.12, 0.42, 0.18), q);
            o.elbow.set(1, 0.5, 0.2);
            o.onHead = q;
          } else {
            o.pos.lerp(_w.set(0.28, -0.6, 0.12), q);
            o.elbow.set(1.2, 0, -0.4);
          }
        }
        break;
      }
      case 'signal': {
        const q = ramp(0, 0.25, a.t) * (1 - ramp(a.dur - 0.35, a.dur, a.t));
        const o = pose.arm.R;
        o.world.copy(rig.pos[rig.b.R.upperarm]!).add(_w.set(dx * 0.55, a.style === 'up' ? 0.75 : a.style === 'card' ? 0.62 : 0.22, dz * 0.55));
        o.worldW = q;
        o.curl = a.style === 'card' ? 0.9 : 0.05;
        if (a.style === 'advantage') {
          for (const k of SIDES) {
            pose.arm[k].worldW = 0;
            pose.arm[k].pos.lerp(_w.set(0.35, -0.1, 0.85), q);
          }
        }
        break;
      }
      default:
    }
    void dt;
  }

  private joy(style: string, t: number, yaw: number): void {
    const { pose } = this;
    const q = ramp(0, 0.3, t);
    if (style === 'slide') {
      // On the knees, arms wide.
      const d = ramp(0, 0.35, t);
      pose.pelvis.y = lerp(pose.pelvis.y, 0.48, d);
      pose.pelvisQ.slerp(_q.setFromEuler(_e.set(-0.25, yaw, 0, 'YXZ')), d);
      pose.spine.x = -0.25 * d;
      for (const k of SIDES) {
        const f = pose.foot[k];
        f.pos.lerp(_w.set(this.x - Math.sin(yaw) * 0.42 + Math.cos(yaw) * lat(k) * 0.16, 0.1, this.z - Math.cos(yaw) * 0.42 - Math.sin(yaw) * lat(k) * 0.16), d);
        f.q.slerp(_q.setFromEuler(_e.set(1.45, yaw, 0, 'YXZ')), d);
        f.pin = 1 - d;
        pose.arm[k].pos.lerp(_w.set(0.85, 0.3, 0.25), d);
        pose.arm[k].curl = 0.2;
      }
      pose.lookW *= 1 - d;
      pose.head.x = -0.35 * d;
      return;
    }
    const hop = style === 'plane' ? 0 : Math.max(0, Math.sin(t * 7.5 + this.seed)) * 0.13 * q;
    pose.pelvis.y += hop;
    for (const k of SIDES) {
      if (hop > 0.01) {
        pose.foot[k].pos.y += hop * 0.85;
        pose.foot[k].pin = 0;
      }
      const a = pose.arm[k];
      if (style === 'plane') a.pos.lerp(_w.set(1, 0.02 + lat(k) * Math.sin(t * 3) * 0.14, 0.05), q);
      else if (style === 'fist') a.pos.lerp(k === 'R' ? _w.set(0.2, 0.35 + 0.3 * Math.sin(t * 9), 0.45) : _w.set(0.35, -0.6, 0.2), q);
      else a.pos.lerp(_w.set(0.3, 0.9, 0.12), q);
      a.curl = style === 'fist' ? 1 : 0.15;
    }
    pose.head.x = -0.15 * q;
  }

  // --- Goalkeeping -----------------------------------------------------------------------------------

  private dive(d: NonNullable<MotionWorld['dive']>, p: Footballer): void {
    const { pose, rig } = this;
    const s = 1 / this.scale;
    const hips = _v.copy(d.hips).multiplyScalar(s).clone();
    const hands = _w.copy(d.hands).multiplyScalar(s).clone();
    const flat = d.style === 'dive' || d.style === 'low' || d.style === 'smother';
    const k = smooth(clamp(d.t / Math.max(0.08, d.dur * 0.6), 0, 1));
    if (flat) {
      // The trunk lies along the line from hips to hands, chest to the front.
      Y.subVectors(hands, hips);
      Y.y = Math.max(Y.y, -0.1);
      if (Y.lengthSq() < 1e-4) Y.set(0, 1, 0);
      Y.normalize();
      const along = d.style === 'smother' ? 0.9 : 1;
      Y.lerp(_v.set(0, 1, 0), 1 - along * k).normalize();
      Z.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
      if (d.style === 'smother') Z.y = -0.6;
      Z.addScaledVector(Y, -Z.dot(Y)).normalize();
      X.crossVectors(Y, Z);
      pose.pelvisQ.setFromRotationMatrix(_m.makeBasis(X, Y, Z));
      pose.pelvis.copy(hips);
      pose.spine.set(0.05, 0, 0);
      const legs = lerp(0.95, 0.86, k);
      for (const side of SIDES) {
        const f = pose.foot[side];
        const spread = lat(side) * lerp(0.12, 0.2, k);
        _v.copy(hips).addScaledVector(Y, -legs).addScaledVector(X, spread).addScaledVector(Z, side === 'L' ? 0.12 * k : -0.05 * k);
        _v.y = Math.max(0.09, _v.y);
        // Push off the far foot first.
        f.pos.lerp(_v, ramp(0.1, 0.8, k));
        f.q.slerp(_q.setFromRotationMatrix(_m).multiply(new Quaternion().setFromEuler(_e.set(0.7, 0, 0))), k);
        f.pin = 0;
        f.kneeOut = 0;
      }
    } else {
      pose.pelvis.y = Math.min(pose.pelvis.y, hips.y + 0.03) + (d.style === 'punch' || hands.y > 2.05 ? Math.max(0, hands.y - 2.05) * k : 0);
      if (d.style === 'foot') {
        const out: Side = (hands.x - this.x) * Math.cos(p.yaw) - (hands.z - this.z) * Math.sin(p.yaw) > 0 ? 'L' : 'R';
        const f = pose.foot[out];
        placeFoot(rig, f, out, lerp(this.x, hands.x, k), 0.06 * k, lerp(this.z, hands.z, k), p.yaw + lat(out) * 0.7, -0.2 * k);
        f.pin = 0;
        pose.pelvis.y -= 0.22 * k;
        return;
      }
      if (hands.y > 2) for (const side of SIDES) pose.foot[side].pin = 0;
      if (hands.y < 0.7) {
        pose.pelvis.y = lerp(pose.pelvis.y, 0.6, k);
        pose.spine.x = 0.7 * k;
      }
    }
    X.set(1, 0, 0).applyQuaternion(pose.pelvisQ);
    for (const side of SIDES) {
      const a = pose.arm[side];
      a.world.copy(hands).addScaledVector(X, lat(side) * 0.11);
      a.worldW = Math.max(0.3, k);
      a.palm.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
      a.palmW = 0.8;
      a.curl = d.style === 'punch' ? 1 : 0.15;
      a.spread = 1;
      a.elbow.set(0.8, -0.3, -0.4);
    }
    pose.lookW = 0.6;
  }

  /** How the body is judged from outside: used to keep track of where the head and hands are. */
  get root(): { x: number; z: number } {
    return { x: this.x * this.scale, z: this.z * this.scale };
  }
}
