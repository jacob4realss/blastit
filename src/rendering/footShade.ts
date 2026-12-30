import { CanvasTexture, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';
import type { Rig } from '../characters/rig';
import { canvas } from './textures';

/** The dark patch a boot makes where it meets the turf, which shadow maps are too coarse to show. */
export class FootShade {
  readonly mesh: InstancedMesh;

  constructor(count: number) {
    const map = new CanvasTexture(
      canvas(64, 64, (g) => {
        const f = g.createRadialGradient(32, 32, 2, 32, 32, 31);
        f.addColorStop(0, 'rgba(0,0,0,0.85)');
        f.addColorStop(0.45, 'rgba(0,0,0,0.5)');
        f.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = f;
        g.fillRect(0, 0, 64, 64);
      }),
    );
    const flat = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.mesh = new InstancedMesh(flat, new MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity: 0.62, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false }), count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    for (let i = 0; i < count; i++) this.mesh.setMatrixAt(i, NONE);
  }

  set(i: number, rig: Rig, scale: number): void {
    for (const k of [0, 1]) {
      const b = k ? rig.b.R : rig.b.L;
      const a = rig.pos[b.foot]!;
      const t = rig.pos[b.toe]!;
      // Shrinks and goes as the boot leaves the ground.
      const up = Math.min(a.y - rig.ankleHeight, t.y - rig.toeHeight) * scale;
      const s = Math.max(0, 1 - Math.max(0, up) / 0.2);
      if (s <= 0.02) {
        this.mesh.setMatrixAt(i * 2 + k, NONE);
        continue;
      }
      const dx = t.x - a.x;
      const dz = t.z - a.z;
      _q.setFromAxisAngle(_up, Math.atan2(dx, dz));
      _p.set((a.x + t.x) / 2 + dx * 0.12, 0.024, (a.z + t.z) / 2 + dz * 0.12).multiplyScalar(scale).setY(0.024);
      this.mesh.setMatrixAt(i * 2 + k, _m.compose(_p, _q, _s.set(0.1 + 0.13 * s, 1, 0.2 + 0.24 * s)));
    }
  }
  hide(i: number): void {
    this.mesh.setMatrixAt(i * 2, NONE);
    this.mesh.setMatrixAt(i * 2 + 1, NONE);
  }
  flush(): void {
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    const m = this.mesh.material as MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
    this.mesh.dispose();
  }
}
const NONE = new Matrix4().makeScale(0, 0, 0);
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _up = new Vector3(0, 1, 0);
