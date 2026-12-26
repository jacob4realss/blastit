import { CanvasTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { Rng } from '../utils/rng';

export type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;

export function canvas(w: number, h: number, draw: Draw): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d', { willReadFrequently: true })!, w, h);
  return c;
}

export function colorTexture(w: number, h: number, draw: Draw, repeat = false): CanvasTexture {
  const t = new CanvasTexture(canvas(w, h, draw));
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

/** Tileable greyscale field from a function of integer texel coordinates. */
export function field(size: number, fn: (x: number, y: number) => number): Float32Array {
  const f = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) f[y * size + x] = fn(x, y);
  return f;
}

/** Tileable value-noise fBm, 0..1. */
export function fbm(size: number, cells: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = cells << o;
    const rng = new Rng(seed + o * 977);
    const g = Float32Array.from({ length: n * n }, () => rng.next());
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * n;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * n;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = g[(y0 % n) * n + (x0 % n)]!;
        const b = g[(y0 % n) * n + ((x0 + 1) % n)]!;
        const c = g[((y0 + 1) % n) * n + (x0 % n)]!;
        const d = g[((y0 + 1) % n) * n + ((x0 + 1) % n)]!;
        out[y * size + x]! += amp * (a + (b - a) * sx + (c + (d - c) * sx - a - (b - a) * sx) * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  return out.map((v) => v / total);
}

/** Height field to tangent-space normal map. */
export function normalTexture(size: number, h: Float32Array, strength: number): Texture {
  const c = canvas(size, size, (g) => {
    const img = g.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const at = (dx: number, dy: number) => h[((y + dy + size) % size) * size + ((x + dx + size) % size)]!;
        const nx = (at(-1, 0) - at(1, 0)) * strength;
        const ny = (at(0, 1) - at(0, -1)) * strength;
        const l = 1 / Math.hypot(nx, ny, 1);
        const i = (y * size + x) * 4;
        img.data[i] = (nx * l * 0.5 + 0.5) * 255;
        img.data[i + 1] = (ny * l * 0.5 + 0.5) * 255;
        img.data[i + 2] = (l * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
  });
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export function grayTexture(size: number, f: Float32Array): Texture {
  const c = canvas(size, size, (g) => {
    const img = g.createImageData(size, size);
    for (let i = 0; i < f.length; i++) {
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = Math.max(0, Math.min(255, f[i]! * 255));
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}
