/**
 * Recorded human movement. The file is made by tools/assets/motion/build_motion.py from the CMU and 100STYLE
 * motion-capture libraries. Everything is stored relative to a body: positions of the trunk and feet in leg
 * lengths, hands in arm lengths, angles in radians. One recording therefore fits every footballer.
 *
 * Trunk columns: hips x y z, hips pitch yaw roll, chest pitch yaw roll, head pitch yaw roll,
 * left hand x y z, left elbow x y z, right hand x y z, right elbow x y z. Hands: x is outward on both sides.
 */
export const TRUNK = 24;
/** Trunk, then for each foot: ankle x y z, foot pitch yaw roll, toe bend, 1 when it is on the ground. */
export const BODY = 40;
export const FOOT = { L: 24, R: 32 } as const;

/** The averaged stride of one way of moving. Phase 0 is the moment the left foot lands. */
export interface Gait {
  /** Leg lengths per second, seconds per stride, direction of travel and turning per stride, radians. */
  v: number;
  T: number;
  dir: number;
  turn: number;
  /** Phase at which each foot lands, and the share of the stride it stays down. */
  strike: { L: number; R: number };
  duty: { L: number; R: number };
  /** Ankle relative to the hips half way through its time on the ground: x left, z forward. */
  under: { L: [number, number]; R: [number, number] };
  trunk: Float32Array;
  mean: Float32Array;
  /** Foot pitch, yaw, roll and toe bend while on the ground. */
  stance: { L: Float32Array; R: Float32Array };
  /** Through the air: way along and aside of the line from lift to landing, height, pitch, yaw, roll, toe bend. */
  swing: { L: Float32Array; R: Float32Array };
}
export interface Take {
  fps: number;
  frames: number;
  /** Second of the moment that matters: boot on ball, top of the jump. */
  key: number;
  data: Float32Array;
  /** Path of the hips over the ground relative to that moment, and heading: x z yaw. */
  root: Float32Array | null;
}
export type GaitName = 'walk' | 'stride' | 'jog' | 'run' | 'sprint' | 'back' | 'backrun' | 'shuffle' | 'sidestep' | 'curve' | 'brake' | 'drive' | 'tired' | 'proud' | 'plane' | 'armsUp' | 'joy' | 'chest';
export type StanceName = 'relaxed' | 'ready' | 'toes' | 'hips' | 'weary' | 'bent' | 'wide' | 'joyful' | 'armsUp';
export type ActionName = 'kick' | 'kickDrive' | 'kickPlaced' | 'kickRun' | 'jump' | 'fallBack' | 'riseFront' | 'riseBack' | 'diveRoll' | 'spinLeft' | 'spinRight' | 'feintLeft' | 'feintRight';

const FLIP = [-1, 1, 1, 1, -1, -1, 1, -1, -1, 1, -1, -1];

/** The same pose for the other side: x negated, left and right exchanged. */
export function mirror(a: Float32Array, out: Float32Array): Float32Array {
  for (let i = 0; i < 12; i++) out[i] = a[i]! * FLIP[i]!;
  for (let i = 0; i < 6; i++) {
    const l = a[12 + i]!;
    out[12 + i] = a[18 + i]!;
    out[18 + i] = l;
  }
  if (a.length >= BODY)
    for (let i = 0; i < 8; i++) {
      const s = i === 0 || i === 4 || i === 5 ? -1 : 1;
      const l = a[24 + i]!;
      out[24 + i] = a[32 + i]! * s;
      out[32 + i] = l * s;
    }
  return out;
}

interface Json {
  phases: number;
  stance: number;
  swing: number;
  scale: number;
  gaits: Record<string, { v: number; T: number; dir: number; turn: number; strikeR: number; duty: [number, number]; land: [[number, number], [number, number]]; trunk: [number, number]; stance: [number, number][]; swing: [number, number][] }>;
  stances: Record<string, { fps: number; frames: number; data: [number, number] }>;
  actions: Record<string, { fps: number; frames: number; key: number; data: [number, number]; root: [number, number] }>;
}

export class Clips {
  readonly phases: number;
  readonly stanceN: number;
  readonly swingN: number;
  /** Every way of moving, and the same to the other side. */
  readonly gaits = {} as Record<GaitName, readonly [Gait, Gait]>;
  readonly stances = {} as Record<StanceName, Take>;
  readonly actions = {} as Record<ActionName, Take>;

  constructor(file: ArrayBuffer) {
    const view = new DataView(file);
    if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Motion file is damaged');
    const n = view.getUint32(12, true);
    const j = (JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, n))) as { asset: { extras: Json } }).asset.extras;
    const raw = new Int16Array(file.slice(28 + n));
    const read = ([at, len]: [number, number], scale = 1) => Float32Array.from(raw.subarray(at, at + len), (x) => (x / j.scale) * scale);
    this.phases = j.phases;
    this.stanceN = j.stance;
    this.swingN = j.swing;
    for (const [name, g] of Object.entries(j.gaits)) {
      const duty = { L: g.duty[0], R: g.duty[1] };
      const under = (k: 'L' | 'R', i: 0 | 1): [number, number] => {
        const half = (g.v * g.T * duty[k]) / 2;
        return [g.land[i][0] - Math.sin(g.dir) * half, g.land[i][1] - Math.cos(g.dir) * half];
      };
      const one: Gait = {
        v: g.v,
        T: g.T,
        dir: g.dir,
        turn: g.turn,
        strike: { L: 0, R: g.strikeR },
        duty,
        under: { L: under('L', 0), R: under('R', 1) },
        trunk: read(g.trunk),
        mean: new Float32Array(TRUNK),
        stance: { L: read(g.stance[0]!), R: read(g.stance[1]!) },
        swing: { L: read(g.swing[0]!), R: read(g.swing[1]!) },
      };
      this.average(one);
      this.gaits[name as GaitName] = [one, this.flip(one)];
    }
    for (const [name, a] of Object.entries(j.stances)) this.stances[name as StanceName] = { fps: a.fps, frames: a.frames, key: 0, data: read(a.data), root: null };
    for (const [name, a] of Object.entries(j.actions)) this.actions[name as ActionName] = { fps: a.fps, frames: a.frames, key: a.key, data: read(a.data), root: read(a.root, 4) };
  }

  private average(g: Gait): void {
    for (let i = 0; i < g.trunk.length; i++) g.mean[i % TRUNK]! += g.trunk[i]! / this.phases;
  }

  private flip(g: Gait): Gait {
    // The right foot takes over the left one's part, so its landing becomes phase 0.
    const shift = g.strike.R;
    const trunk = new Float32Array(g.trunk.length);
    const a = new Float32Array(TRUNK);
    const b = new Float32Array(TRUNK);
    for (let i = 0; i < this.phases; i++) {
      this.trunk(g, i / this.phases + shift, a);
      trunk.set(mirror(a, b), i * TRUNK);
    }
    const signs = (v: Float32Array, s: number[]) => v.map((x, i) => x * s[i % s.length]!);
    const out: Gait = {
      v: g.v,
      T: g.T,
      dir: -g.dir,
      turn: -g.turn,
      strike: { L: 0, R: 1 - shift },
      duty: { L: g.duty.R, R: g.duty.L },
      under: { L: [-g.under.R[0], g.under.R[1]], R: [-g.under.L[0], g.under.L[1]] },
      trunk,
      mean: new Float32Array(TRUNK),
      stance: { L: signs(g.stance.R, [1, -1, -1, 1]), R: signs(g.stance.L, [1, -1, -1, 1]) },
      swing: { L: signs(g.swing.R, [1, -1, 1, 1, -1, -1, 1]), R: signs(g.swing.L, [1, -1, 1, 1, -1, -1, 1]) },
    };
    this.average(out);
    return out;
  }

  /** Trunk and arms at a phase of the stride. */
  trunk(g: Gait, phase: number, out: Float32Array, weight = 1, add = false): void {
    const x = (phase - Math.floor(phase)) * this.phases;
    const i = Math.floor(x) % this.phases;
    const f = x - Math.floor(x);
    const a = i * TRUNK;
    const b = ((i + 1) % this.phases) * TRUNK;
    for (let c = 0; c < TRUNK; c++) {
      const v = (g.trunk[a + c]! * (1 - f) + g.trunk[b + c]! * f) * weight;
      out[c] = add ? out[c]! + v : v;
    }
  }

  /** A row of evenly spaced samples, `q` from 0 to 1, added to `out` with a weight. */
  static row(data: Float32Array, width: number, q: number, out: Float32Array, weight: number): void {
    const n = data.length / width - 1;
    const x = Math.min(Math.max(q, 0), 1) * n;
    const i = Math.min(Math.floor(x), n - 1);
    const f = x - i;
    for (let c = 0; c < width; c++) out[c]! += (data[i * width + c]! * (1 - f) + data[(i + 1) * width + c]! * f) * weight;
  }

  /** A whole body at a second of a take; loops when asked to. */
  static body(t: Take, seconds: number, out: Float32Array, loop = false): void {
    let x = seconds * t.fps;
    if (loop) x -= Math.floor(x / t.frames) * t.frames;
    else x = Math.min(Math.max(x, 0), t.frames - 1.001);
    const i = Math.floor(x);
    const f = x - i;
    const a = i * BODY;
    const b = (loop ? (i + 1) % t.frames : i + 1) * BODY;
    for (let c = 0; c < BODY; c++) out[c] = t.data[a + c]! * (1 - f) + t.data[b + c]! * f;
  }
  static root(t: Take, seconds: number, out: [number, number, number]): void {
    const x = Math.min(Math.max(seconds * t.fps, 0), t.frames - 1.001);
    const i = Math.floor(x);
    const f = x - i;
    const r = t.root!;
    for (let c = 0; c < 3; c++) out[c] = r[i * 3 + c]! * (1 - f) + r[(i + 1) * 3 + c]! * f;
  }
}
