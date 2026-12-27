import { BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { groundHeight } from '../physics/ground';
import { Rng } from '../utils/rng';

type Point = [number, number];

/** Voronoi cells of jittered seeds in the unit disc: the cracks along which a divot comes apart. */
export function voronoi(count: number, rng: Rng): { centre: Point; outline: Point[] }[] {
  const seeds: Point[] = [];
  while (seeds.length < count) {
    const p: Point = [rng.next() * 2 - 1, rng.next() * 2 - 1];
    if (Math.hypot(...p) < 0.92 && seeds.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.9 / Math.sqrt(count))) seeds.push(p);
  }
  return seeds.map((s) => {
    let poly: Point[] = Array.from({ length: 14 }, (_, i) => [Math.cos((i / 14) * Math.PI * 2), Math.sin((i / 14) * Math.PI * 2)]);
    for (const o of seeds) {
      if (o === s) continue;
      // Keep the side of the perpendicular bisector that is nearer to this seed.
      const nx = o[0] - s[0];
      const ny = o[1] - s[1];
      const d = (o[0] ** 2 + o[1] ** 2 - s[0] ** 2 - s[1] ** 2) / 2;
      const next: Point[] = [];
      poly.forEach((a, i) => {
        const b = poly[(i + 1) % poly.length]!;
        const da = a[0] * nx + a[1] * ny - d;
        const db = b[0] * nx + b[1] * ny - d;
        if (da <= 0) next.push(a);
        if (da <= 0 !== db <= 0) next.push([a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)]);
      });
      poly = next;
    }
    const centre: Point = [poly.reduce((t, p) => t + p[0], 0) / poly.length, poly.reduce((t, p) => t + p[1], 0) / poly.length];
    return { centre, outline: poly.map((p) => [p[0] - centre[0], p[1] - centre[1]]) };
  });
}

/** One cell as a clod: grass on top, broken soil below, tapering to a rough underside. */
function clod(outline: Point[], rng: Rng): BufferGeometry {
  const n = outline.length;
  const pos: number[] = [];
  const col: number[] = [];
  const top = outline.map(([x, y]) => [x, 0.3 + rng.next() * 0.12, y]);
  const mid = outline.map(([x, y]) => [x * (0.92 + rng.next() * 0.16), 0, y * (0.92 + rng.next() * 0.16)]);
  const low = [rng.range(-0.12, 0.12), -0.34 - rng.next() * 0.25, rng.range(-0.12, 0.12)];
  const crown = [0, 0.42, 0];
  const tri = (a: number[], b: number[], c: number[], k: 'grass' | 'soil') => {
    pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) {
      const s = 0.75 + rng.next() * 0.5;
      col.push(...(k === 'grass' ? [0.06 * s, 0.135 * s, 0.024 * s] : [0.1 * s, 0.066 * s, 0.037 * s]));
    }
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(crown, top[j]!, top[i]!, 'grass');
    tri(top[i]!, top[j]!, mid[i]!, 'soil');
    tri(top[j]!, mid[j]!, mid[i]!, 'soil');
    tri(mid[i]!, mid[j]!, low, 'soil');
    // Blades still rooted in it.
    if (rng.next() < 0.8) {
      const x = outline[i]![0] * rng.next() * 0.8;
      const z = outline[i]![1] * rng.next() * 0.8;
      tri([x - 0.05, 0.36, z], [x + 0.05, 0.36, z], [x + rng.range(-0.3, 0.3), 0.8 + rng.next() * 0.5, z + rng.range(-0.3, 0.3)], 'grass');
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

interface Shard {
  live: boolean;
  /** Which penalty threw it. */
  born: number;
  still: boolean;
  scale: number;
  p: Vector3;
  v: Vector3;
  w: Vector3;
  q: Quaternion;
}

const PATTERNS = 2;
const CELLS = 8;

/** Pieces of turf cut from precomputed fracture patterns. They fly, tumble, land and stay where they fall. */
export class Shards {
  readonly root = new Group();
  private readonly cells: { centre: Point; mesh: InstancedMesh; pool: Shard[]; next: number }[] = [];
  private readonly mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: 2 });
  private readonly rng = new Rng(55);
  private owed = 0;
  private now = 0;

  constructor(limit: number) {
    const each = Math.max(2, Math.floor(limit / (PATTERNS * CELLS)));
    for (let k = 0; k < PATTERNS; k++)
      for (const c of voronoi(CELLS, new Rng(900 + k))) {
        const mesh = new InstancedMesh(clod(c.outline, this.rng), this.mat, each);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        const pool = Array.from({ length: each }, (): Shard => ({ live: false, born: 0, still: true, scale: 1, p: new Vector3(), v: new Vector3(), w: new Vector3(), q: new Quaternion() }));
        pool.forEach((_, i) => mesh.setMatrixAt(i, ZERO));
        this.cells.push({ centre: c.centre, mesh, pool, next: 0 });
        this.root.add(mesh);
      }
  }

  get resting(): number {
    return this.cells.reduce((n, c) => n + c.pool.filter((s) => s.live && s.still).length, 0);
  }
  get flying(): number {
    return this.cells.reduce((n, c) => n + c.pool.filter((s) => s.live && !s.still).length, 0);
  }

  /** Break a patch of radius `r` out of the ground and throw it along (vx, vy, vz). */
  burst(x: number, z: number, r: number, vx: number, vy: number, vz: number, strength: number): void {
    const { rng } = this;
    const from = Math.floor(rng.next() * PATTERNS) * CELLS;
    for (let i = 0; i < CELLS; i++) {
      // A light touch only loosens some of it.
      if (rng.next() > 0.3 + strength * 0.75) continue;
      const c = this.cells[from + i]!;
      const s = c.pool[c.next++ % c.pool.length]!;
      const [cx, cy] = c.centre;
      const out = Math.hypot(cx, cy);
      const k = 0.55 + rng.next() * 0.7;
      s.live = true;
      s.born = this.now;
      s.still = false;
      s.scale = r * (0.55 + 0.5 * rng.next());
      s.p.set(x + cx * r, 0.012, z + cy * r);
      s.v.set(vx * k + cx * (0.7 + strength) * out + rng.range(-0.3, 0.3), vy * (0.6 + rng.next() * 0.7), vz * k + cy * (0.7 + strength) * out + rng.range(-0.3, 0.3));
      // Thrown from below at one edge: they turn over in the direction they travel.
      s.w.set(s.v.z * 5 + rng.range(-6, 6), rng.range(-7, 7), -s.v.x * 5 + rng.range(-6, 6));
      s.q.setFromAxisAngle(UP, rng.next() * 0.5);
    }
  }

  /** Everything from here on belongs to a new penalty. */
  mark(): void {
    this.now++;
  }
  /** Take back what the current penalty threw, so a replay can throw it again. */
  rewind(): void {
    for (const c of this.cells) {
      c.pool.forEach((s, i) => {
        if (!s.live || s.born !== this.now) return;
        s.live = false;
        s.still = true;
        c.mesh.setMatrixAt(i, ZERO);
      });
      c.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  clear(): void {
    for (const c of this.cells) {
      c.pool.forEach((s, i) => ((s.live = false), (s.still = true), c.mesh.setMatrixAt(i, ZERO)));
      c.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  update(dt: number): void {
    this.owed = Math.min(0.05, this.owed + dt);
    const steps = Math.floor(this.owed / STEP);
    this.owed -= steps * STEP;
    if (steps === 0) return;
    for (const c of this.cells) {
      let moved = false;
      c.pool.forEach((s, i) => {
        if (!s.live || s.still) return;
        moved = true;
        for (let k = 0; k < steps; k++) this.fly(s);
        c.mesh.setMatrixAt(i, _m.compose(s.p, s.q, _s.setScalar(s.scale)));
      });
      if (moved) c.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private fly(s: Shard): void {
    s.v.y -= 9.81 * STEP;
    s.v.multiplyScalar(1 - 0.25 * STEP);
    s.p.addScaledVector(s.v, STEP);
    _q.set((s.w.x * STEP) / 2, (s.w.y * STEP) / 2, (s.w.z * STEP) / 2, 0).multiply(s.q);
    s.q.set(s.q.x + _q.x, s.q.y + _q.y, s.q.z + _q.z, s.q.w + _q.w).normalize();
    const floor = groundHeight(s.p.x, s.p.z) + s.scale * 0.22;
    if (s.p.y > floor) return;
    s.p.y = floor;
    // Soil on grass: hardly any bounce, and it soon stops sliding and rocking.
    s.v.y = Math.abs(s.v.y) > 0.5 ? -s.v.y * 0.2 : 0;
    s.v.x *= 0.62;
    s.v.z *= 0.62;
    s.w.multiplyScalar(0.55);
    // Come to rest on a face rather than an edge.
    _u.set(0, 1, 0).applyQuaternion(s.q);
    _q.setFromUnitVectors(_u, _t.set(0, _u.y < 0 ? -1 : 1, 0));
    s.q.premultiply(_q2.identity().slerp(_q, 0.2));
    if (s.v.lengthSq() < 0.003 && s.w.lengthSq() < 0.5) s.still = true;
  }

  dispose(): void {
    this.cells.forEach((c) => (c.mesh.geometry.dispose(), c.mesh.dispose()));
    this.mat.dispose();
    this.root.removeFromParent();
  }
}

const STEP = 1 / 120;
const UP = new Vector3(0, 1, 0);
const ZERO = new Matrix4().makeScale(0, 0, 0);
const _m = new Matrix4();
const _s = new Vector3();
const _u = new Vector3();
const _t = new Vector3();
const _q = new Quaternion();
const _q2 = new Quaternion();
