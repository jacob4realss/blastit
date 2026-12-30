import { CLOCK } from './config';

/** The match timeline: seconds of active play, counted in simulation ticks and shown on a ninety-minute dial. */
export class MatchClock {
  half: 1 | 2 = 1;
  private ticks = 0;
  /** Extra real seconds added to this half; zero unless switched on in the match settings. */
  added = 0;
  constructor(
    private readonly hz: number,
    readonly halfSeconds: number = CLOCK.half,
  ) {}
  get elapsed(): number {
    return this.ticks / this.hz;
  }
  tick(): void {
    this.ticks++;
  }
  /** Regulation time is over, and so is any added time. */
  get over(): boolean {
    return this.ticks >= Math.round((this.halfSeconds + this.added) * this.hz);
  }
  startHalf(half: 1 | 2): void {
    this.half = half;
    this.ticks = 0;
    this.added = 0;
  }
  /** Displayed football seconds. */
  get shown(): number {
    const from = this.half === 1 ? 0 : 45 * 60;
    return from + Math.min(this.elapsed, this.halfSeconds) * (45 * 60 / this.halfSeconds);
  }
  /** Whole-match progress in active seconds, for statistics and events. */
  get total(): number {
    return (this.half - 1) * this.halfSeconds + this.elapsed;
  }
  get text(): string {
    const s = Math.floor(this.shown + 1e-6);
    const extra = this.elapsed > this.halfSeconds ? ` +${Math.ceil((this.elapsed - this.halfSeconds) / 2)}` : '';
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}${extra}`;
  }
}
