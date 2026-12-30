import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { lat, other, SIDES, Rig, type RigData, type Side } from '../characters/rig';
import { cadence, type Footballer } from '../football/footballer';
import { STRIDE } from '../football/config';
import { bump, clamp, damp, lerp, ramp, smooth } from '../utils/math';
import { BodyPose, placeFoot, solveBody } from './bodyPose';
import { PoseBlender } from './blender';
import { type ActionName, BODY, Clips, FOOT, type Gait, type GaitName, mirror, type StanceName, TRUNK } from './clips';
import { MANNERS, type Manner, mannerOf } from './manner';

export interface MotionWorld {
  ball: Vector3;
  ballVel: Vector3;
  time: number;
  /** Set for a keeper who is off the ground or reaching: the points the save is judged by. */
  dive: { hips: Vector3; hands: Vector3; style: string; t: number; dur: number } | null;
  /** The player has the ball in the hands. */
  hands: boolean;
  /** Play is going on, and whether this player has the ball. */
  live: boolean;
  owner: boolean;
  /** A pass on its way to this player. */
  meant: boolean;
  /** For a keeper: an opponent within range is about to strike the ball. For others: in the area with the ball out wide. */
  alert: boolean;
}

/** One foot between two landings. */
interface Foot {
  /** Ball of the foot while planted, ankle at the last lift-off, both on the grass in the model's metres. */
  x: number;
  z: number;
  yaw: number;
  from: Vector3;
  fromPitch: number;
  down: boolean;
  /** Phase at which it left the ground. */
  lift: number;
  last: number;
  /** Progress of a small corrective step while standing, or -1. */
  step: number;
  height: number;
  /** A spot this foot must land on: beside the ball for a kick. */
  spot: { x: number; z: number; yaw: number } | null;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const _e = new Euler();
const _v = new Vector3();
const _w = new Vector3();
const _b = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();
const X = new Vector3();
const Y = new Vector3();
const Z = new Vector3();
const _f = new Float32Array(BODY);
const _g = new Float32Array(BODY);
const _row = new Float32Array(7);
const _stance = new Float32Array(4);
const _r = [0, 0, 0] as [number, number, number];

const AHEAD: GaitName[] = ['walk', 'stride', 'jog', 'run', 'sprint'];
const REST: StanceName[] = ['relaxed', 'ready', 'toes', 'hips', 'weary', 'bent', 'wide', 'joyful', 'armsUp'];

/**
 * Turns what a footballer is doing into a body. Recorded strides are blended by the player's real velocity and
 * acceleration, stances by the situation, and kicks, jumps, falls and celebrations are recorded takes laid over them.
 * The corrections on top are procedural: each foot is planted on one spot of grass until it leaves it, the boot is
 * brought to the real ball, the body leans with the forces on it and the eyes follow play. Only pictures depend on this.
 */
export class OutfieldMotion {
  readonly rig: Rig;
  private readonly pose = new BodyPose();
  private readonly mix = new PoseBlender();
  private readonly feet: Record<Side, Foot>;
  private readonly manner: Manner;
  private readonly leg: number;
  /** Where the middle of the two hip joints sits in the pelvis, and the ball of the foot from the ankle. */
  private readonly hipMid = new Vector3();
  private x = 0;
  private z = 0;
  private vx = 0;
  private vz = 0;
  private ax = 0;
  private az = 0;
  private yaw = 0;
  private spin = 0;
  private turn = 0;
  private lastKind = '';
  private lastAct: object | null = null;
  private moving = false;
  private go = 0;
  private fresh = true;
  private clock = 0;
  private crouch = 0;
  private bank = 0;
  /** When the last hop on the spot began. */
  private hop = -9;
  private alerted = false;
  private glance = { until: 0, next: 4, side: 1 };
  private readonly stances = new Float32Array(REST.length);
  private readonly gaits: { g: Gait; w: number }[] = [];
  private readonly trunk = new Float32Array(BODY);
  private readonly mean = new Float32Array(TRUNK);
  private readonly hit = new Vector3();
  /** Part of the way to the ball that the hips could not make up in a kick. */
  private readonly short = new Vector3();

  constructor(
    data: RigData,
    /** Real height over the height of the model: the animation works in the model's own metres. */
    readonly scale: number,
    private readonly seed: number,
    private readonly clips: Clips,
    info?: Footballer['info'],
  ) {
    this.rig = new Rig(data);
    this.manner = MANNERS[info ? mannerOf(info) : 'engine'];
    const { rig } = this;
    this.leg = rig.len.thigh + rig.len.shin;
    this.pose.sink = this.mix.out.sink = 0.13;
    this.hipMid.addVectors(rig.offset[rig.b.L.thigh]!, rig.offset[rig.b.R.thigh]!).multiplyScalar(0.5);
    const foot = (): Foot => ({ x: 0, z: 0, yaw: 0, from: new Vector3(), fromPitch: 0, down: true, lift: 0.5, last: 0, step: -1, height: 0, spot: null });
    this.feet = { L: foot(), R: foot() };
    this.clock = (seed * 7.31) % 60;
    this.glance.next = this.clock + 2 + (seed % 5);
    this.stances[0] = 1;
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
      this.ax = this.az = this.spin = this.turn = this.bank = 0;
      this.yaw = p.yaw;
      this.fresh = false;
      this.moving = false;
      this.go = 0;
      this.mood(9, p, w);
      this.standing();
      for (const k of SIDES) {
        const f = this.feet[k];
        this.home(k, _v);
        f.x = _v.x;
        f.z = _v.z;
        f.yaw = _v.y;
        f.step = -1;
        f.down = true;
        f.spot = null;
        placeFoot(this.rig, this.pose.foot[k], k, f.x, 0, f.z, f.yaw, 0);
        f.from.copy(this.pose.foot[k].pos);
        f.fromPitch = 0;
      }
      // Cut to somebody already running: they do not set off again.
      if (p.stepping && p.speed > 1) this.go = 1;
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
    this.ax += (ax - this.ax) * damp(10, dt);
    this.az += (az - this.az) * damp(10, dt);
    if (dt > 0) {
      const d = wrap(p.yaw - this.yaw);
      this.spin += (clamp(d / dt, -9, 9) - this.spin) * damp(10, dt);
      this.yaw += d;
    }
    this.clock += dt;

    const act = p.act;
    const kind = w.dive ? 'dive' : (act?.kind ?? '');
    if (kind !== this.lastKind || (act && act !== this.lastAct && kind === 'kick')) {
      const was = this.lastKind;
      this.mix.start(kind === 'kick' ? 0.12 : kind === 'dive' || kind === 'slide' ? 0.1 : kind === 'fall' || kind === 'stumble' ? 0.16 : was === 'dive' || was === 'fall' || was === 'slide' || was === 'rise' ? 0.4 : 0.22);
      if (kind === 'kick' || kind === 'header') this.hit.copy(w.ball);
      this.short.set(0, 0, 0);
      this.lastKind = kind;
    }
    this.lastAct = act;
    this.mood(dt, p, w);
    this.standing();
    this.walk(dt, p);
    this.carriage(p, w);
    if (w.dive) this.dive(w.dive, p);
    else if (act) this.act(p, w);
    else if (w.hands) this.carry(w);
    else this.touch(p, w);
    solveBody(this.rig, this.mix.update(dt, this.pose));
  }

  // --- Standing --------------------------------------------------------------------------------------

  /** Which stance the situation calls for. Weights move toward it, so nobody snaps from one to another. */
  private mood(dt: number, p: Footballer, w: MotionWorld): void {
    const d = Math.hypot(p.x - w.ball.x, p.z - w.ball.z);
    const tired = clamp((0.45 - p.stamina) * 3, 0, 1);
    const S = (n: StanceName) => REST.indexOf(n);
    const goal = this.goal.fill(0);
    let crouch = 0;
    const act = p.act;
    if (act?.kind === 'celebrate') goal[S(act.style === 'fist' ? 'joyful' : 'armsUp')] = 1;
    else if (act?.kind === 'dejected') goal[S(this.seed % 2 ? 'bent' : 'weary')] = 1;
    else if (p.jockey) (goal[S('toes')] = 0.8), (goal[S('wide')] = 0.2), (crouch = 0.8);
    else if (p.shield) (goal[S('ready')] = 0.6), (goal[S('wide')] = 0.4), (crouch = 0.6);
    else if (!w.live) {
      goal[S(tired > 0.4 ? (this.seed % 3 ? 'weary' : 'bent') : this.manner.rest)] = 0.75;
      goal[S('relaxed')] = 0.25;
    } else if (p.keeper) {
      const near = ramp(38, 16, d);
      goal[S('toes')] = near * 0.75;
      goal[S('ready')] = 0.25 + (1 - near) * 0.35;
      goal[S('relaxed')] = (1 - near) * 0.4;
      crouch = near * 0.6 + (w.alert ? 0.25 : 0);
    } else {
      // Ready to receive near the ball; further off weight on both feet and hands loose.
      const near = ramp(30, 9, d);
      const mine = w.meant || (d < 14 && w.ball.y > 1.2);
      const wait = p.job.kind === 'run' || p.job.kind === 'mark' || p.job.kind === 'set';
      goal[S('ready')] = near * 0.75 + (wait ? 0.2 : 0);
      goal[S('toes')] = near * (wait ? 0.25 : 0.05);
      goal[S('relaxed')] = (1 - near) * 0.7 + 0.1;
      goal[S(this.manner.rest)]! += (1 - near) * 0.25;
      goal[S(this.seed % 2 ? 'weary' : 'bent')]! += tired * (1 - near) * 1.6;
      crouch = near * 0.25;
      // In the area, waiting for a cross: side on, on the toes, arms out to feel for the marker.
      if (w.alert) (goal[S('toes')]! += 0.7), (goal[S('wide')]! += 0.45), (goal[S('relaxed')] = 0), (goal[S(this.manner.rest)]! *= 0.3), (crouch = 0.45);
      if (mine) (goal[S('ready')]! += 0.5), (goal[S('toes')]! += 0.5), (goal[S('relaxed')] = 0), (crouch = 0.6);
    }
    let sum = 0;
    for (let i = 0; i < goal.length; i++) sum += goal[i]!;
    const k = damp(4.5, dt);
    for (let i = 0; i < goal.length; i++) this.stances[i]! += (goal[i]! / sum - this.stances[i]!) * k;
    this.crouch += (crouch - this.crouch) * damp(6, dt);
  }
  private readonly goal = new Float32Array(REST.length);
  private readonly rest = new Float32Array(BODY);

  private standing(): void {
    const out = this.rest.fill(0);
    let sum = 0;
    REST.forEach((n, i) => {
      const w = this.stances[i]!;
      if (w < 0.02) return;
      sum += w;
      const t = this.clips.stances[n];
      // Nobody shifts their weight in time with anybody else.
      Clips.body(t, this.clock * (0.85 + ((this.seed * 13) % 7) * 0.05) + this.seed * 1.7 + i, _f, true);
      for (let c = 0; c < BODY; c++) out[c]! += _f[c]! * w;
    });
    for (let c = 0; c < BODY; c++) out[c]! /= sum;
  }

  /** Where a foot belongs when standing: x, z of the ball of the foot, y its heading. */
  private home(k: Side, out: Vector3): Vector3 {
    const c = FOOT[k];
    const { yaw } = this;
    const toe = this.rig.offset[this.rig.b[k].toe]!;
    const fy = yaw + clamp(this.rest[c + 4]!, -0.6, 0.6);
    const lx = this.rest[c]! * this.leg;
    const lz = this.rest[c + 2]! * this.leg;
    const x = this.x + Math.cos(yaw) * lx + Math.sin(yaw) * lz + Math.cos(fy) * toe.x + Math.sin(fy) * toe.z;
    const z = this.z - Math.sin(yaw) * lx + Math.cos(yaw) * lz - Math.sin(fy) * toe.x + Math.cos(fy) * toe.z;
    return out.set(x, fy, z);
  }

  // --- Walking and running --------------------------------------------------------------------------

  /** Recorded strides, weighted by where and how fast the body goes and what forces act on it. */
  private choose(vf: number, vl: number, af: number, al: number, p: Footballer): void {
    const { gaits, clips } = this;
    gaits.length = 0;
    const add = (n: GaitName, w: number, side = 0) => {
      if (w > 0.01) gaits.push({ g: clips.gaits[n][side as 0 | 1], w });
    };
    const v = Math.hypot(vf, vl);
    const s = v / this.leg;
    const a = Math.abs(Math.atan2(vl, vf));
    const fw = 1 - ramp(0.55, 1.15, a);
    const bw = ramp(1.95, 2.55, a);
    const sw = Math.max(0, 1 - fw - bw);
    const side = vl > 0 ? 0 : 1;
    const between = (names: GaitName[], w: number, sd: number) => {
      let i = 1;
      while (i < names.length - 1 && s > clips.gaits[names[i]!][0].v) i++;
      const lo = clips.gaits[names[i - 1]!][0].v;
      const hi = clips.gaits[names[i]!][0].v;
      const k = clamp((s - lo) / (hi - lo), 0, 1);
      add(names[i - 1]!, w * (1 - k), sd);
      add(names[i]!, w * k, sd);
    };
    if (fw > 0.01) {
      const joy = p.act?.kind === 'celebrate' ? ({ plane: 'plane', arms: 'armsUp', fist: 'chest' } as Record<string, GaitName>)[p.act.style] : undefined;
      if (joy) return add(joy, 1);
      const drive = clamp((af - 1.4) / 4, 0, 0.9) * ramp(0.6, 1.6, v) * (1 - ramp(5, 7.6, v));
      const brake = clamp((-af - 2) / 4.5, 0, 0.9) * ramp(0.8, 2.2, v) * (1 - 0.6 * ramp(5, 8, v));
      const curve = clamp((Math.abs(al) - 1.5) / 9, 0, 1) * (1 - drive - brake) * ramp(2.2, 3.6, v) * (1 - 0.55 * ramp(5.5, 8, v));
      add('drive', drive * fw);
      add('brake', brake * fw);
      // The recorded turn is to the left.
      add('curve', curve * fw, al > 0 === this.leftTurn ? 0 : 1);
      const left = fw * (1 - drive - brake - curve);
      const weary = clamp((0.4 - p.stamina) * 2.4, 0, 0.8) * (1 - ramp(1.4, 2.2, v));
      add('tired', left * weary);
      between(AHEAD, left * (1 - weary), 0);
    }
    if (sw > 0.01) between(['sidestep', 'shuffle'], sw, side);
    if (bw > 0.01) between(['back', 'backrun'], bw, side);
  }
  private get leftTurn(): boolean {
    return this.clips.gaits.curve[0].turn > 0;
  }

  private walk(dt: number, p: Footballer): void {
    const { rig, pose, leg } = this;
    const v = Math.hypot(this.vx, this.vz);
    const kicking = p.act?.kind === 'kick' && p.act.t < p.act.at + 0.36;
    // Going diagonally the hips turn part of the way to where the body is going, the chest stays with the play.
    const dir = v > 0.3 ? wrap(Math.atan2(this.vx, this.vz) - this.yaw) : 0;
    this.turn += (0.62 * Math.sin(2 * dir) * ramp(0.4, 1.4, v) * (Math.abs(dir) > Math.PI / 2 ? 0.7 : 1) - this.turn) * damp(9, dt);
    const H = this.yaw + this.turn;
    const sh = Math.sin(H);
    const ch = Math.cos(H);
    const vf = this.vx * sh + this.vz * ch;
    const vl = this.vx * ch - this.vz * sh;
    const af = this.ax * sh + this.az * ch;
    const al = this.ax * ch - this.az * sh;

    // Passing through a standstill on the way back is not standing.
    const go = p.stepping && (v > 0.25 || kicking || p.wish > 1);
    if (go !== this.moving) {
      this.moving = go;
      for (const k of SIDES) {
        const f = this.feet[k];
        if (!go && !f.down) {
          // Bring a foot that is in the air down beside the other.
          f.step = 0;
          f.height = Math.max(0, f.from.y);
        } else f.step = -1;
        f.last = 0;
        f.spot = null;
      }
    }
    this.go += ((go ? 1 : 0) - this.go) * damp(go ? 11 : 8, dt);
    this.choose(vf, vl, af, al, p);
    const cyc = p.stride;
    const speedUp = clamp(v / 1.25, 0.25, 1);
    const g = this.trunk.fill(0);
    const mean = this.mean.fill(0);
    let duty = 0;
    let strikeR = 0;
    let total = 0;
    for (const { g: q, w } of this.gaits) {
      this.clips.trunk(q, cyc, g, w, true);
      for (let c = 0; c < TRUNK; c++) mean[c]! += q.mean[c]! * w;
      duty += ((q.duty.L + q.duty.R) / 2) * w;
      strikeR += q.strike.R * w;
      total += w;
    }
    if (total < 0.01) return;
    for (let c = 0; c < TRUNK; c++) (g[c]! /= total), (mean[c]! /= total);
    duty /= total;
    strikeR /= total;
    // Personality, and smaller movements when only strolling.
    const m = this.manner;
    const run = ramp(1.8, 4, v);
    for (let c = 0; c < TRUNK; c++) {
      const amp = c >= 12 ? m.arms : c === 4 || c === 7 ? m.twist : c === 1 ? m.bounce : 1;
      g[c] = mean[c]! + (g[c]! - mean[c]!) * amp * speedUp;
    }
    g[12]! += m.wide * (0.4 + run * 0.6);
    g[18]! += m.wide * (0.4 + run * 0.6);
    g[1]! += m.hips * run;
    g[6]! += m.lean * run;

    const facing = v > 0.1 ? (this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw)) / v : 1;
    const real = v * this.scale;
    const T = kicking ? Math.min(STRIDE.kick, cadence(real, facing)) : cadence(real, facing);
    this.bank += (clamp(Math.atan(al / 9.8) * 0.72, -0.52, 0.52) * ramp(0.8, 3, v) - this.bank) * damp(10, dt);

    for (const k of SIDES) {
      const f = this.feet[k];
      const out = pose.foot[k];
      const c = FOOT[k];
      out.kneeOut = this.crouch * 0.3;
      if (!this.moving) {
        this.home(k, _v);
        const o = this.feet[other(k)];
        const off = Math.hypot(_v.x - f.x, _v.z - f.z);
        const turn = Math.abs(wrap(_v.y - f.yaw));
        if (f.step < 0 && (o.step < 0 || o.step > 0.7) && (off > 0.11 || turn > 0.38)) {
          f.step = 0;
          f.height = 0;
          placeFoot(rig, out, k, f.x, 0, f.z, f.yaw, 0);
          f.from.copy(out.pos);
        }
        const heel = clamp(this.rest[c + 3]!, -0.05, 0.5);
        if (f.step >= 0) {
          f.step = Math.min(1, f.step + dt / 0.27);
          const q = smooth(f.step);
          placeFoot(rig, out, k, _v.x, 0, _v.z, _v.y, heel);
          _w.copy(out.pos);
          out.pos.lerpVectors(f.from, _w, q);
          out.pos.y = lerp(f.from.y, _w.y, q) + Math.sin(Math.PI * f.step) * 0.055;
          out.q.setFromEuler(_e.set(0.25 * Math.sin(Math.PI * f.step), f.yaw + wrap(_v.y - f.yaw) * q, 0, 'YXZ'));
          out.toeBend = 0;
          out.pin = 0;
          if (f.step >= 1) (f.step = -1), (f.x = _v.x), (f.z = _v.z), (f.yaw = _v.y), (f.down = true);
          continue;
        }
        placeFoot(rig, out, k, f.x, 0, f.z, f.yaw, heel);
        out.pin = 1;
        f.down = true;
        f.from.copy(out.pos);
        continue;
      }
      const strike = k === 'L' ? 0 : strikeR;
      const ph = (cyc - strike + 2) % 1;
      const wrapped = ph < f.last - 0.4;
      f.last = ph;
      if (f.down) {
        const far = Math.hypot(f.x - this.x, f.z - this.z);
        const behind = v > 0.3 && (f.x - this.x) * this.vx + (f.z - this.z) * this.vz < 0;
        // A leg only reaches so far: past that the foot leaves early.
        const early = far > leg * (behind ? 0.74 : 0.9) && ph > 0.04;
        if (ph >= duty || early) {
          f.down = false;
          f.lift = Math.min(0.88, early ? Math.min(ph, duty) : ph);
          f.spot = null;
        }
      } else if (ph < duty && (wrapped || ph < 0.1)) {
        f.down = true;
        this.landing(k, 0, T, duty, vf, vl, H, _v);
        f.x = _v.x;
        f.z = _v.z;
        f.yaw = _v.y;
        f.spot = null;
      }
      if (f.down) {
        _stance.fill(0);
        for (const { g: q, w } of this.gaits) Clips.row(q.stance[k], 4, ph / duty, _stance, w / total);
        // Planted: the body travels over a foot that stays where it is.
        placeFoot(rig, out, k, f.x, 0, f.z, f.yaw, clamp(_stance[0]!, -0.5, 1.25), clamp(_stance[2]!, -0.2, 0.2));
        out.pin = 1;
        f.from.copy(out.pos);
        f.fromPitch = _stance[0]!;
      } else {
        const q = clamp((ph - f.lift) / (1 - f.lift), 0, 1);
        this.landing(k, (1 - ph) * T, T, duty, vf, vl, H, _v);
        _stance.fill(0);
        const r = _row.fill(0);
        let h0 = 0;
        let h1 = 0;
        for (const { g: j, w } of this.gaits) {
          const n = w / total;
          Clips.row(j.stance[k], 4, 0, _stance, n);
          Clips.row(j.swing[k], 7, q, r, n);
          h0 += j.swing[k][2]! * n;
          h1 += j.swing[k][j.swing[k].length - 5]! * n;
        }
        placeFoot(rig, out, k, _v.x, 0, _v.z, _v.y, clamp(_stance[0]!, -0.5, 0.6));
        _w.copy(out.pos);
        const A = f.from;
        const dx = _w.x - A.x;
        const dz = _w.z - A.z;
        const L = Math.hypot(dx, dz) || 1;
        const aside = r[1]! * leg * clamp(L / (0.8 * leg), 0, 1);
        const low = rig.ankleHeight;
        out.pos.set(A.x + dx * r[0]! + (dz / L) * aside, low + r[2]! * leg * (0.35 + 0.65 * speedUp) * (r[2]! > 0.25 ? lerp(1, m.heel, run) : 1), A.z + dz * r[0]! - (dx / L) * aside);
        out.pos.y += (A.y - low - h0 * leg) * (1 - q) ** 2 + (_w.y - low - h1 * leg) * q * q;
        out.pos.y = Math.max(out.pos.y, low * 0.8);
        // When the body turns over a foot, the free leg is drawn in under it instead of swinging out wide.
        const side = (out.pos.x - this.x) * ch - (out.pos.z - this.z) * sh;
        const over = Math.abs(side) - (0.3 * leg + Math.abs(vl) * 0.1);
        if (over > 0) {
          const pull = Math.sign(side) * over * 0.85 * ramp(0, 0.3, q);
          out.pos.x -= ch * pull;
          out.pos.z += sh * pull;
          out.pos.y = lerp(out.pos.y, Math.min(out.pos.y, low + 0.3), ramp(0, 0.3, q) * clamp(over * 4, 0, 1));
        }
        out.q.setFromEuler(_e.set(clamp(r[3]! + (f.fromPitch - (f.lift > duty + 0.02 ? r[3]! : f.fromPitch)) * (1 - q) ** 4, -0.6, 2.1), f.yaw + wrap(_v.y - f.yaw) * smooth(q), clamp(r[5]!, -0.35, 0.35), 'YXZ'));
        out.toeBend = clamp(r[6]!, -0.6, 0.2);
        out.pin = 0;
      }
    }
  }

  /** Where a foot will come down: x, z of the ball of the foot, y its heading. */
  private landing(k: Side, left: number, T: number, duty: number, vf: number, vl: number, H: number, out: Vector3): Vector3 {
    const f = this.feet[k];
    if (f.spot) return out.set(f.spot.x, f.spot.yaw, f.spot.z);
    const { leg } = this;
    let ux = 0;
    let uz = 0;
    let fy = 0;
    let total = 0;
    for (const { g, w } of this.gaits) {
      ux += g.under[k][0] * w;
      uz += g.under[k][1] * w;
      fy += g.stance[k][1]! * w;
      total += w;
    }
    ux = (ux / total) * leg;
    uz = (uz / total) * leg;
    // Half the ground covered while it is down lies ahead of the hips. Leaning puts the feet out from under the body.
    const half = (duty * T) / 2;
    ux += clamp(vl * half, -0.5 * leg, 0.5 * leg) - Math.tan(this.bank) * leg * 0.62;
    uz += clamp(vf * half, -0.45 * leg, 0.5 * leg);
    ux += lat(k) * this.crouch * 0.05;
    const h = H + this.spin * left * 0.7;
    const s = Math.sin(h);
    const c = Math.cos(h);
    const yaw = h + clamp(fy / total, -0.35, 0.35);
    const toe = this.rig.offset[this.rig.b[k].toe]!;
    // Where the hips will be by then.
    const ease = 0.35 * left * left;
    const x = this.x + this.vx * left + this.ax * ease + c * ux + s * uz + Math.cos(yaw) * toe.x + Math.sin(yaw) * toe.z;
    const z = this.z + this.vz * left + this.az * ease - s * ux + c * uz - Math.sin(yaw) * toe.x + Math.cos(yaw) * toe.z;
    return out.set(x, yaw, z);
  }

  // --- Trunk, arms and eyes ---------------------------------------------------------------------------

  /** Writes trunk columns into the pose, standing at (x, z) and facing `H`. */
  private trunkTo(t: Float32Array, x: number, z: number, H: number, out: BodyPose): void {
    const { leg, rig } = this;
    out.pelvisQ.setFromEuler(_e.set(t[3]!, H + t[4]!, t[5]!, 'YXZ'));
    const s = Math.sin(H);
    const c = Math.cos(H);
    out.pelvis.set(x + (c * t[0]! + s * t[2]!) * leg, rig.ankleHeight + t[1]! * leg, z + (-s * t[0]! + c * t[2]!) * leg);
    out.pelvis.sub(_v.copy(this.hipMid).applyQuaternion(out.pelvisQ));
    out.spine.set(t[6]!, t[7]!, t[8]!);
    out.head.set(t[9]!, t[10]!, t[11]!);
    for (const k of SIDES) {
      const i = k === 'L' ? 12 : 18;
      const a = out.arm[k];
      a.pos.set(t[i]!, t[i + 1]!, t[i + 2]!);
      a.elbow.set(t[i + 3]!, t[i + 4]!, t[i + 5]!);
    }
  }

  private carriage(p: Footballer, w: MotionWorld): void {
    const { pose } = this;
    const k = smooth(this.go);
    const t = this.trunk;
    const v = Math.hypot(this.vx, this.vz);
    const run = ramp(1.8, 4.5, v);
    const c = this.crouch;
    // Ready arms and bent knees stay while shuffling about.
    const guard = p.jockey ? 0.7 : p.keeper && c > 0.1 ? 0.6 * (1 - run) : p.shield ? 0.5 : 0;
    for (let i = 0; i < TRUNK; i++) {
      const own = i >= 12 ? Math.max(1 - k, guard * (1 - run * 0.5)) : 1 - k;
      t[i] = lerp(t[i]!, this.rest[i]!, own);
    }
    t[1]! -= c * 0.055 * k;
    t[6]! += c * 0.12 * k;
    const { yaw } = this;
    const af = this.ax * Math.sin(yaw) + this.az * Math.cos(yaw);
    const tired = clamp(0.6 - p.stamina, 0, 0.5);
    const lean = clamp(af * 0.012, -0.1, 0.13) * k;
    t[3]! += lean * 0.5;
    t[6]! += lean * 0.5 + tired * 0.14;
    t[9]! += tired * 0.15;
    // Into the bend, head level.
    t[5]! -= this.bank * 0.62 * k;
    t[8]! += this.bank * 0.12 * k;
    t[7]! -= this.turn;
    // Weight sits between the feet when standing.
    const mx = (this.feet.L.x + this.feet.R.x) / 2 - Math.sin(yaw) * 0.09;
    const mz = (this.feet.L.z + this.feet.R.z) / 2 - Math.cos(yaw) * 0.09;
    const still = (1 - k) * 0.55;
    const H = yaw + this.turn;

    // Eyes: on the ball, up the field when carrying it, and now and then over the shoulder.
    const s = 1 / this.scale;
    const to = wrap(Math.atan2(w.ball.x * s - this.x, w.ball.z * s - this.z) - yaw);
    const far = Math.hypot(w.ball.x * s - this.x, w.ball.z * s - this.z);
    t[7]! += clamp(to * 0.32, -0.32, 0.32) * (1 - ramp(5, 8, v) * 0.6) * (far > 1.5 ? 1 : 0.3);
    this.trunkTo(t, lerp(this.x, mx, still), lerp(this.z, mz, still), H, pose);
    pose.head.multiplyScalar(0.35);
    pose.look.set(w.ball.x * s, clamp(w.ball.y * s, 0.3, 5), w.ball.z * s);
    pose.lookW = 0.88 * (1 - 0.7 * ramp(1.7, 2.5, Math.abs(to)));
    const g = this.glance;
    if (this.clock > g.next) {
      g.until = this.clock + 0.55;
      g.next = this.clock + 3.5 + ((this.seed * 17 + Math.floor(this.clock) * 7) % 11) * 0.45;
      g.side = (Math.floor(this.clock * 3) + this.seed) % 2 ? 1 : -1;
    }
    if (w.owner) {
      const up = 0.5 + 0.5 * Math.sin(this.clock * 2.6 + this.seed);
      _w.set(this.x + Math.sin(yaw) * 9, 1.2, this.z + Math.cos(yaw) * 9);
      pose.look.lerp(_w, 0.25 + 0.6 * up);
    } else if (w.live && !p.act && far > 9 && this.clock < g.until) {
      _w.set(this.x + Math.sin(yaw + g.side * 1.5) * 9, 1.4, this.z + Math.cos(yaw + g.side * 1.5) * 9);
      pose.look.copy(_w);
    }
    // A keeper's little hop as a shot is about to come, landing on both feet ready to go either way.
    if (p.keeper && w.alert && !this.alerted && this.clock - this.hop > 0.9) this.hop = this.clock;
    this.alerted = w.alert;
    const h = (this.clock - this.hop) / 0.26;
    if (p.keeper && h < 1 && h > 0 && !this.moving) {
      const up = Math.sin(Math.PI * h) * 0.055;
      pose.pelvis.y += up * 1.25;
      for (const q of SIDES) (pose.foot[q].pos.y += up), (pose.foot[q].pin = 0);
    }
    pose.grip.w = 0;
    for (const q of SIDES) {
      const a = pose.arm[q];
      a.worldW = 0;
      a.palmW = 0;
      a.curl = lerp(0.42, 0.85, run);
      a.spread = 0;
      a.shrug = 0;
      a.onHead = 0;
      if (p.keeper && !w.hands && c > 0.05) {
        // Hands in front, open to the ball.
        const o = clamp(c * 1.5, 0, 1) * (1 - run);
        a.pos.lerp(_w.set(0.34, -0.52, 0.52), o);
        a.elbow.lerp(_w.set(0.8, -0.6, -0.3), o);
        a.curl = lerp(a.curl, 0.12, o);
        a.spread = o;
      } else if (p.shield) a.pos.lerp(_w.set(0.72, -0.42, -0.1), 0.6);
    }
  }

  /** A frame of a recorded take, turned round for the other foot when asked. */
  private frame(name: ActionName, seconds: number, flip: boolean, root?: [number, number, number]): Float32Array {
    const t = this.clips.actions[name];
    Clips.body(t, seconds, _f);
    if (root) {
      Clips.root(t, seconds, root);
      if (flip) (root[0] = -root[0]), (root[2] = -root[2]);
    }
    return flip ? mirror(_f, _g) : _f;
  }

  /** Lay a recorded body over the pose: trunk, arms and, if wanted, legs. Standing at (x, z), heading `H`. */
  private lay(t: Float32Array, x: number, z: number, H: number, body: number, arms: number, legs: number): void {
    const { pose, leg } = this;
    const o = this.over;
    this.trunkTo(t, x, z, H, o);
    pose.pelvis.lerp(o.pelvis, body);
    pose.pelvisQ.slerp(o.pelvisQ, body);
    pose.spine.lerp(o.spine, body);
    pose.head.lerp(o.head.multiplyScalar(0.6), body);
    const s = Math.sin(H);
    const c = Math.cos(H);
    for (const k of SIDES) {
      pose.arm[k].pos.lerp(o.arm[k].pos, arms);
      pose.arm[k].elbow.lerp(o.arm[k].elbow, arms);
      if (legs <= 0) continue;
      const i = FOOT[k];
      const f = pose.foot[k];
      f.pos.lerp(_w.set(x + (c * t[i]! + s * t[i + 2]!) * leg, this.rig.ankleHeight + Math.max(-0.02, t[i + 1]!) * leg, z + (-s * t[i]! + c * t[i + 2]!) * leg), legs);
      f.q.slerp(_q.setFromEuler(_e.set(t[i + 3]!, H + t[i + 4]!, t[i + 5]!, 'YXZ')), legs);
      f.toeBend = lerp(f.toeBend, clamp(t[i + 6]!, -0.6, 0.2), legs);
      if (legs > 0.5) f.pin = 0;
    }
  }
  private readonly over = new BodyPose();

  /** Reach for the ball with the foot that is about to play it. */
  private touch(p: Footballer, w: MotionWorld): void {
    const s = 1 / this.scale;
    const bx = w.ball.x * s;
    const bz = w.ball.z * s;
    const by = w.ball.y * s;
    const d = Math.hypot(bx - this.x, bz - this.z);
    if (by > 0.6 || p.touch.age > 1.5) return;
    const after = 1 - ramp(0.02, 0.17, p.touch.age);
    // Coming up to the next one: the swinging foot steers toward the ball.
    const due = w.owner && d < 0.95 && after <= 0 ? ramp(0.95, 0.6, d) : 0;
    const k = Math.max(after, due * 0.8);
    if (k <= 0) return;
    const side: Side = after > 0 ? p.touch.foot : this.feet.L.down ? 'R' : 'L';
    if (after <= 0 && this.feet[side].down) return;
    const f = this.pose.foot[side];
    const tx = after > 0 ? p.touch.x * s + this.vx * p.touch.age * 0.5 : bx;
    const tz = after > 0 ? p.touch.z * s + this.vz * p.touch.age * 0.5 : bz;
    const ux = Math.sin(p.yaw);
    const uz = Math.cos(p.yaw);
    _w.set(tx - ux * 0.2, this.rig.ankleHeight + 0.045, tz - uz * 0.2);
    if (Math.hypot(_w.x - this.x, _w.z - this.z) > 0.95) return;
    const ph = after > 0 ? 1 : ramp(0.35, 0.85, (p.stride - (side === 'L' ? 0 : 0.5) + 1) % 1);
    f.pos.lerp(_w, k * ph);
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

  /** Over the ball and back against it with the heel; the body goes on the way it was going. */
  private heel(p: Footballer, w: MotionWorld): void {
    const { pose, rig } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const tau = a.t - a.at;
    if (!a.done) this.hit.set(w.ball.x - w.ballVel.x * Math.min(0, tau), w.ball.y, w.ball.z - w.ballVel.z * Math.min(0, tau));
    const c = _b.copy(this.hit).multiplyScalar(s);
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const f = pose.foot[a.foot];
    // In front of it, then back until the heel is on it, then a short way through.
    const along = tau < 0 ? lerp(0.34, 0.17, ramp(-0.07, 0, tau)) : lerp(0.17, -0.02, ramp(0, 0.09, tau));
    const e = ramp(0, a.at * 0.6, a.t) * (1 - ramp(0.1, 0.24, tau));
    f.pos.lerp(_w.set(c.x + fx * along, rig.ankleHeight + (tau < 0 ? 0.09 * (1 - ramp(-0.06, 0, tau)) + 0.03 : 0.05 + 0.1 * ramp(0, 0.12, tau)), c.z + fz * along), e);
    f.q.slerp(_q.setFromEuler(_e.set(tau < 0 ? -0.15 : 0.45 * ramp(0, 0.1, tau), p.yaw, 0, 'YXZ')), e);
    f.pin = 0;
    pose.spine.x += 0.1 * e;
    pose.spine.y += lat(a.foot) * -0.22 * e;
    pose.arm[other(a.foot)].pos.lerp(_w.set(0.72, -0.4, 0.3), e);
    pose.arm[a.foot].pos.lerp(_w.set(0.66, -0.5, -0.35), e);
    pose.look.lerp(_w.copy(c).setY(0.3), 0.6 * e);
  }

  /** A ball at chest height hooked in while falling away from it: up, over, down on the back, and up again. */
  private scissor(p: Footballer, w: MotionWorld): void {
    const { pose } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const tau = a.t - a.at;
    const H = a.yaw;
    const sh = Math.sin(H);
    const ch = Math.cos(H);
    if (!a.done) this.hit.set(w.ball.x - w.ballVel.x * Math.min(0, tau), w.ball.y, w.ball.z - w.ballVel.z * Math.min(0, tau));
    const c = _b.copy(this.hit).multiplyScalar(s);
    const land = 0.3;
    const end = 1 - ramp(a.dur - 0.22, a.dur, a.t);
    if (tau > land) {
      const t = this.frame('riseBack', lerp(1.05, 3.3, clamp((tau - land) / (a.dur - a.at - land), 0, 1)), a.foot === 'L');
      this.lay(t, this.x, this.z, H, end, end, end);
      pose.lookW *= 1 - end * 0.8;
      return;
    }
    const q = ramp(0.03, a.at * 0.85, a.t);
    const drop = ramp(0.04, land, tau);
    const hips = lerp(clamp(c.y - 0.2, 0.7, 1.2), 0.17, drop);
    pose.pelvis.y = lerp(pose.pelvis.y, hips, q);
    pose.pelvisQ.slerp(_q.setFromEuler(_e.set(lerp(-1.0, -1.45, drop), H, lat(a.foot) * 0.35 * (1 - drop), 'YXZ')), q);
    pose.spine.set(lerp(pose.spine.x, lerp(0.5, 0.25, drop), q), 0, 0);
    pose.head.set(0.45 * q, 0, 0);
    pose.look.lerp(_w.copy(c), q);
    const kicker = pose.foot[a.foot];
    const rest = pose.foot[other(a.foot)];
    const strike = ramp(-0.13, 0, tau);
    const through = ramp(0, 0.2, tau);
    // The free leg goes up first and scissors down as the other comes through.
    const lx = ch * lat(a.foot);
    const lz = -sh * lat(a.foot);
    _w.set(lerp(this.x + sh * 0.35 + lx * 0.12, c.x - sh * 0.2, strike), lerp(0.55, c.y - 0.03, strike), lerp(this.z + ch * 0.35 + lz * 0.12, c.z - ch * 0.2, strike));
    _w.x += lerp(0, this.x + sh * 0.72 - _w.x, through);
    _w.y = lerp(_w.y, 0.42, through);
    _w.z += lerp(0, this.z + ch * 0.72 - _w.z, through);
    kicker.pos.lerp(_w, q);
    kicker.q.slerp(_q.setFromEuler(_e.set(lerp(0.2, -0.5, through), H, 0, 'YXZ')), q);
    kicker.pin = 0;
    const lift = bump(-0.3, 0.06, tau);
    rest.pos.lerp(_w.set(this.x + sh * lerp(0.42, 0.62, drop) - lx * 0.14, lerp(0.42 + 0.45 * lift, 0.1, drop), this.z + ch * lerp(0.42, 0.62, drop) - lz * 0.14), q);
    rest.q.slerp(_q.setFromEuler(_e.set(0.35, H, 0, 'YXZ')), q);
    rest.pin = 0;
    for (const k of SIDES) {
      pose.arm[k].pos.lerp(_w.set(0.8, lerp(-0.1, -0.55, drop), lerp(0.1, -0.35, drop)), q);
      pose.arm[k].curl = lerp(pose.arm[k].curl, 0.15, q);
    }
  }

  /** Striking the ball: a recorded kick, warped so that the boot is on the real ball at the moment of contact. */
  private kick(p: Footballer, w: MotionWorld): void {
    const { pose, rig, leg } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const tau = a.t - a.at;
    if (!a.done) this.hit.set(w.ball.x - w.ballVel.x * Math.min(0, tau), w.ball.y, w.ball.z - w.ballVel.z * Math.min(0, tau));
    const c = _b.copy(this.hit).multiplyScalar(s);
    const lofted = a.style === 'clear' || a.style === 'lob' || a.style === 'loftedThrough' || a.style === 'cross' || a.style === 'highCross' || a.style === 'drivenCross';
    const shot = a.style === 'shot' || a.style === 'powerShot' || lofted;
    const inside = !shot && a.style !== 'driven' && a.style !== 'chip';
    const big = shot ? lerp(0.72, 1, a.power) : a.style === 'finesse' ? 0.8 : lerp(0.4, 0.62, a.power);
    const name: ActionName = inside ? 'kickPlaced' : a.style === 'powerShot' || (a.style === 'shot' && a.power > 0.7) ? 'kickDrive' : p.speed > 4.6 ? 'kickRun' : this.manner.kick;
    const clip = this.clips.actions[name];
    const flip = a.foot === 'L';
    const o = other(a.foot);
    const H = a.yaw;
    const sh = Math.sin(H);
    const ch = Math.cos(H);
    const lead = clamp(1 + tau / a.at, 0, 1);
    const fade = 1 - ramp(0.14, 0.42, tau);
    const e = ramp(0, 0.55, lead) * fade;
    // The take is laid down so that its boot meets the ball: these are its hips and feet at contact.
    const key = this.frame(name, clip.key, flip, _r);
    const kf = FOOT[a.foot];
    const of = FOOT[o];
    const kx = (_r[0] + key[kf]!) * leg;
    const kz = (_r[1] + key[kf + 2]!) * leg;
    const ox = (_r[0] + key[of]!) * leg;
    const oz = (_r[1] + key[of + 2]!) * leg;
    // Ankle at contact: behind the ball, at its height.
    const at = Z.set(c.x - sh * 0.2, clamp(c.y - 0.02, rig.ankleHeight + 0.02, 1.2), c.z - ch * 0.2);
    if (inside) at.addScaledVector(X.set(ch, 0, -sh), -lat(a.foot) * 0.03);
    const wx = at.x - (ch * kx + sh * kz);
    const wz = at.z - (-sh * kx + ch * kz);
    if (this.feet[o].spot === null && tau < -0.02 && !this.feet[o].down) {
      // The standing foot goes down beside the ball.
      const yaw = H + clamp(key[of + 4]!, -0.35, 0.35);
      const toe = rig.offset[rig.b[o].toe]!;
      const r = this.short;
      const x = wx + ch * ox + sh * oz - r.x + Math.cos(yaw) * toe.x + Math.sin(yaw) * toe.z;
      const z = wz - sh * ox + ch * oz - r.z - Math.sin(yaw) * toe.x + Math.cos(yaw) * toe.z;
      // Where the hips pass over it, and no further from there than a leg can stand.
      const px = this.x - this.vx * tau;
      const pz = this.z - this.vz * tau;
      const k = Math.min(1, (0.62 * leg) / (Math.hypot(x - px, z - pz) || 1));
      this.feet[o].spot = { x: px + (x - px) * k, z: pz + (z - pz) * k, yaw };
    }
    const t = this.frame(name, clip.key + tau, flip, _r);
    // Hips toward where the take has them, as far as is believable; the leg makes up the rest.
    const rx = wx + (ch * _r[0] + sh * _r[1]) * leg;
    const rz = wz + (-sh * _r[0] + ch * _r[1]) * leg;
    const dx = rx - this.x;
    const dz = rz - this.z;
    const d = Math.hypot(dx, dz);
    const m = d > 0.34 ? 0.34 / d : 1;
    this.short.set(dx * (1 - m), 0, dz * (1 - m));
    const hx = this.x + dx * m * e;
    const hz = this.z + dz * m * e;
    const strong = e * lerp(0.55, 1, big);
    const f = pose.foot[a.foot];
    const swing = _w.copy(f.pos).clone();
    this.lay(t, hx, hz, H, strong, e * lerp(0.4, 1, big), 0);
    // Kicking leg, from the hips of the take.
    const i = kf;
    const reach = lerp(0.5, 1, big);
    const tx = (t[i]! - t[0]!) * leg;
    const tz = (t[i + 2]! - t[2]!) * leg * reach;
    const ty = rig.ankleHeight + (t[i + 1]! * (tau < 0 ? reach : lerp(0.5, 1, big))) * leg;
    const target = Y.set(hx + ch * (t[0]! * leg + tx) + sh * (t[2]! * leg + tz), ty, hz - sh * (t[0]! * leg + tx) + ch * (t[2]! * leg + tz));
    // At contact the boot is on the ball, whatever the recording says.
    const g = tau < 0 ? ramp(-0.13, 0, tau) : 1 - ramp(0.02, 0.15, tau);
    target.lerp(at, g);
    if (tau >= 0) target.addScaledVector(X.set(sh, 0.35 * big, ch), 0.14 * bump(0, 0.16, tau));
    f.pos.lerpVectors(swing, target, tau < 0 ? ramp(0, 0.35, lead) : fade);
    const turn = inside ? lat(a.foot) * lerp(1.0, 0.75, a.power) * ramp(-0.16, -0.03, tau) * (1 - ramp(0.1, 0.25, tau)) : 0;
    _q.setFromEuler(_e.set(inside ? lerp(t[i + 3]!, -0.05, ramp(-0.12, 0, tau) * (1 - ramp(0.05, 0.2, tau))) : t[i + 3]!, H + t[i + 4]! * 0.6 + turn, t[i + 5]! * 0.6, 'YXZ'));
    f.q.slerp(_q, tau < 0 ? ramp(0, 0.35, lead) : fade);
    f.toeBend = lerp(f.toeBend, 0, e);
    f.pin = 0;
    pose.look.lerp(_w.copy(c).setY(Math.max(c.y, 0.2)), 0.85 * (1 - ramp(0.05, 0.3, tau)));
    if (a.way === 'volley') {
      // Room for a leg this high: the trunk leans away from it, arms out.
      const high = clamp((c.y - 0.25) / 0.7, 0, 1) * e;
      pose.pelvisQ.multiply(_q.setFromEuler(_e.set(-0.12 * high, 0, lat(a.foot) * 0.42 * high)));
      pose.spine.z += lat(a.foot) * 0.2 * high;
      f.toeBend = lerp(f.toeBend, 0, high);
      pose.arm[o].pos.lerp(_w.set(0.86, 0.02, 0.2), high);
      pose.arm[a.foot].pos.lerp(_w.set(0.8, -0.35, -0.3), high * 0.8);
    }
  }

  /** Off the ground for the ball, the trunk drawn back and thrown at it. */
  private header(p: Footballer): void {
    const { pose, rig, leg } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const clip = this.clips.actions.jump;
    const only = a.style === 'jump';
    const tau = only ? a.t - 0.36 : a.t - a.at;
    if (a.style === 'diving') {
      // Full length at a ball too low to stand for.
      const q = ramp(0, a.at * 0.9, a.t) * (1 - ramp(a.dur - 0.5, a.dur, a.t));
      const fall = ramp(a.at, a.at + 0.24, a.t);
      const H = a.yaw;
      const up = lerp(clamp(a.y * s - 0.12, 0.45, 1.05), 0.17, fall);
      pose.pelvis.y = lerp(pose.pelvis.y, up, q);
      pose.pelvisQ.slerp(_q.setFromEuler(_e.set(lerp(1.25, 1.5, fall), H, 0, 'YXZ')), q);
      pose.spine.set(lerp(pose.spine.x, -0.12, q), 0, 0);
      pose.head.set(lerp(-0.5, -0.2, fall) * q, 0, 0);
      pose.lookW *= 1 - q;
      for (const k of SIDES) {
        const f = pose.foot[k];
        f.pos.lerp(_w.set(this.x - Math.sin(H) * 0.82 + Math.cos(H) * lat(k) * 0.13, up + (k === 'L' ? 0.16 : 0.02) * (1 - fall), this.z - Math.cos(H) * 0.82 - Math.sin(H) * lat(k) * 0.13), q);
        f.q.slerp(_q.setFromEuler(_e.set(1.9, H, 0, 'YXZ')), q);
        f.pin = 1 - q;
        pose.arm[k].pos.lerp(_w.set(0.62, lerp(-0.2, 0.25, fall), lerp(0.1, 0.62, fall)), q);
        pose.arm[k].curl = 0.3;
      }
      return;
    }
    const top = rig.restPos[rig.b.head]!.y + 0.17;
    const need = only ? 0.36 : clamp(a.y * s - top, 0, 0.62);
    const t = this.frame('jump', clip.key + tau, a.foot === 'L');
    const stand = 0.99;
    const high = Math.max(0, t[1]! - stand);
    const peak = 0.36;
    const e = ramp(0, 0.09, a.t) * (1 - ramp(a.dur - 0.2, a.dur, a.t));
    const hop = clamp(need / 0.12, 0.25, 1);
    const lift = (high / peak) * need;
    const drop = Math.max(0, stand - t[1]!) * leg * hop;
    const base = pose.pelvis.y;
    this.lay(t, this.x, this.z, a.yaw, e * 0.75 * hop, e * lerp(0.55, 1, hop), 0);
    pose.pelvis.y = lerp(base, rig.ankleHeight + stand * leg - this.hipMid.y + lift - drop, e);
    const flex = only ? 0 : lerp(-0.3, 0.42, ramp(-0.11, 0.05, tau)) * (1 - ramp(0.1, 0.35, tau)) * e;
    pose.spine.x += flex;
    pose.head.set(flex * 0.8, 0, 0);
    if (!only) pose.lookW *= 1 - 0.5 * ramp(-0.05, 0.05, tau);
    if (lift < 0.012) return;
    const dx = Math.sin(a.yaw);
    const dz = Math.cos(a.yaw);
    for (const k of SIDES) {
      const f = pose.foot[k];
      const i = FOOT[k];
      const tuck = k === 'L' ? 0.16 : 0.05;
      f.pos.set(lerp(f.pos.x, this.x + Math.cos(a.yaw) * t[i]! * leg - dx * tuck, 0.8 * e), rig.ankleHeight + lift * 0.92 + tuck * clamp(lift * 3, 0, 1), lerp(f.pos.z, this.z - Math.sin(a.yaw) * t[i]! * leg - dz * tuck, 0.8 * e));
      f.q.slerp(_q.setFromEuler(_e.set(0.75, a.yaw, 0, 'YXZ')), clamp(lift * 6, 0, 1) * e);
      f.pin = 0;
    }
  }

  /** Brought down, and getting up again. */
  private fall(p: Footballer): void {
    const { pose } = this;
    const a = p.act!;
    const H = p.yaw;
    const end = 1 - ramp(a.dur - 0.22, a.dur, a.t);
    if (a.style === 'roll') {
      const clip = this.clips.actions.diveRoll;
      const t = this.frame('diveRoll', 0.12 + (a.t / a.dur) * (clip.frames / clip.fps - 0.3), a.foot === 'L');
      const e = ramp(0, 0.14, a.t) * end;
      this.lay(t, this.x, this.z, H, e, e, e);
      pose.lookW *= 1 - e;
      return;
    }
    if (a.style === 'back') {
      const down = 0.62;
      const e = ramp(0, 0.12, a.t) * end;
      const t = a.t < down ? this.frame('fallBack', 0.24 + (a.t / down) * 0.95, false) : this.frame('riseBack', lerp(1.05, 3.3, (a.t - down) / (a.dur - down)), false);
      const mix = a.t < down ? 1 : ramp(0, 0.2, a.t - down);
      this.lay(t, this.x, this.z, H, e * (a.t < down ? 1 : Math.max(mix, 0.55)), e, e);
      pose.lookW *= 1 - e * 0.8;
      return;
    }
    // Tripped: forward on to the hands, then up off one knee.
    const land = 0.42;
    const t = this.frame('riseFront', a.t < land ? 0.02 : lerp(0.02, 2.2, clamp((a.t - land - 0.12) / (a.dur - land - 0.2), 0, 1)), a.foot === 'L');
    const e = ramp(0.02, land, a.t) * end;
    this.lay(t, this.x, this.z, H, e, ramp(0, 0.2, a.t) * end, ramp(0.06, land, a.t) * end);
    if (a.t < land) for (const k of SIDES) pose.arm[k].pos.lerp(_w.set(0.35, 0.05, 0.85), bump(0, land * 1.2, a.t));
    pose.lookW *= 1 - e * 0.8;
  }

  private act(p: Footballer, w: MotionWorld): void {
    const { pose, rig } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const tau = a.t - a.at;
    const dx = Math.sin(a.yaw);
    const dz = Math.cos(a.yaw);
    const lx = Math.cos(a.yaw);
    const lz = -Math.sin(a.yaw);
    switch (a.kind) {
      case 'kick':
        return a.way === 'heel' ? this.heel(p, w) : a.way === 'scissor' ? this.scissor(p, w) : this.kick(p, w);
      case 'header':
        return this.header(p);
      case 'fall':
        return this.fall(p);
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
        const o = pose.foot[other(k)];
        // A toe stretched out for it, or the whole boot and the weight behind it.
        const poke = a.style === 'poke' ? 1 : 0;
        const reach = Math.min(0.88 + 0.14 * poke, Math.hypot(c.x - this.x, c.z - this.z));
        placeFoot(rig, f, k, lerp(f.pos.x, this.x + dx * reach, q), 0.05 * q, lerp(f.pos.z, this.z + dz * reach, q), a.yaw + lat(k) * lerp(0.8, 0.12, poke) * q, lerp(-0.18, 0.22, poke) * q);
        f.pin = 0;
        o.kneeOut = 0.25 * q;
        // Down on the standing leg, weight behind the block, arms out for balance.
        pose.pelvis.y -= lerp(0.24, 0.2, poke) * q;
        pose.pelvis.x += dx * lerp(0.2, 0.3, poke) * q;
        pose.pelvis.z += dz * lerp(0.2, 0.3, poke) * q;
        pose.pelvisQ.premultiply(_q.setFromAxisAngle(_w.set(0, 1, 0), lat(k) * 0.28 * q));
        pose.spine.x += 0.32 * q;
        pose.spine.z += lat(k) * 0.12 * q;
        pose.arm[k].pos.lerp(_w.set(0.72, -0.42, -0.3), q);
        pose.arm[other(k)].pos.lerp(_w.set(0.8, -0.2, 0.35), q);
        break;
      }
      case 'slide': {
        const q = ramp(0, 0.17, a.t) * (1 - ramp(a.dur - 0.42, a.dur, a.t));
        const m = lat(a.foot);
        // Lead leg out along the grass, the other folded under, one hand down behind.
        pose.pelvis.y = lerp(pose.pelvis.y, 0.16, q);
        pose.pelvisQ.slerp(_q.setFromEuler(_e.set(-0.86, a.yaw + m * 0.42, -m * 0.42, 'YXZ')), q);
        pose.spine.set(lerp(pose.spine.x, 0.42, q), m * -0.2 * q, 0);
        const reach = (k: Side, along: number, side: number, y: number, pitch: number, roll: number) => {
          const f = pose.foot[k];
          f.pos.lerp(_w.set(this.x + dx * along + lx * side, y, this.z + dz * along + lz * side), q);
          f.q.slerp(_q.setFromEuler(_e.set(pitch, a.yaw + lat(k) * 0.35, roll, 'YXZ')), q);
          f.pin = 1 - q;
        };
        reach(a.foot, 0.88, m * 0.02, 0.15, -0.45, 0);
        reach(other(a.foot), 0.2, -m * 0.16, 0.1, 0.9, m * 0.9);
        pose.foot[other(a.foot)].kneeOut = 0.9 * q;
        pose.arm[other(a.foot)].pos.lerp(_w.set(0.62, -0.62, -0.55), q);
        pose.arm[a.foot].pos.lerp(_w.set(0.85, 0.05, 0.18), q);
        pose.arm.L.curl = pose.arm.R.curl = lerp(pose.arm.L.curl, 0.15, q);
        break;
      }
      case 'stumble': {
        // Knocked off balance: a lurch the way of the push, arms out to save it.
        const q = bump(0, a.dur, a.t);
        const side = a.power * 2 - 1;
        pose.spine.x += 0.38 * q;
        pose.spine.z += 0.2 * side * q;
        pose.pelvis.y -= 0.09 * q;
        pose.pelvis.x += lx * side * 0.1 * q;
        pose.pelvis.z += lz * side * 0.1 * q;
        pose.pelvisQ.multiply(_q.setFromEuler(_e.set(0.16 * q, 0, -0.2 * side * q)));
        pose.arm.L.pos.lerp(_w.set(0.85, side > 0 ? -0.35 : 0.1, 0.2), q);
        pose.arm.R.pos.lerp(_w.set(0.85, side > 0 ? 0.1 : -0.35, 0.2), q);
        for (const k of SIDES) pose.arm[k].curl = lerp(pose.arm[k].curl, 0.15, q);
        break;
      }
      case 'rise': {
        const t = this.frame('riseFront', lerp(0.75, 2.2, a.t / a.dur), this.seed % 2 === 0);
        const e = 1 - ramp(a.dur - 0.2, a.dur, a.t);
        this.lay(t, this.x, this.z, p.yaw, e, e, e);
        break;
      }
      case 'control': {
        const q = bump(0, a.dur, a.t);
        if (a.style === 'chest') {
          pose.spine.x -= 0.42 * q;
          pose.pelvis.y -= 0.05 * q;
          for (const k of SIDES) (pose.arm[k].pos.lerp(_w.set(0.88, -0.28, -0.12), q), (pose.arm[k].curl = 0.2));
        } else {
          const k = p.touch.foot;
          const f = pose.foot[k];
          const thigh = a.style === 'thigh';
          const c = _v.copy(w.ball).multiplyScalar(s);
          const near = Math.hypot(c.x - this.x, c.z - this.z) < 0.9;
          if (thigh) f.pos.lerp(_w.set(this.x + dx * 0.22 + lx * lat(k) * 0.1, 0.5, this.z + dz * 0.22 + lz * lat(k) * 0.1), q);
          else if (near) f.pos.lerp(_w.set(c.x - dx * 0.16, rig.ankleHeight + (a.style === 'sole' ? 0.2 : 0.07), c.z - dz * 0.16), q);
          if (a.style === 'inside') f.q.slerp(_q.setFromEuler(_e.set(-0.1, a.yaw + lat(k) * 1.0, 0, 'YXZ')), q);
          else if (a.style === 'outside') f.q.slerp(_q.setFromEuler(_e.set(0.35, a.yaw - lat(k) * 0.55, 0, 'YXZ')), q);
          else if (a.style === 'sole') f.q.slerp(_q.setFromEuler(_e.set(-0.4, a.yaw, 0, 'YXZ')), q);
          f.pin = 0;
          pose.arm[other(k)].pos.lerp(_w.set(0.6, -0.55, 0.15), q * 0.7);
          pose.arm[k].pos.lerp(_w.set(0.6, -0.6, -0.15), q * 0.7);
          pose.spine.x += 0.12 * q;
        }
        break;
      }
      case 'skill':
        return this.trick(p, w);
      case 'celebrate':
        this.joy(a.style, a.t, a.yaw);
        break;
      case 'dejected': {
        const q = ramp(0, 0.5, a.t) * (1 - ramp(a.dur - 0.5, a.dur, a.t));
        pose.spine.x += 0.12 * q;
        pose.head.x = 0.35 * q;
        pose.lookW *= 1 - q;
        if (a.style === 'head')
          for (const k of SIDES) {
            const o = pose.arm[k];
            o.pos.lerp(_w.set(0.12, 0.42, 0.18), q);
            o.elbow.set(1, 0.5, 0.2);
            o.onHead = q;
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
  }

  /** Tricks with the ball. */
  private trick(p: Footballer, w: MotionWorld): void {
    const { pose, rig } = this;
    const a = p.act!;
    const s = 1 / this.scale;
    const dx = Math.sin(a.yaw);
    const dz = Math.cos(a.yaw);
    const lx = Math.cos(a.yaw);
    const lz = -Math.sin(a.yaw);
    const q = clamp(a.t / a.dur, 0, 1);
    const b = bump(0, 1, q);
    const m = lat(a.foot);
    const f = pose.foot[a.foot];
    const c = _v.copy(w.ball).multiplyScalar(s);
    const near = Math.hypot(c.x - this.x, c.z - this.z) < 0.95;
    if (a.style === 'roulette') {
      pose.pelvisQ.premultiply(_q.setFromAxisAngle(Y.set(0, 1, 0), a.power * 2 * Math.PI * smooth(q)));
      pose.spine.y += a.power * 0.35 * b;
      for (const j of SIDES) pose.arm[j].pos.lerp(_w.set(0.72, -0.45, 0.1), b);
      if (near) f.pos.lerp(_w.set(c.x, rig.ankleHeight + 0.2, c.z), bump(0, 0.6, q));
      f.pin = 0;
    } else if (a.style === 'stepOver' || a.style === 'reverseStepOver') {
      const r = (a.style === 'stepOver' ? 1 : -1) * m;
      const o = lerp(2.4, -2.2, q) * r;
      f.pos.lerp(_w.set(c.x + Math.sin(a.yaw + o) * 0.27, 0.2, c.z + Math.cos(a.yaw + o) * 0.27), b);
      f.q.slerp(_q.setFromEuler(_e.set(0.35, a.yaw - r * 0.3, 0, 'YXZ')), b);
      f.pin = 0;
      // The weight goes with the foot, and the shoulders with the weight: that is what sells it.
      pose.pelvis.x += lx * 0.14 * a.power * b;
      pose.pelvis.z += lz * 0.14 * a.power * b;
      pose.spine.y += a.power * 0.3 * b;
      pose.spine.z -= 0.16 * a.power * b;
      pose.arm[other(a.foot)].pos.lerp(_w.set(0.7, -0.4, 0.3), b);
      pose.arm[a.foot].pos.lerp(_w.set(0.66, -0.5, -0.25), b);
    } else {
      const roll = a.style === 'ballRoll' || a.style === 'dragBack' || a.style === 'stopTurn';
      f.pos.lerp(_w.set(c.x - dx * 0.08, roll ? 0.3 : 0.13, c.z - dz * 0.08), near ? b : 0);
      if (roll) f.q.slerp(_q.setFromEuler(_e.set(-0.25, a.yaw, 0, 'YXZ')), near ? b : 0);
      f.pin = 0;
      const fake = a.style === 'bodyFeint' || a.style === 'fakeShot' || a.style === 'fakePass';
      const sway = fake ? -a.power : a.power;
      if (a.style === 'fakeShot') {
        // A real backswing that never comes through.
        const back = this.frame('kick', this.clips.actions.kick.key - 0.3 + q * 0.16, a.foot === 'L');
        this.lay(back, this.x, this.z, a.yaw, b * 0.7, b, 0);
        f.pos.lerp(_w.set(this.x - dx * 0.45 + lx * m * 0.12, 0.5, this.z - dz * 0.45 + lz * m * 0.12), b);
      }
      pose.pelvisQ.multiply(_q.setFromEuler(_e.set(0, 0, -0.2 * sway * b)));
      pose.pelvis.x += lx * 0.1 * sway * b;
      pose.pelvis.z += lz * 0.1 * sway * b;
      pose.spine.z += 0.24 * sway * b;
      pose.spine.y += 0.25 * sway * b;
      pose.arm.L.pos.lerp(_w.set(0.62, -0.5, sway * 0.25), b * 0.8);
      pose.arm.R.pos.lerp(_w.set(0.62, -0.5, -sway * 0.25), b * 0.8);
    }
    pose.pelvis.y -= 0.07 * b;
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
    // Running or standing, the recorded gaits and stances carry it; here only the hands and the chin.
    for (const k of SIDES) pose.arm[k].curl = style === 'fist' ? 1 : 0.15;
    if (style === 'fist') {
      const pump = Math.max(0, Math.sin(t * 8 + this.seed));
      pose.arm.R.pos.lerp(_w.set(0.22, lerp(-0.1, 0.55, pump), 0.5), q * 0.85);
      pose.arm.R.elbow.lerp(_w.set(0.6, -1, -0.1), q);
    }
    pose.lookW *= 0.5;
    pose.head.x -= 0.18 * q;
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
      if (d.style === 'reflex') {
        // No time to dive: the nearer arm is thrown out, the other stays home, the body leans after it.
        const dx = (hands.x - this.x) * Math.cos(p.yaw) - (hands.z - this.z) * Math.sin(p.yaw);
        const out: Side = dx > 0 ? 'L' : 'R';
        const f = pose.foot[out];
        placeFoot(rig, f, out, lerp(this.x, hands.x, 0.62 * k), 0.04 * Math.sin(Math.PI * k), lerp(this.z, hands.z, 0.62 * k), p.yaw + lat(out) * 0.5, 0);
        f.pin = 0;
        pose.pelvis.y -= 0.12 * k;
        pose.spine.z -= Math.sign(dx) * 0.38 * k;
        for (const side of SIDES) {
          const a = pose.arm[side];
          a.spread = 1;
          a.curl = 0.05;
          if (side === out) {
            a.world.copy(hands);
            a.worldW = Math.max(0.35, k);
            a.palm.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
            a.palmW = 0.9;
          } else a.pos.lerp(_v.set(0.62, -0.35, 0.3), k);
        }
        pose.lookW = 0.9;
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
