import { clamp } from '../utils/math';

/** Keyframed curve: non-uniform Catmull-Rom through [time, ...values]. */
export class Track {
  constructor(readonly keys: number[][]) {}
  sample(t: number, out: number[] = []): number[] {
    const k = this.keys;
    const n = k.length;
    let i = 0;
    while (i < n - 2 && t > k[i + 1]![0]!) i++;
    const a = k[i]!;
    const b = k[Math.min(i + 1, n - 1)]!;
    const dt = b[0]! - a[0]!;
    const u = dt > 0 ? clamp((t - a[0]!) / dt, 0, 1) : 0;
    const p = k[Math.max(i - 1, 0)]!;
    const q = k[Math.min(i + 2, n - 1)]!;
    const u2 = u * u;
    const u3 = u2 * u;
    for (let c = 1; c < a.length; c++) {
      const ma = i === 0 ? 0 : ((b[c]! - p[c]!) / Math.max(1e-6, b[0]! - p[0]!)) * dt;
      const mb = i >= n - 2 ? 0 : ((q[c]! - a[c]!) / Math.max(1e-6, q[0]! - a[0]!)) * dt;
      out[c - 1] = (2 * u3 - 3 * u2 + 1) * a[c]! + (u3 - 2 * u2 + u) * ma + (-2 * u3 + 3 * u2) * b[c]! + (u3 - u2) * mb;
    }
    return out;
  }
}
