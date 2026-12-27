import { type Bone, type Color, CylinderGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, type Skeleton, Vector3 } from 'three';

/** Moulded studs under each boot, fixed to the foot and toe bones. */
const LAYOUT: { toe: boolean; x: number; z: number; r: number }[] = [
  { toe: false, x: -0.024, z: -0.03, r: 0.0058 },
  { toe: false, x: 0.024, z: -0.03, r: 0.0058 },
  { toe: false, x: -0.026, z: 0.0, r: 0.0052 },
  { toe: false, x: 0.026, z: 0.0, r: 0.0052 },
  { toe: true, x: -0.034, z: -0.028, r: 0.0055 },
  { toe: true, x: 0.034, z: -0.028, r: 0.0055 },
  { toe: true, x: 0.0, z: -0.012, r: 0.0045 },
  { toe: true, x: -0.032, z: 0.012, r: 0.0055 },
  { toe: true, x: 0.032, z: 0.012, r: 0.0055 },
  { toe: true, x: -0.018, z: 0.042, r: 0.005 },
  { toe: true, x: 0.018, z: 0.042, r: 0.005 },
];
const LENGTH = 0.02;

export function addStuds(bones: Bone[], skeleton: Skeleton, colour: Color): { dispose(): void } {
  const geo = new CylinderGeometry(1, 0.62, LENGTH, 8);
  const mat = new MeshStandardMaterial({ color: colour.clone().lerp({ r: 0.5, g: 0.5, b: 0.5 } as Color, 0.4), roughness: 0.55 });
  const m = new Matrix4();
  const p = new Vector3();
  const meshes: InstancedMesh[] = [];
  bones.forEach((b, i) => {
    const n = b.name.toLowerCase();
    const toe = n.includes('toe');
    if (!toe && !n.includes('foot')) return;
    p.setFromMatrixPosition(skeleton.boneInverses[i]!.clone().invert());
    const list = LAYOUT.filter((l) => l.toe === toe);
    const mesh = new InstancedMesh(geo, mat, list.length);
    list.forEach((l, k) => mesh.setMatrixAt(k, m.makeScale(l.r, 1, l.r).setPosition(l.x, -p.y + LENGTH * 0.28, l.z)));
    mesh.castShadow = false;
    b.add(mesh);
    meshes.push(mesh);
  });
  return {
    dispose() {
      meshes.forEach((x) => (x.removeFromParent(), x.dispose()));
      geo.dispose();
      mat.dispose();
    },
  };
}
