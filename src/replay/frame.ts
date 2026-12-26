import type { Vector3 } from 'three';
import { Quaternion, Vector3 as V3 } from 'three';
import type { Rig } from '../characters/rig';
import type { PhysicsWorld } from '../physics/world';

/** One moment of the match: two skeletons, the ball and, while it moves, the net. */
export interface Frame {
  t: number;
  data: Float32Array;
  net: Float32Array | null;
}

/** Anything with two bodies and a ball can be filmed: a live penalty or the idle backdrop. */
export interface Filmed {
  shooter: { rig: Rig };
  keeper: { rig: Rig };
  setup: { world: PhysicsWorld };
  time: number;
}

const stride = (bones: number) => 3 + bones * 4;
export const frameSize = (a: number, b: number) => stride(a) + stride(b) + 7;

export function capture(p: Filmed, out: Frame, withNet: boolean): Frame {
  let i = 0;
  const d = out.data;
  for (const rig of [p.shooter.rig, p.keeper.rig]) {
    d[i++] = rig.root.x;
    d[i++] = rig.root.y;
    d[i++] = rig.root.z;
    for (const q of rig.local) {
      d[i++] = q.x;
      d[i++] = q.y;
      d[i++] = q.z;
      d[i++] = q.w;
    }
  }
  const { ballPos: b, ballQuat: q, net } = p.setup.world;
  d.set([b.x, b.y, b.z, q.x, q.y, q.z, q.w], i);
  out.t = p.time;
  out.net = withNet && !net.asleep ? net.pos.slice() : null;
  return out;
}

export interface Actor {
  setPose(root: Vector3, local: readonly Quaternion[]): void;
  readonly bones: { length: number };
}

const root = new V3();
const pool: Quaternion[] = [];

/** Write the blend of two frames into the visible actors. Returns the ball position. */
export function applyFrames(a: Frame, b: Frame, k: number, taker: Actor, keeper: Actor, ball: { position: Vector3; quaternion: Quaternion }): void {
  let i = 0;
  const A = a.data;
  const B = b.data;
  const mix = (j: number) => A[j]! + (B[j]! - A[j]!) * k;
  const quat = (j: number, q: Quaternion) => {
    const s = A[j]! * B[j]! + A[j + 1]! * B[j + 1]! + A[j + 2]! * B[j + 2]! + A[j + 3]! * B[j + 3]! < 0 ? -1 : 1;
    const m = (o: number) => A[j + o]! + (B[j + o]! * s - A[j + o]!) * k;
    return q.set(m(0), m(1), m(2), m(3)).normalize();
  };
  for (const actor of [taker, keeper]) {
    const n = actor.bones.length;
    root.set(mix(i), mix(i + 1), mix(i + 2));
    i += 3;
    while (pool.length < n) pool.push(new Quaternion());
    for (let j = 0; j < n; j++, i += 4) quat(i, pool[j]!);
    actor.setPose(root, pool.length === n ? pool : pool.slice(0, n));
  }
  ball.position.set(mix(i), mix(i + 1), mix(i + 2));
  quat(i + 3, ball.quaternion);
}
