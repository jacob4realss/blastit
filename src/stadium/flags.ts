import { BufferAttribute, CanvasTexture, CylinderGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three';
import { canvas } from '../rendering/textures';
import { clamp } from '../utils/math';

const W = 12;
const H = 8;
const STEP = 1 / 120;

/** A flag of fabric on a pole: XPBD with stretch, shear and bending, blown by the shared wind. */
export class ClothFlag {
  readonly root = new Group();
  private readonly p: Float32Array;
  private readonly was: Float32Array;
  private readonly links: { a: number; b: number; rest: number; compliance: number }[] = [];
  private readonly geo: PlaneGeometry;
  private owed = 0;
  private t = 0;

  constructor(
    at: Vector3,
    width: number,
    height: number,
    pole: number,
    colours: [string, string],
    private readonly outward: number,
  ) {
    this.geo = new PlaneGeometry(width, height, W, H);
    const pos = this.geo.attributes.position as BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, (pos.getX(i) + width / 2) * outward, pos.getY(i) - height / 2 + pole, 0);
    this.p = pos.array as Float32Array;
    this.was = this.p.slice();
    const id = (x: number, y: number) => y * (W + 1) + x;
    const link = (a: number, b: number, compliance: number) => {
      const d = Math.hypot(this.p[a * 3]! - this.p[b * 3]!, this.p[a * 3 + 1]! - this.p[b * 3 + 1]!);
      this.links.push({ a, b, rest: d, compliance });
    };
    for (let y = 0; y <= H; y++)
      for (let x = 0; x <= W; x++) {
        if (x < W) link(id(x, y), id(x + 1, y), 0);
        if (y < H) link(id(x, y), id(x, y + 1), 0);
        if (x < W && y < H) {
          link(id(x, y), id(x + 1, y + 1), 2e-5);
          link(id(x + 1, y), id(x, y + 1), 2e-5);
        }
        if (x < W - 1) link(id(x, y), id(x + 2, y), 6e-4);
        if (y < H - 1) link(id(x, y), id(x, y + 2), 6e-4);
      }
    const map = new CanvasTexture(
      canvas(128, 96, (g, w, h) => {
        g.fillStyle = colours[0];
        g.fillRect(0, 0, w, h);
        g.fillStyle = colours[1];
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(w, h);
        g.lineTo(0, h);
        g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.25)';
        g.setLineDash([3, 2]);
        g.strokeRect(2, 2, w - 4, h - 4);
      }),
    );
    map.colorSpace = SRGBColorSpace;
    const cloth = new Mesh(this.geo, new MeshStandardMaterial({ map, side: DoubleSide, roughness: 0.75 }));
    cloth.castShadow = true;
    cloth.frustumCulled = false;
    const rod = new Mesh(new CylinderGeometry(0.014, 0.016, pole, 10), new MeshStandardMaterial({ color: 0xf0f2ee, roughness: 0.4 }));
    rod.position.y = pole / 2;
    rod.castShadow = true;
    this.root.add(cloth, rod);
    this.root.position.copy(at);
  }

  update(dt: number, wind: Vector3): void {
    this.owed = Math.min(this.owed + dt, STEP * 5);
    while (this.owed >= STEP) {
      this.owed -= STEP;
      this.step(wind);
    }
    this.geo.attributes.position!.needsUpdate = true;
    this.geo.computeVertexNormals();
  }

  private step(wind: Vector3): void {
    const { p, was } = this;
    this.t += STEP;
    for (let i = 0; i < p.length; i += 3) {
      const col = (i / 3) % (W + 1);
      if (col === 0) continue;
      const u = col / W;
      // Eddies shed by the pole run down the cloth and make it ripple.
      const eddy = Math.sin(this.t * 11 - u * 6 + p[i + 1]! * 3) * (0.5 + 0.5 * Math.hypot(wind.x, wind.z));
      const f = [wind.x * 2.6 + this.outward * 0.4, -9.81 * 0.35, wind.z * 2.6 + eddy * 2.4] as const;
      for (let k = 0; k < 3; k++) {
        const x = p[i + k]!;
        const v = (x - was[i + k]!) * 0.982;
        was[i + k] = x;
        p[i + k] = x + v + f[k]! * STEP * STEP;
      }
    }
    for (let it = 0; it < 4; it++)
      for (const l of this.links) {
        const i = l.a * 3;
        const j = l.b * 3;
        const wa = l.a % (W + 1) === 0 ? 0 : 1;
        const wb = l.b % (W + 1) === 0 ? 0 : 1;
        if (wa + wb === 0) continue;
        const dx = p[j]! - p[i]!;
        const dy = p[j + 1]! - p[i + 1]!;
        const dz = p[j + 2]! - p[i + 2]!;
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const s = clamp((d - l.rest) / d / (wa + wb + l.compliance / (STEP * STEP)), -0.5, 0.5);
        p[i] = p[i]! + dx * s * wa;
        p[i + 1] = p[i + 1]! + dy * s * wa;
        p[i + 2] = p[i + 2]! + dz * s * wa;
        p[j] = p[j]! - dx * s * wb;
        p[j + 1] = p[j + 1]! - dy * s * wb;
        p[j + 2] = p[j + 2]! - dz * s * wb;
      }
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (m.material as MeshStandardMaterial).map?.dispose();
      (m.material as MeshStandardMaterial).dispose();
    });
    this.root.removeFromParent();
  }
}
