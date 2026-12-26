import { KEEPER, type KeeperTuning } from '../core/config';
import { idleKeeper, type KeeperCommand } from '../gameplay/commands';
import { clamp, lerp } from '../utils/math';
import type { Rng } from '../utils/rng';
import { BallTracker, type KeeperView } from './perception';

export type KeeperPlan = 'guess' | 'wait' | 'stay';

/** Short memory of where opponents have actually put the ball. */
export class KeeperMemory {
  private readonly shots: { taker: string; x: number }[] = [];
  record(taker: string, x: number): void {
    this.shots.push({ taker, x });
    if (this.shots.length > 12) this.shots.shift();
  }
  /** -1..1 lean toward one side, from this taker first and the team's habits second. */
  lean(taker: string): number {
    let s = 0;
    let w = 0;
    for (const k of this.shots) {
      const weight = k.taker === taker ? 1 : 0.2;
      s += clamp(k.x / 2, -1, 1) * weight;
      w += weight;
    }
    return w === 0 ? 0 : (s / (w + 1.5)) * 0.9;
  }
}

/**
 * Computer goalkeeper. It chooses a plan before the run-up, reads the body, may gamble at the plant,
 * and otherwise has to see the ball move. Every input comes through KeeperView.
 */
export class KeeperBrain {
  plan: KeeperPlan = 'wait';
  /** Reaction time drawn for this kick, seconds after the strike. */
  reaction = 0.25;
  committedAt: number | null = null;
  private readonly tracker = new BallTracker();
  private t = 0;
  private plantT = Infinity;
  private struckT = Infinity;
  private gamble = 0.05;
  /** Gamblers may go on the taker's last stride, before the plant foot has told them anything. */
  private early = 0;
  private noise = 0;
  private errX = 0;
  private errY = 0;
  private drift = 0;
  private gesture: 'none' | 'raise' | 'point' | 'distract' | 'intimidate' = 'none';
  private gestureEnd = 0;

  constructor(
    readonly tuning: KeeperTuning,
    private readonly rng: Rng,
    private readonly memory: KeeperMemory,
  ) {}

  newKick(): void {
    const { rng, tuning } = this;
    const r = rng.next();
    this.plan = r < tuning.holdCentre ? 'stay' : r < tuning.holdCentre + tuning.anticipate ? 'guess' : 'wait';
    this.reaction = rng.range(...tuning.reaction);
    this.gamble = rng.range(0, 0.06);
    this.early = rng.chance(lerp(0.65, 0.4, tuning.reading)) ? rng.range(0.6, 0.85) : 0;
    this.noise = rng.gauss(2.5);
    this.errX = rng.gauss(2.2) * tuning.trackingError;
    this.errY = rng.gauss(2.2) * tuning.trackingError * 0.8;
    this.drift = rng.range(-0.25, 0.25);
    this.t = 0;
    this.plantT = this.struckT = Infinity;
    this.committedAt = null;
    this.tracker.reset();
    this.gesture = rng.pick(['none', 'raise', 'point', 'distract', 'intimidate'] as const);
    this.gestureEnd = rng.range(1.1, 2.6);
  }

  update(dt: number, view: KeeperView, taker: string, x: number): KeeperCommand {
    const cmd = idleKeeper();
    this.t += dt;
    if (!view.running && !view.struck) {
      if (this.t < this.gestureEnd) {
        cmd.raise = this.gesture === 'raise';
        cmd.point = this.gesture === 'point' ? Math.sign(this.drift) : 0;
        cmd.distract = this.gesture === 'distract';
        cmd.intimidate = this.gesture === 'intimidate';
      }
      cmd.move = clamp((Math.sin(this.t * 1.3) * 0.22 + this.drift - x) * 2, -0.6, 0.6);
      return cmd;
    }
    if (!view.struck) cmd.move = clamp((this.drift * 0.4 - x) * 2, -0.5, 0.5);
    if (view.planted && this.plantT === Infinity) this.plantT = this.t;
    if (view.struck) {
      if (this.struckT === Infinity) this.struckT = this.t;
      this.tracker.see(this.t, view.ball);
    }
    if (this.committedAt !== null) return cmd;

    if (this.plan === 'guess' && (this.t >= this.plantT + this.gamble || (view.running && view.takerDistance < this.early))) {
      this.committedAt = this.t;
      cmd.dive = this.guess(view, taker);
      return cmd;
    }
    // Everyone else must see the ball travel. Vision lags the movement decision inside the reaction time.
    if (this.t >= this.struckT + this.reaction) {
      const p = this.tracker.predict(this.t, KEEPER.z + 0.4, this.reaction * 0.55);
      if (p) {
        this.committedAt = this.t;
        const tx = p.x + this.errX * clamp(Math.abs(p.x) / 2 + 0.3, 0, 1.3);
        const ty = p.y + this.errY;
        // Holding the middle is a decision too: such a keeper only extends to what is within a step or a lunge.
        const cap = this.plan === 'stay' ? 2.2 : 3.6;
        cmd.dive = { x: clamp(tx, x - cap, x + cap), y: clamp(ty, 0.1, 2.6) };
      }
    }
    return cmd;
  }

  /** Read the visible plant foot and hips, blend with habit, then gamble on a side and a height. */
  private guess(view: KeeperView, taker: string): { x: number; y: number } {
    const { rng, tuning } = this;
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    // A plant foot normally points at the target, pulled a little toward the line of the run-up.
    const plant = -(wrap(view.plantYaw - Math.PI) - 0.2 * wrap(view.approachYaw - Math.PI)) / 0.8;
    const blur = lerp(0.42, 0.1, tuning.reading);
    // Before the plant only the hips hint at a side, and they mostly describe the run-up.
    const read = view.planted ? plant * 11 + this.noise * blur * 11 : -wrap(view.hipYaw - view.approachYaw) * 1.5 + this.noise * 1.6;
    const habit = this.memory.lean(taker) * 1.4;
    const natural = view.takerFoot === 'R' ? -0.25 : 0.25; // across the body is the common corner
    const score = read * lerp(0.35, 1, tuning.reading) + habit + natural + rng.gauss(2) * 0.6;
    const side = score >= 0 ? 1 : -1;
    const x = side * clamp(2.1 + Math.abs(score) * 0.25 + rng.range(-0.2, 0.5), 1.7, 3.2);
    const h = rng.next();
    return { x, y: h < 0.58 ? rng.range(0.15, 0.5) : h < 0.88 ? rng.range(0.7, 1.3) : rng.range(1.5, 2.1) };
  }
}
