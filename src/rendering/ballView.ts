import { CanvasTexture, Mesh, MeshPhysicalMaterial, SphereGeometry, SRGBColorSpace, Vector2, Vector3 } from 'three';
import { BALL } from '../core/config';
import { details, dress } from '../characters/materials';
import { canvas, normalTexture } from './textures';

/** An original match ball: twelve swept panels with raised seams, computed per texel so nothing is borrowed. */
export function createBall(): Mesh {
  const phi = (1 + Math.sqrt(5)) / 2;
  const centres = [
    [0, 1, phi], [0, -1, phi], [0, 1, -phi], [0, -1, -phi], [1, phi, 0], [-1, phi, 0],
    [1, -phi, 0], [-1, -phi, 0], [phi, 0, 1], [phi, 0, -1], [-phi, 0, 1], [-phi, 0, -1],
  ].map((c) => new Vector3(...(c as [number, number, number])).normalize());
  const w = 1024;
  const h = 512;
  const height = new Float32Array(w * w);
  const d = new Vector3();
  const colour = canvas(w, h, (g) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = (x / w) * Math.PI * 2;
        const v = (y / h) * Math.PI;
        d.set(-Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v));
        let best = -2;
        let second = -2;
        let who = 0;
        centres.forEach((c, i) => {
          // Twisting each panel about its own axis turns straight seams into sweeping ones.
          const dot = d.dot(c);
          const a = Math.atan2(d.x * c.y - d.y * c.x + 0.3 * d.z, d.z - dot * c.z + 1e-6);
          const k = dot + 0.035 * Math.sin(5 * a) * (1 - dot);
          if (k > best) {
            second = best;
            best = k;
            who = i;
          } else if (k > second) second = k;
        });
        const seam = Math.min(1, (best - second) / 0.022);
        const inner = best;
        let c: [number, number, number] = [236, 238, 236];
        if (inner > 0.955 && inner < 0.972) c = [16, 44, 74];
        else if (inner >= 0.972 && inner < 0.98) c = [236, 238, 236];
        else if (inner >= 0.98 && who % 3 === 0) c = [255, 96, 52];
        else if (inner >= 0.98 && who % 3 === 1) c = [44, 196, 178];
        else if (inner < 0.885 && who % 2 === 0) c = [22, 58, 96];
        const s = 0.35 + 0.65 * seam;
        const i = (y * w + x) * 4;
        img.data[i] = c[0] * s;
        img.data[i + 1] = c[1] * s;
        img.data[i + 2] = c[2] * s;
        img.data[i + 3] = 255;
        const dimple = 0.06 * Math.sin(x * 0.9) * Math.sin(y * 0.9);
        height[y * 2 * w + x] = height[(y * 2 + 1) * w + x] = seam * 0.8 + dimple;
      }
    g.putImageData(img, 0, 0);
  });
  const map = new CanvasTexture(colour);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const mesh = new Mesh(
    new SphereGeometry(BALL.radius, 64, 40),
    dress(new MeshPhysicalMaterial({ map, normalMap: normalTexture(w, height, 1.8), normalScale: new Vector2(0.8, 0.8), roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.35 }), { surface: 'ball', detail: details().grain, repeat: [16, 8], depth: 0.28 }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
