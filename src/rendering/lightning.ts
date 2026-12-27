import { Rng } from '../utils/rng';

export interface Segment {
  a: [number, number, number];
  b: [number, number, number];
  /** 1 at the top of the main channel, thinner along and in branches. */
  width: number;
}

/** Midpoint displacement: split, push the middle aside, halve the push, and let some midpoints fork. */
export function bolt(from: [number, number, number], to: [number, number, number], rng: Rng, depth = 6): Segment[] {
  const out: Segment[] = [];
  const grow = (a: [number, number, number], b: [number, number, number], push: number, level: number, width: number, forks: number) => {
    if (level === 0) {
      out.push({ a, b, width });
      return;
    }
    const m: [number, number, number] = [(a[0] + b[0]) / 2 + rng.range(-push, push), (a[1] + b[1]) / 2 + rng.range(-push, push) * 0.35, (a[2] + b[2]) / 2 + rng.range(-push, push)];
    grow(a, m, push / 2, level - 1, width, forks);
    grow(m, b, push / 2, level - 1, width * 0.88, forks);
    if (forks > 0 && level > 1 && rng.next() < 0.38) {
      const k = 0.45 + rng.next() * 0.4;
      const end: [number, number, number] = [m[0] + (b[0] - m[0]) * k + rng.range(-push, push) * 2.2, m[1] + (b[1] - m[1]) * k, m[2] + (b[2] - m[2]) * k + rng.range(-push, push) * 2.2];
      grow(m, end, push / 2, level - 1, width * 0.42, forks - 1);
    }
  };
  grow(from, to, Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * 0.17, depth, 1, 2);
  return out;
}

export interface Strike {
  x: number;
  z: number;
  /** Seconds until the thunder arrives. */
  delay: number;
  distance: number;
  /** Flash pulses as [start, strength]. */
  pulses: [number, number][];
  seed: number;
}

const SOUND = 343;
/** Never closer together than this, whatever chance says. */
export const MIN_GAP = 8;

/**
 * Decides when lightning strikes. It waits while a penalty is being taken, never flickers faster than two
 * pulses in a strike, and can be softened for people sensitive to flashing.
 */
export class Storm {
  on = false;
  reduced = false;
  private readonly rng = new Rng(1313);
  private wait = 5;
  private age = Infinity;
  private current: Strike | null = null;

  /** `critical` is true from the moment aiming starts until the ball has done its work. */
  update(dt: number, critical: boolean): Strike | null {
    this.age += dt;
    if (!this.on) return null;
    this.wait -= dt;
    if (this.wait > 0 || critical) return null;
    const { rng } = this;
    this.wait = MIN_GAP + rng.next() * 14;
    const a = -Math.PI / 2 + rng.range(-0.75, 0.75);
    const distance = rng.range(230, 1500);
    this.age = 0;
    this.current = { x: Math.cos(a) * distance, z: Math.sin(a) * distance, distance, delay: distance / SOUND, pulses: this.reduced ? [[0, 0.22]] : [[0, 0.75], [0.36, 1]], seed: Math.floor(rng.next() * 1e6) };
    return this.current;
  }

  /** Brightness of the flash now. A kick starting cuts it short. */
  flash(critical: boolean): number {
    if (!this.current || critical) return 0;
    let f = 0;
    for (const [t0, s] of this.current.pulses) {
      const t = this.age - t0;
      // Softened flashes swell and fade instead of snapping.
      if (t >= 0) f = Math.max(f, this.reduced ? s * Math.min(1, t / 0.35) * Math.exp(-Math.max(0, t - 0.35) * 2) : s * Math.exp(-t * 7));
    }
    return f < 0.004 ? 0 : f;
  }
}
