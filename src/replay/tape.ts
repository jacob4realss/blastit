import { Quaternion, Vector3 } from 'three';
import type { Rig } from '../characters/rig';
import type { GoalNet } from '../physics/net';

interface TapeFrame {
  t: number;
  roots: Float32Array;
  joints: Int16Array;
  /** Position and rotation of the ball. */
  ball: Float32Array;
  nets: [Float32Array | null, Float32Array | null];
  cut: boolean;
}

/**
 * The last seconds of the match as they were shown: every joint of everybody, the ball and both nets,
 * thirty times a second. Nothing is simulated again when it is played.
 */
export class Tape {
  static readonly RATE = 30;
  readonly frames: TapeFrame[] = [];
  private next = 0;
  private cutNext = false;

  constructor(
    private readonly bones: number,
    readonly seconds = 11,
  ) {}

  clear(): void {
    this.frames.length = 0;
    this.next = 0;
  }
  /** Players were moved: nothing before this belongs with what comes after. */
  cut(): void {
    this.cutNext = true;
  }

  record(t: number, rigs: readonly (Rig | null)[], ball: Vector3, turn: Quaternion, nets: [GoalNet, GoalNet]): void {
    if (t < this.next) return;
    this.next = t + 1 / Tape.RATE - 0.002;
    const max = this.seconds * Tape.RATE;
    // Old frames are written over instead of being thrown away.
    const old = this.frames.length >= max ? this.frames.shift()! : null;
    const n = rigs.length;
    const f: TapeFrame = old ?? { t: 0, roots: new Float32Array(n * 3), joints: new Int16Array(n * this.bones * 4), ball: new Float32Array(7), nets: [null, null], cut: false };
    f.t = t;
    f.cut = this.cutNext;
    this.cutNext = false;
    rigs.forEach((r, i) => {
      if (!r) return void f.roots.fill(NaN, i * 3, i * 3 + 3);
      r.root.toArray(f.roots, i * 3);
      let o = i * this.bones * 4;
      for (const q of r.local) {
        f.joints[o++] = q.x * 32767;
        f.joints[o++] = q.y * 32767;
        f.joints[o++] = q.z * 32767;
        f.joints[o++] = q.w * 32767;
      }
    });
    ball.toArray(f.ball, 0);
    turn.toArray(f.ball, 3);
    f.nets = nets.map((net) => (net.asleep ? null : net.pos.slice())) as TapeFrame['nets'];
    this.frames.push(f);
  }

  get start(): number {
    // Never across a cut.
    for (let i = this.frames.length - 1; i > 0; i--) if (this.frames[i]!.cut) return this.frames[i]!.t;
    return this.frames[0]?.t ?? 0;
  }
  get end(): number {
    return this.frames[this.frames.length - 1]?.t ?? 0;
  }

  /** Put the moment `t` into the given rigs. */
  show(t: number, rigs: readonly Rig[], ball: Vector3, turn: Quaternion, visible: (i: number, on: boolean) => void): [Float32Array | null, Float32Array | null] {
    const f = this.frames;
    let lo = 0;
    let hi = f.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (f[m]!.t <= t) lo = m;
      else hi = m;
    }
    const a = f[lo]!;
    const b = f[hi]!;
    const k = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-3, b.t - a.t)));
    rigs.forEach((r, i) => {
      const on = !Number.isNaN(a.roots[i * 3]!) && !Number.isNaN(b.roots[i * 3]!);
      visible(i, on);
      if (!on) return;
      r.root.fromArray(a.roots, i * 3).lerp(_v.fromArray(b.roots, i * 3), k);
      let o = i * this.bones * 4;
      for (const q of r.local) {
        q.set(a.joints[o]!, a.joints[o + 1]!, a.joints[o + 2]!, a.joints[o + 3]!).normalize();
        q.slerp(_q.set(b.joints[o]!, b.joints[o + 1]!, b.joints[o + 2]!, b.joints[o + 3]!).normalize(), k);
        o += 4;
      }
      r.updateAll();
    });
    ball.fromArray(a.ball, 0).lerp(_v.fromArray(b.ball, 0), k);
    turn.fromArray(a.ball, 3).slerp(_q.fromArray(b.ball, 3), k);
    return [a.nets[0] ?? b.nets[0], a.nets[1] ?? b.nets[1]];
  }
}
const _v = new Vector3();
const _q = new Quaternion();
