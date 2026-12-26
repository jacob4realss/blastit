import { PHYSICS } from './config';

/** Fixed-timestep accumulator. Rendering reads `alpha` to interpolate between the last two ticks. */
export class FixedLoop {
  private debt = 0;
  alpha = 0;
  constructor(private readonly tick: (dt: number) => void) {}
  /** Returns the number of ticks run. */
  advance(realSeconds: number, timeScale = 1): number {
    this.debt += Math.min(Math.max(realSeconds, 0), PHYSICS.maxCatchUp) * timeScale;
    let n = 0;
    while (this.debt >= PHYSICS.dt - 1e-9) {
      this.tick(PHYSICS.dt);
      this.debt -= PHYSICS.dt;
      n++;
    }
    this.debt = Math.max(0, this.debt);
    this.alpha = this.debt / PHYSICS.dt;
    return n;
  }
  reset(): void {
    this.debt = 0;
    this.alpha = 0;
  }
}
