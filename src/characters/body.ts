import { BufferAttribute, BufferGeometry } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assetUrl } from '../core/assets';
import { lifted } from './blend';
import type { RigData } from './rig';

export type FamilyName = 'outfield' | 'keeper';
export type Box = readonly [u: number, v: number, width: number, height: number];
export const SHEET_PARTS = ['jersey', 'shorts', 'face', 'skin', 'socks', 'hair', 'boots', 'eyes', 'brows', 'gloves', 'trim', 'studs'] as const;
export type SheetPart = (typeof SHEET_PARTS)[number];

type Run = [at: number, bytes: number, count: number, stride: number];
interface LevelHead {
  vertices: number;
  triangles: number;
  /** 1 when the data sits in the file fetched only for close cameras. */
  file: 0 | 1;
  parts: { name: string; start: number; count: number }[];
  shapes: (Run | null)[];
  faces: (Run | null)[];
  uv: Run;
  normal: Run;
  joints: Run;
  weights: Run;
  aux: Run;
  weld: Run;
  index: Run;
}
interface Head {
  sheet: Record<SheetPart, Box>;
  /** The part of a skin picture that holds the head. */
  face: Box;
  jerseyBox: [number, number, number];
  hairs: string[];
  ref: string;
  shapes: { name: string; height: number; joints: number[][]; toeTip: Record<'L' | 'R', number[]>; fingerTip: Record<'L' | 'R', number[]> }[];
  bones: { name: string; parent: number }[];
  faces: number;
  scale: number;
  levels: LevelHead[];
}

/** Who somebody is, as weights over the shapes and faces a family holds. */
export interface Person {
  family: FamilyName;
  shapes: Partial<Record<string, number>>;
  faces: readonly (readonly [face: number, weight: number])[];
  /** Null for a cropped head. */
  hair: string | null;
  height: number;
}

interface Level {
  shapes: (Int16Array | null)[];
  faces: (Int16Array | null)[];
  normal: Int8Array;
  weld: Uint16Array;
  index: Uint16Array;
  shared: Record<'uv' | 'skinIndex' | 'skinWeight' | 'aAux', BufferAttribute>;
  /** Normals this level's own triangles give the reference body: the fine ones are kept as a correction on top. */
  flat: Float32Array;
}

async function container(file: string): Promise<{ head: Head; data: Uint8Array }> {
  const buf = await (await fetch(assetUrl(file))).arrayBuffer();
  // A GLB: 12 bytes of header, the JSON chunk, then the binary one.
  const n = new DataView(buf).getUint32(12, true);
  return { head: (JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))) as { extras: Head }).extras, data: new Uint8Array(buf, 28 + n) };
}

/** Everything outfield players, or goalkeepers, have in common: one topology, one skinning, four levels of detail. */
export class Family {
  private readonly levels: (Level | null)[] = [null, null, null, null];
  private readonly indices = new Map<string, BufferAttribute>();
  private close: Promise<void> | null = null;

  private constructor(
    readonly name: FamilyName,
    readonly head: Head,
    data: Uint8Array,
  ) {
    head.levels.forEach((l, i) => !l.file && (this.levels[i] = unpack(l, data, this.ref, head.scale)));
  }
  static async load(name: FamilyName): Promise<Family> {
    const [{ head, data }] = await Promise.all([container(`${name}.glb`), MeshoptDecoder.ready]);
    return new Family(name, head, data);
  }
  get ref(): number {
    return this.head.shapes.findIndex((s) => s.name === this.head.ref);
  }
  ready(level: number): boolean {
    return this.levels[level] !== null;
  }
  /** Fetch the closest level. Nothing waits for it: until it is here the next level is shown. */
  approach(): void {
    this.close ??= container(`${this.name}_near.glb`).then(({ data }) => this.head.levels.forEach((l, i) => l.file && (this.levels[i] = unpack(l, data, this.ref, this.head.scale))));
    this.close.catch(() => (this.close = null));
  }

  /** The skeleton of a mixture of shapes. */
  skeleton(p: Person): RigData {
    const { shapes, bones } = this.head;
    const w = this.weights(p);
    const mix = (get: (s: Head['shapes'][number]) => number[]) => [0, 1, 2].map((k) => shapes.reduce((v, s, i) => v + w[i]! * get(s)[k]!, 0));
    const ends = (key: 'toeTip' | 'fingerTip') => ({ L: mix((s) => s[key].L), R: mix((s) => s[key].R) });
    return { name: p.family, height: shapes.reduce((h, s, i) => h + w[i]! * s.height, 0), bones: bones.map((b, i) => ({ ...b, pos: mix((s) => s.joints[i]!) })), toeTip: ends('toeTip'), fingerTip: ends('fingerTip') };
  }
  private weights(p: Person): number[] {
    const w = this.head.shapes.map((s) => p.shapes[s.name] ?? 0);
    const sum = w.reduce((a, b) => a + b, 0);
    return sum > 0 ? w.map((v) => v / sum) : w.map((_, i) => +(i === this.ref));
  }

  /** One person's skin at one level of detail. Everything but position and normal is shared between players. */
  build(p: Person, level: number): BufferGeometry | null {
    const l = this.levels[level];
    if (!l) return null;
    const { scale } = this.head;
    const w = this.weights(p);
    const base = l.shapes[this.ref]!;
    const n = l.weld.length / 2;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = base[i * 4 + k]!;
    const add = (d: Int16Array | null | undefined, amount: number) => {
      if (!d || !amount) return;
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k]! += d[i * 4 + k]! * amount;
    };
    l.shapes.forEach((d, i) => i !== this.ref && add(d, w[i]!));
    for (const [f, amount] of p.faces) add(l.faces[f], amount);
    for (let i = 0; i < pos.length; i++) pos[i]! /= scale;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(lifted(l.normal, l.flat, pos, l.index, l.weld), 4, true));
    for (const [k, a] of Object.entries(l.shared)) g.setAttribute(k, a);
    g.setIndex(this.index(level, p.hair));
    return g;
  }

  /** Triangles with this hair and none of the others. */
  private index(level: number, hair: string | null): BufferAttribute {
    const key = `${level}${hair}`;
    let a = this.indices.get(key);
    if (!a) {
      const { index } = this.levels[level]!;
      const parts = this.head.levels[level]!.parts.filter((p) => !p.name.startsWith('hair:') || p.name === `hair:${hair}`);
      const out = new Uint16Array(parts.reduce((n, p) => n + p.count, 0));
      let at = 0;
      for (const p of parts) out.set(index.subarray(p.start, p.start + p.count), at), (at += p.count);
      this.indices.set(key, (a = new BufferAttribute(out, 1)));
    }
    return a;
  }
}

function unpack(l: LevelHead, data: Uint8Array, ref: number, scale: number): Level {
  const run = ([at, bytes, count, stride]: Run) => {
    const out = new Uint8Array(count * stride);
    MeshoptDecoder.decodeVertexBuffer(out, count, stride, data.subarray(at, at + bytes));
    return out;
  };
  const shorts = (r: Run | null) => r && new Int16Array(run(r).buffer);
  const index = new Uint8Array(l.index[2] * 2);
  MeshoptDecoder.decodeIndexBuffer(index, l.index[2], 2, data.subarray(l.index[0], l.index[0] + l.index[1]));
  const shapes = l.shapes.map(shorts);
  const weld = new Uint16Array(run(l.weld).buffer);
  const ids = new Uint16Array(index.buffer);
  const base = shapes[ref]!;
  const pos = new Float32Array((base.length / 4) * 3);
  for (let i = 0; i < pos.length / 3; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = base[i * 4 + k]! / scale;
  return {
    shapes,
    faces: l.faces.map(shorts),
    normal: new Int8Array(run(l.normal).buffer),
    weld,
    index: ids,
    shared: {
      uv: new BufferAttribute(new Uint16Array(run(l.uv).buffer), 2, true),
      skinIndex: new BufferAttribute(run(l.joints), 4),
      skinWeight: new BufferAttribute(run(l.weights), 4, true),
      aAux: new BufferAttribute(run(l.aux), 4, true),
    },
    flat: lifted.normals(pos, ids, weld),
  };
}

const families = new Map<FamilyName, Promise<Family>>();
export function family(name: FamilyName): Promise<Family> {
  let f = families.get(name);
  if (!f) families.set(name, (f = Family.load(name)));
  return f;
}
