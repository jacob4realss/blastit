import { Quaternion, Vector3 } from 'three';

export interface RigData {
  name: string;
  height: number;
  bones: { name: string; parent: number; pos: number[] }[];
  toeTip: { L: number[]; R: number[] };
  fingerTip: { L: number[]; R: number[] };
}

export type Side = 'L' | 'R';
export const SIDES: readonly Side[] = ['L', 'R'];
export const other = (s: Side): Side => (s === 'L' ? 'R' : 'L');
/** Character-local lateral sign: the model faces +z, so its left is +x. */
export const lat = (s: Side): number => (s === 'L' ? 1 : -1);

export interface SideBones {
  clavicle: number;
  upperarm: number;
  forearm: number;
  twist: number;
  hand: number;
  thigh: number;
  shin: number;
  foot: number;
  toe: number;
  eye: number;
  fingers: number[][];
}

/**
 * Animation skeleton. Rest rotations are identity for every bone, so `world[i]` is the rotation away
 * from the rest pose and rest offsets can be used directly as directions. Has no rendering dependency.
 */
export class Rig {
  readonly parent: number[];
  /** Offset from parent joint in rest pose. */
  readonly offset: Vector3[];
  readonly restPos: Vector3[];
  readonly local: Quaternion[];
  readonly world: Quaternion[];
  readonly pos: Vector3[];
  readonly root = new Vector3();
  readonly index = new Map<string, number>();
  readonly b: { hips: number; spine: number; spine1: number; chest: number; neck: number; head: number; L: SideBones; R: SideBones };
  readonly len: { thigh: number; shin: number; upperarm: number; forearm: number; hand: number; foot: number };
  /** Ankle joint height above the sole in rest pose. */
  readonly ankleHeight: number;
  readonly toeHeight: number;
  readonly hipHeight: number;
  /** Palm-facing direction in rest pose, per side; fingers curl toward it. */
  readonly palm: { L: Vector3; R: Vector3 };
  readonly handDir: { L: Vector3; R: Vector3 };
  /** Direction the forearm folds toward in rest pose. */
  readonly elbowFold: { L: Vector3; R: Vector3 };

  constructor(readonly data: RigData) {
    this.parent = data.bones.map((b) => b.parent);
    this.restPos = data.bones.map((b) => new Vector3(...(b.pos as [number, number, number])));
    this.offset = data.bones.map((b, i) => (b.parent < 0 ? this.restPos[i]!.clone() : this.restPos[i]!.clone().sub(this.restPos[b.parent]!)));
    this.local = data.bones.map(() => new Quaternion());
    this.world = data.bones.map(() => new Quaternion());
    this.pos = this.restPos.map((p) => p.clone());
    data.bones.forEach((b, i) => this.index.set(b.name, i));
    const g = (n: string) => {
      const i = this.index.get(n);
      if (i === undefined) throw new Error(`Rig is missing bone ${n}`);
      return i;
    };
    const side = (s: Side): SideBones => ({
      clavicle: g(`clavicle.${s}`),
      upperarm: g(`upperarm.${s}`),
      forearm: g(`forearm.${s}`),
      twist: g(`twist.${s}`),
      hand: g(`hand.${s}`),
      thigh: g(`thigh.${s}`),
      shin: g(`shin.${s}`),
      foot: g(`foot.${s}`),
      toe: g(`toe.${s}`),
      eye: g(`eye.${s}`),
      fingers: [1, 2, 3, 4, 5].map((f) => [1, 2, 3].map((k) => g(`finger${f}-${k}.${s}`))),
    });
    this.b = { hips: g('hips'), spine: g('spine'), spine1: g('spine1'), chest: g('chest'), neck: g('neck'), head: g('head'), L: side('L'), R: side('R') };
    const L = this.b.L;
    const n = (i: number) => this.offset[i]!.length();
    const tip = new Vector3(...(data.fingerTip.L as [number, number, number]));
    this.len = { thigh: n(L.shin), shin: n(L.foot), upperarm: n(L.forearm), forearm: n(L.hand), hand: tip.distanceTo(this.restPos[L.hand]!), foot: n(L.toe) };
    this.ankleHeight = this.restPos[L.foot]!.y;
    this.toeHeight = this.restPos[L.toe]!.y;
    this.hipHeight = this.restPos[this.b.hips]!.y;
    const palmOf = (s: Side) => {
      const q = this.b[s];
      const wrist = this.restPos[q.hand]!;
      const index = this.restPos[q.fingers[1]![0]!]!;
      const pinky = this.restPos[q.fingers[4]![0]!]!;
      const nrm = index.clone().sub(wrist).cross(pinky.clone().sub(wrist)).normalize();
      // Curled rest fingers bend toward the palm; use the fingertip to resolve the sign.
      const mid = this.restPos[q.fingers[2]![0]!]!;
      const ft = new Vector3(...(data.fingerTip[s] as [number, number, number]));
      const dir = mid.clone().sub(wrist).normalize();
      const drop = ft.sub(mid);
      drop.addScaledVector(dir, -drop.dot(dir));
      return nrm.multiplyScalar(Math.sign(nrm.dot(drop)) || 1);
    };
    const dirOf = (s: Side) => this.restPos[this.b[s].fingers[2]![0]!]!.clone().sub(this.restPos[this.b[s].hand]!).normalize();
    this.palm = { L: palmOf('L'), R: palmOf('R') };
    this.handDir = { L: dirOf('L'), R: dirOf('R') };
    const fold = (s: Side) => {
      const q = this.b[s];
      const a = this.restPos[q.upperarm]!;
      const m = this.restPos[q.forearm]!;
      const axis = m.clone().sub(a).normalize();
      const f = this.restPos[q.hand]!.clone().sub(m);
      return f.addScaledVector(axis, -f.dot(axis)).normalize();
    };
    this.elbowFold = { L: fold('L'), R: fold('R') };
  }

  /** Forward kinematics for one bone. Parents must already be up to date. */
  updateBone(i: number): void {
    const p = this.parent[i]!;
    if (p < 0) {
      this.pos[i]!.copy(this.root);
      this.world[i]!.copy(this.local[i]!);
      return;
    }
    this.pos[i]!.copy(this.offset[i]!).applyQuaternion(this.world[p]!).add(this.pos[p]!);
    this.world[i]!.copy(this.world[p]!).multiply(this.local[i]!);
  }

  /** Set a bone's world rotation; its local rotation follows. */
  setWorld(i: number, q: Quaternion): void {
    const p = this.parent[i]!;
    this.local[i]!.copy(q);
    if (p >= 0) this.local[i]!.premultiply(_q.copy(this.world[p]!).invert());
    this.updateBone(i);
  }

  updateAll(): void {
    for (let i = 0; i < this.parent.length; i++) this.updateBone(i);
  }
}
const _q = new Quaternion();
