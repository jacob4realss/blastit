import { Rng } from './rng';

/** Gradient noise in two dimensions. Seeded, so the same ground is under every match. */
export class Simplex {
  private readonly p = new Uint8Array(512);
  constructor(seed: number) {
    const rng = new Rng(seed);
    const t = Uint8Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [t[i], t[j]] = [t[j]!, t[i]!];
    }
    for (let i = 0; i < 512; i++) this.p[i] = t[i & 255]!;
  }

  /** Simplex noise, about -1..1. */
  at(x: number, y: number): number {
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - i + t;
    const y0 = y - j + t;
    const a = x0 > y0 ? 1 : 0;
    const p = this.p;
    const ii = i & 255;
    const jj = j & 255;
    const corner = (dx: number, dy: number, h: number) => {
      const w = 0.5 - dx * dx - dy * dy;
      if (w <= 0) return 0;
      const g = (h & 7) * (Math.PI / 4);
      return w * w * w * w * (Math.cos(g) * dx + Math.sin(g) * dy);
    };
    return (
      99 *
      (corner(x0, y0, p[ii + p[jj]!]!) +
        corner(x0 - a + G2, y0 - 1 + a + G2, p[ii + a + p[jj + 1 - a]!]!) +
        corner(x0 - 1 + 2 * G2, y0 - 1 + 2 * G2, p[ii + 1 + p[jj + 1]!]!))
    );
  }

  /** Fractal Brownian motion: octaves of the same noise, each twice as fine and half as strong. */
  fbm(x: number, y: number, octaves: number): number {
    let v = 0;
    let a = 0.5;
    for (let o = 0; o < octaves; o++) {
      v += a * this.at(x, y);
      x = x * 2.03 + 17.1;
      y = y * 2.03 - 9.7;
      a *= 0.5;
    }
    return v;
  }
}
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
