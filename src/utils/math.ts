export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number): number => clamp((v - a) / (b - a), 0, 1);
export const smooth = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const smoother = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
/** Remap v from [a,b] to a smooth 0..1. */
export const ramp = (a: number, b: number, v: number): number => smooth(invLerp(a, b, v));
/** 0 -> 1 -> 0 over [a,b]. */
export const bump = (a: number, b: number, v: number): number => Math.sin(Math.PI * invLerp(a, b, v));
/** Frame-rate independent exponential approach factor. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
/** Piecewise-linear lookup of evenly spaced samples. */
export const sampleCurve = (samples: readonly number[], t: number): number => {
  const x = clamp(t, 0, 1) * (samples.length - 1);
  const i = Math.min(Math.floor(x), samples.length - 2);
  return lerp(samples[i]!, samples[i + 1]!, x - i);
};
/** A value that follows its goal like a critically damped spring: no overshoot, no jolt when the goal jumps. */
export class Follow {
  v = 0;
  constructor(public x: number) {}
  /** `time` is roughly how long it takes to catch up, seconds. Exact for any step length. */
  to(goal: number, time: number, dt: number): number {
    const w = 2 / time;
    const d = this.x - goal;
    const e = Math.exp(-w * dt);
    const k = (this.v + w * d) * dt;
    this.x = goal + (d + k) * e;
    this.v = (this.v - w * k) * e;
    return this.x;
  }
  set(x: number): void {
    this.x = x;
    this.v = 0;
  }
}
