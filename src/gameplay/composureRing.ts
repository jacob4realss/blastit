import { COMPOSURE } from '../core/config';
import { clamp, lerp } from '../utils/math';

export type ComposureGrade = 'perfect' | 'good' | 'fair' | 'loose' | 'poor';
/** How much hangs on a kick, in the only terms that change the ring's pace. */
export type Moment = keyof typeof COMPOSURE.pace;

export interface Capture {
  /** 0 at the smallest ring, 1 at the largest. */
  size: number;
  /** 1 - size. */
  quality: number;
  grade: ComposureGrade;
}

/** Straight lines between [input, output] points, flat beyond the ends. */
function along(points: readonly (readonly [number, number])[], x: number): number {
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x0, y0] = points[i - 1]!;
    if (x <= x1) return lerp(y0, y1, clamp((x - x0) / (x1 - x0), 0, 1));
  }
  return points[points.length - 1]![1];
}

/** Attribute 0..1 as the 1..99 rating shown to players. */
export const composureRating = (composure: number): number => clamp(Math.round(composure * 99), 1, 99);

/** Seconds for one full swell and shrink. */
export const cycleDuration = (rating: number, moment: Moment): number => along(COMPOSURE.cycle, rating) * COMPOSURE.pace[moment];

export const calculateRadius = (size: number): number => lerp(COMPOSURE.minRadius, COMPOSURE.maxRadius, size);

/** Largest placement error at the goal, metres. */
export const placementError = (size: number): number => along(COMPOSURE.error, size);

export const gradeOf = (size: number): ComposureGrade => {
  const g = COMPOSURE.grades;
  return size <= g.perfect ? 'perfect' : size <= g.good ? 'good' : size <= g.fair ? 'fair' : size <= g.loose ? 'loose' : 'poor';
};

/** sRGB 0..1, written into `out` so drawing allocates nothing. */
export function calculateColor(size: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const s = COMPOSURE.colors;
  let i = 1;
  while (i < s.length - 1 && size > s[i]![0]) i++;
  const [x0, a] = s[i - 1]!;
  const [x1, b] = s[i]!;
  const k = clamp((size - x0) / (x1 - x0), 0, 1);
  const e = k * k * (3 - 2 * k);
  for (let c = 0; c < 3; c++) {
    const sh = 16 - c * 8;
    out[c] = lerp((a >> sh) & 255, (b >> sh) & 255, e) / 255;
  }
  return out;
}

/**
 * The taker's nerve as a ring that swells and shrinks until the kick button goes down.
 * Pure simulation: it advances only with match ticks, so a pause holds its phase, and it never draws.
 */
export class ComposureRing {
  /** Seconds of oscillation. The ring starts at its largest. */
  elapsed = 0;
  active = false;
  captured: Capture | null = null;
  /** Seconds since the press, and since the fade was allowed to begin. */
  sinceCapture = 0;
  private fading = -1;

  constructor(readonly cycle: number) {}

  activate(): void {
    this.active = true;
  }

  update(dt: number): void {
    if (!this.active) return;
    if (!this.captured) {
      this.elapsed += dt;
      return;
    }
    this.sinceCapture += dt;
    if (this.fading >= 0 && this.sinceCapture > COMPOSURE.hold) this.fading += dt;
    if (this.fading >= COMPOSURE.fade) this.active = false;
  }

  /** Normalised size, `ahead` seconds from the latest tick. Frozen for good once captured. */
  size(ahead = 0): number {
    return this.captured ? this.captured.size : this.sizeAt(this.elapsed + ahead);
  }
  private sizeAt(t: number): number {
    return (1 + Math.cos((Math.max(0, t) / this.cycle) * Math.PI * 2)) / 2;
  }

  /** Signed seconds to the nearest smallest moment: positive while it is still coming. */
  get toSmallest(): number {
    return this.cycle / 2 - (this.elapsed % this.cycle);
  }

  /** The one selection of this kick, taken where the ring was `ago` seconds before now. Later calls change nothing. */
  captureComposure(ago = 0): Capture | null {
    if (this.captured || !this.active) return null;
    this.elapsed = Math.max(0, this.elapsed - Math.max(0, ago));
    const size = this.sizeAt(this.elapsed);
    this.sinceCapture = Math.max(0, ago);
    return (this.captured = { size, quality: 1 - size, grade: gradeOf(size) });
  }

  fadeOut(): void {
    if (this.fading < 0) this.fading = 0;
  }
  hide(): void {
    this.active = false;
  }
  reset(): void {
    this.elapsed = this.sinceCapture = 0;
    this.active = false;
    this.captured = null;
    this.fading = -1;
  }

  /** 0..1 for drawing. */
  get opacity(): number {
    if (!this.active) return 0;
    if (!this.captured) return clamp(this.elapsed / COMPOSURE.appear, 0, 1);
    const k = clamp(this.fading / COMPOSURE.fade, 0, 1);
    return 1 - k * k * (3 - 2 * k);
  }
  /** Confirmation: a quick swell of light just after the press. */
  get pulse(): number {
    return this.captured && this.sinceCapture < COMPOSURE.pulse ? Math.sin((this.sinceCapture / COMPOSURE.pulse) * Math.PI) : 0;
  }
  /** Brightness left over from the press, 1 fading to 0 while the ring stands still. */
  get glow(): number {
    return this.captured ? clamp(1 - this.sinceCapture / COMPOSURE.hold, 0, 1) : 0;
  }
}
