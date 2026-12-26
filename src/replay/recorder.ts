import { PHYSICS } from '../core/config';
import type { Penalty } from '../gameplay/penalty';
import { capture, type Frame } from './frame';

const EVERY = 2;

/** Keeps the part of a penalty worth watching again: from late in the run-up to the reactions. */
export class Recorder {
  readonly frames: Frame[] = [];
  /** Recording time of contact and of the decision. */
  strikeAt = 0;
  decidedAt = 0;
  private tick = 0;

  start(): void {
    this.frames.length = 0;
    this.tick = 0;
    this.strikeAt = this.decidedAt = 0;
  }

  record(p: Penalty): void {
    const on = p.state === 'RUN_UP' || p.state === 'FOOT_PLANT' || p.sinceStrike >= 0;
    if (!on || p.sinceStrike > 4.2) return;
    // The strike itself is always captured exactly, so slow motion shows true boot-ball contact.
    if (p.sinceStrike >= 0 && this.strikeAt === 0) this.strikeAt = p.time;
    else if (this.tick++ % EVERY) return;
    if (p.result && this.decidedAt === 0) this.decidedAt = p.time;
    this.frames.push(capture(p, { t: 0, data: new Float32Array(p.shooter.rig.local.length * 4 + p.keeper.rig.local.length * 4 + 13), net: null }, true));
  }

  get start0(): number {
    return this.frames[0]?.t ?? 0;
  }
  get end(): number {
    return this.frames[this.frames.length - 1]?.t ?? 0;
  }

  /** Frames either side of time t and the blend between them. */
  at(t: number): [Frame, Frame, number] {
    const f = this.frames;
    let lo = 0;
    let hi = f.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (f[m]!.t <= t) lo = m;
      else hi = m;
    }
    const a = f[lo]!;
    const b = f[hi]!;
    return [a, b, Math.min(1, Math.max(0, (t - a.t) / Math.max(PHYSICS.dt / 2, b.t - a.t)))];
  }
}

export type ReplayAngle = 'side' | 'behindGoal' | 'taker' | 'keeper' | 'broadcast';
export const ANGLES: ReplayAngle[] = ['side', 'behindGoal', 'taker', 'keeper', 'broadcast'];

/** Plays recorded frames. Speed, stepping and angle are the viewer's; nothing is re-simulated. */
export class ReplayPlayer {
  active = false;
  t = 0;
  speed = 0.5;
  paused = false;
  angle: ReplayAngle = 'side';
  private pass = 0;
  private auto = true;

  constructor(readonly rec: Recorder) {}

  start(exciting: boolean): boolean {
    if (this.rec.frames.length < 30) return false;
    this.active = true;
    this.auto = true;
    this.paused = false;
    this.pass = 0;
    this.passes = exciting ? ['side', 'behindGoal'] : ['side'];
    this.beginPass();
    return true;
  }
  private passes: ReplayAngle[] = [];

  private beginPass(): void {
    this.angle = this.passes[this.pass]!;
    this.t = Math.max(this.rec.start0, this.rec.strikeAt - (this.pass === 0 ? 0.75 : 0.25));
    this.speed = 0.5;
  }

  setSpeed(s: number): void {
    this.speed = s;
    this.auto = false;
    this.paused = false;
  }
  step(frames: number): void {
    this.paused = true;
    this.auto = false;
    this.t = Math.min(this.rec.end, Math.max(this.rec.start0, this.t + frames / 60));
  }
  nextAngle(): void {
    this.angle = ANGLES[(ANGLES.indexOf(this.angle) + 1) % ANGLES.length]!;
    this.auto = false;
  }
  restart(): void {
    this.t = Math.max(this.rec.start0, this.rec.strikeAt - 0.75);
    this.paused = false;
  }
  stop(): void {
    this.active = false;
  }

  update(dt: number): void {
    if (!this.active || this.paused) return;
    if (this.auto) {
      // Dwell on contact and on the save or the ball crossing the line; hurry in between.
      const near = Math.min(Math.abs(this.t - this.rec.strikeAt), Math.abs(this.t - (this.rec.decidedAt || this.rec.strikeAt)));
      this.speed += ((near < 0.12 ? 0.22 : 0.55) - this.speed) * (1 - Math.exp(-10 * dt));
    }
    this.t += dt * this.speed;
    const stopAt = this.auto ? Math.min(this.rec.end, (this.rec.decidedAt || this.rec.end) + 0.75) : this.rec.end;
    if (this.t >= stopAt) {
      if (!this.auto) {
        this.t = this.rec.end;
        this.paused = true;
      } else if (++this.pass < this.passes.length) this.beginPass();
      else this.active = false;
    }
  }
}
