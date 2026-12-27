import { type Bone, BufferAttribute, type Matrix4, type SkinnedMesh, Vector3 } from 'three';
import { clamp } from '../utils/math';

/** How a hanging edge of a garment is found and how loosely it hangs. */
export interface PanelSpec {
  /** Bones that carry this part of the garment. */
  bones: RegExp;
  /** Direction from the held part to the free edge in rest pose, or a bone pair whose line gives it. */
  along: 'down' | [string, string];
  /** How far up from the free edge cloth can move, metres. */
  reach: number;
  around: number;
  rings: number;
  /** 0 tight, 1 loose. */
  loose: number;
}

interface Node {
  /** The mesh vertex this point of cloth rests on. */
  vertex: number;
  rest: Vector3;
  normal: Vector3;
  /** 0 held by the body, 1 free edge. */
  free: number;
  loose: number;
  at: Vector3;
  was: Vector3;
}

const STEP = 1 / 120;

/**
 * A light position-based cloth over a skinned garment. A coarse grid of points hangs from where the body
 * holds the fabric, with weight, inertia, wind, limited stretch and the body in the way; its displacement
 * is handed to the vertex shader, which spreads it smoothly over the fine mesh. Purely visual.
 */
export class Cloth {
  readonly uniform: { value: Vector3[] };
  private readonly nodes: Node[] = [];
  private readonly links: { a: number; b: number; rest: number }[] = [];
  private readonly mesh: SkinnedMesh;
  private readonly bones: Bone[];
  private owed = 0;
  private ready = false;

  constructor(mesh: SkinnedMesh, panels: PanelSpec[]) {
    this.mesh = mesh;
    this.bones = mesh.skeleton.bones;
    const g = mesh.geometry;
    const pos = g.attributes.position!;
    const nor = g.attributes.normal!;
    const ji = g.attributes.skinIndex!;
    const jw = g.attributes.skinWeight!;
    const n = pos.count;
    const grid = new Float32Array(n * 4);
    const dims = new Float32Array(n * 2);
    const best = new Float32Array(n);
    const inv = mesh.skeleton.boneInverses;
    const restOf = (name: string) => new Vector3().setFromMatrixPosition(inv[this.bones.findIndex((b) => b.name === name)]!.clone().invert());
    for (const spec of panels) {
      const own = this.bones.map((b) => spec.bones.test(b.name));
      const share = (v: number) => {
        let s = 0;
        for (let k = 0; k < 4; k++) if (own[ji.getComponent(v, k)]) s += jw.getComponent(v, k);
        return s;
      };
      const axis = spec.along === 'down' ? new Vector3(0, -1, 0) : restOf(spec.along[1]).sub(restOf(spec.along[0])).normalize();
      const members: number[] = [];
      const centre = new Vector3();
      let edge = -Infinity;
      for (let v = 0; v < n; v++) {
        if (share(v) < 0.5) continue;
        members.push(v);
        _p.fromBufferAttribute(pos, v);
        centre.add(_p);
        edge = Math.max(edge, _p.dot(axis));
      }
      centre.divideScalar(members.length);
      const u = new Vector3(Math.abs(axis.x) > 0.5 ? 0 : 1, 0, Math.abs(axis.x) > 0.5 ? 1 : 0).addScaledVector(axis, -(Math.abs(axis.x) > 0.5 ? axis.z : axis.x)).normalize();
      const w = new Vector3().crossVectors(axis, u);
      const locate = (v: number) => {
        _p.fromBufferAttribute(pos, v);
        const up = (edge - _p.dot(axis)) / spec.reach;
        _p.sub(centre);
        const a = Math.atan2(_p.dot(w), _p.dot(u)) / (Math.PI * 2);
        return [(a + 1) % 1, up] as const;
      };
      const base = this.nodes.length;
      const near = new Array<number>(spec.around * spec.rings).fill(-1);
      const cost = new Array<number>(near.length).fill(Infinity);
      for (const v of members) {
        const [a, up] = locate(v);
        if (up > 1.1) continue;
        const i = Math.round(a * spec.around) % spec.around;
        const r = clamp(Math.round(up * (spec.rings - 1)), 0, spec.rings - 1);
        let da = Math.abs(a * spec.around - i);
        da = Math.min(da, spec.around - da);
        const c = da + Math.abs(up * (spec.rings - 1) - r);
        const k = r * spec.around + i;
        if (c < cost[k]!) {
          cost[k] = c;
          near[k] = v;
        }
      }
      for (let r = 0; r < spec.rings; r++)
        for (let i = 0; i < spec.around; i++) {
          const vertex = near[r * spec.around + i]!;
          const v = vertex < 0 ? members[0]! : vertex;
          this.nodes.push({ vertex: v, rest: new Vector3().fromBufferAttribute(pos, v), normal: new Vector3().fromBufferAttribute(nor, v), free: vertex < 0 ? 0 : 1 - r / (spec.rings - 1), loose: spec.loose, at: new Vector3(), was: new Vector3() });
          const link = (o: number) => {
            const a = base + r * spec.around + i;
            if (near[r * spec.around + i]! >= 0 && near[o - base]! >= 0) this.links.push({ a, b: o, rest: new Vector3().fromBufferAttribute(pos, near[r * spec.around + i]!).distanceTo(_q.fromBufferAttribute(pos, near[o - base]!)) });
          };
          if (r > 0) link(base + (r - 1) * spec.around + i);
          if (i > 0) link(base + r * spec.around + i - 1);
        }
      for (let i = 0; i < spec.rings; i++) {
        const a = base + i * spec.around;
        const b = a + spec.around - 1;
        this.links.push({ a, b, rest: this.nodes[a]!.rest.distanceTo(this.nodes[b]!.rest) });
      }
      for (let v = 0; v < n; v++) {
        const s = share(v);
        if (s <= best[v]!) continue;
        const [a, up] = locate(v);
        if (up > 1) continue;
        best[v] = s;
        grid.set([base, a * spec.around, clamp(up, 0, 1) * (spec.rings - 1), clamp((s - 0.15) / 0.6, 0, 1) * (1 - clamp(up, 0, 1))], v * 4);
        dims.set([spec.around, spec.rings], v * 2);
      }
    }
    g.setAttribute('aCloth', new BufferAttribute(grid, 4));
    g.setAttribute('aClothN', new BufferAttribute(dims, 2));
    this.uniform = { value: this.nodes.map(() => new Vector3()) };
  }

  get size(): number {
    return this.nodes.length;
  }

  reset(): void {
    this.ready = false;
  }

  /** After the bones have been posed. `dt` is the time that passed for the wearer: slow motion is slow cloth. */
  update(dt: number, wind: Vector3): void {
    const { nodes } = this;
    this.targets();
    let jump = 0;
    nodes.forEach((n, i) => (jump = Math.max(jump, n.free < 1 && n.free > 0 ? 0 : _tar[i]!.distanceTo(n.at))));
    if (!this.ready || jump > 0.9) {
      nodes.forEach((n, i) => (n.at.copy(_tar[i]!), n.was.copy(_tar[i]!)));
      this.ready = true;
    }
    this.owed = Math.min(this.owed + dt, STEP * 5);
    const steps = Math.floor(this.owed / STEP);
    this.owed -= steps * STEP;
    for (let s = 0; s < steps; s++) {
      nodes.forEach((n, i) => {
        const t = _tar[i]!;
        const N = _nor[i]!;
        // Travelling air pushes on fabric facing it, harder the faster the body moves through it.
        _v.subVectors(n.at, n.was);
        _a.copy(wind).multiplyScalar(STEP).sub(_v);
        const push = _a.dot(N) * 0.05;
        n.was.copy(n.at);
        n.at.addScaledVector(_v, 0.985).addScaledVector(N, push);
        n.at.y -= 9.81 * STEP * STEP;
        const hold = 0.06 + 0.94 * (1 - n.free) ** 1.5 + (1 - n.loose) * 0.12;
        n.at.lerp(t, Math.min(1, hold));
      });
      for (let it = 0; it < 2; it++) {
        for (const l of this.links) {
          const a = nodes[l.a]!;
          const b = nodes[l.b]!;
          _v.subVectors(b.at, a.at);
          const d = _v.length();
          // Fabric stretches a little, and buckles rather than pushing back.
          const want = clamp(d, l.rest * 0.72, l.rest * 1.06);
          if (d < 1e-6 || want === d) continue;
          _v.multiplyScalar((d - want) / d / 2);
          a.at.addScaledVector(_v, a.free > 0 ? 1 : 0);
          b.at.addScaledVector(_v, b.free > 0 ? -1 : 0);
        }
        nodes.forEach((n, i) => {
          _v.subVectors(n.at, _tar[i]!);
          const inside = _v.dot(_nor[i]!);
          // Skin is right behind the cloth.
          if (inside < -0.003) _v.addScaledVector(_nor[i]!, -0.003 - inside);
          _v.clampLength(0, 0.075 * n.free * n.loose + 0.002);
          n.at.copy(_tar[i]!).add(_v);
        });
      }
    }
    nodes.forEach((n, i) => {
      const u = this.uniform.value[i]!;
      if (steps > 0 || u.lengthSq() === 0) u.subVectors(n.at, _tar[i]!);
    });
  }

  /** Where the body alone would carry each point. */
  private targets(): void {
    const { mesh, nodes, bones } = this;
    const ji = mesh.geometry.attributes.skinIndex!;
    const jw = mesh.geometry.attributes.skinWeight!;
    const inv = mesh.skeleton.boneInverses;
    while (_tar.length < nodes.length) {
      _tar.push(new Vector3());
      _nor.push(new Vector3());
    }
    nodes.forEach((n, i) => {
      const t = _tar[i]!.set(0, 0, 0);
      const N = _nor[i]!.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const w = jw.getComponent(n.vertex, k);
        if (w === 0) continue;
        const j = ji.getComponent(n.vertex, k);
        t.addScaledVector(_p.copy(n.rest).applyMatrix4(inv[j]!).applyMatrix4(bones[j]!.matrixWorld), w);
        N.addScaledVector(_p.copy(n.normal).transformDirection(inv[j]!).transformDirection(bones[j]!.matrixWorld as Matrix4), w);
      }
      N.normalize();
    });
  }
}

/** Vertex shader part: smooth interpolation of the grid and the tilt it gives to the surface. */
export const clothGlsl = (n: number) => /* glsl */ `
attribute vec4 aCloth; attribute vec2 aClothN; uniform vec3 uCloth[${n}]; varying float vFold;
vec3 clothAt(float a, float r){
  a=mod(a+aClothN.x,aClothN.x); r=clamp(r,0.,aClothN.y-1.001);
  float a0=floor(a), r0=floor(r); vec2 f=vec2(a-a0,r-r0); f=f*f*(3.-2.*f); float a1=mod(a0+1.,aClothN.x);
  int b=int(aCloth.x+0.5); int R=int(aClothN.x+0.5);
  return mix(mix(uCloth[b+int(r0)*R+int(a0)],uCloth[b+int(r0)*R+int(a1)],f.x),mix(uCloth[b+int(r0+1.)*R+int(a0)],uCloth[b+int(r0+1.)*R+int(a1)],f.x),f.y);
}`;

const _tar: Vector3[] = [];
const _nor: Vector3[] = [];
const _p = new Vector3();
const _q = new Vector3();
const _v = new Vector3();
const _a = new Vector3();
