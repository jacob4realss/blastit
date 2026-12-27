import { GOAL, PHYSICS, SHOT } from '../core/config';
import { clamp, damp, lerp } from '../utils/math';
import type { Rng } from '../utils/rng';
import { targetToStick } from './aim';
import { idleShooter, type ShooterCommand } from './commands';
import type { PlayerProfile } from './teams';

export interface ShooterView {
  phase: 'waiting' | 'charging' | 'runup' | 'done';
  power: number;
  /** Visible stride timing: seconds to contact, as the taker's own body knows it. */
  toContact: number;
  /** Seconds to the nearest smallest ring, negative once it has passed. Null when there is nothing to time. */
  ring: number | null;
  /** What the taker can see of the goalkeeper. */
  keeperX: number;
  keeperDive: number;
}

/** Computer taker. It plays through the same command struct, timing and dispersion as a person. */
export class ShooterBrain {
  private readonly cmd = idleShooter();
  private readonly aim = { x: 0, y: 0 };
  private target = { x: 0, y: 0 };
  private power = 0.6;
  private chip = false;
  private finesse = false;
  private wait = 1;
  private press = 0;
  private pressed = false;
  private nerve = 0;
  private slow = 0;
  private startX = 0;
  private reads = false;
  private t = 0;

  constructor(
    private readonly rng: Rng,
    /** 0..1 overall quality on top of the player's attributes. */
    private readonly skill: number,
  ) {}

  newKick(p: PlayerProfile, pressure: number, ring: boolean): void {
    const { rng, skill } = this;
    const quality = clamp(0.5 * p.penalty + 0.5 * skill, 0, 1);
    this.chip = rng.chance(0.07 * p.technique * p.confidence * (1 - pressure * 0.5) * 1.6);
    this.finesse = !this.chip && rng.chance(0.28 * p.technique);
    const across = p.foot === 'R' ? -1 : 1;
    const side = rng.chance(0.56) ? across : -across;
    const middle = rng.chance(0.1);
    const inset = lerp(1.05, 0.35, quality);
    const x = middle ? rng.range(-0.4, 0.4) : side * (GOAL.width / 2 - inset + rng.gauss(2.4) * 0.36);
    const low = rng.chance(0.62);
    const y = low ? rng.range(0.2, 0.6) : rng.chance(0.55) ? rng.range(0.7, 1.3) : rng.range(1.4, lerp(1.7, 2.05, quality));
    this.target = this.chip ? { x: rng.range(-0.35, 0.35), y: rng.range(1.2, 1.8) } : { x, y };
    this.power = this.chip ? rng.range(0.25, 0.5) : clamp(rng.range(0.42, 0.72) + (p.power - 0.7) * 0.5 + rng.gauss(2) * 0.06, 0.3, 0.95);
    this.wait = rng.range(0.9, 2.4);
    const z = rng.gauss(2.5);
    this.press = SHOT.timing.ideal + z * lerp(0.085, 0.03, quality);
    // Early or late by human amounts, never so far that the moment is skipped altogether.
    this.nerve = clamp(z * lerp(0.42, 0.17, quality), -0.44, 0.44);
    this.pressed = !rng.chance(lerp(0.35, 0.9, skill)) || ring;
    this.slow = p.style === 'stutter' ? rng.range(0.4, 0.9) : rng.chance(0.15) ? 0.5 : 0;
    this.startX = rng.range(-0.8, 0.8);
    this.reads = rng.chance(p.composure * 0.45 * skill);
    this.t = 0;
    this.aim.x = this.aim.y = 0;
  }

  update(dt: number, v: ShooterView): ShooterCommand {
    const c = this.cmd;
    this.t += dt;
    c.kickPressedAgo = null;
    c.startX = v.phase === 'waiting' && this.t < 0.6 ? this.startX : 0;
    // A composed taker who sees the keeper go early changes his mind while there is still time.
    if (this.reads && v.phase === 'runup' && v.keeperDive !== 0 && v.toContact > 0.1 && Math.sign(this.target.x) === v.keeperDive) this.target.x = -this.target.x * 0.85;
    const s = targetToStick(this.target.x, this.target.y);
    const go = this.t > this.wait * 0.4 ? 1 : 0;
    const k = damp(6, dt);
    this.aim.x += (s.x * go - this.aim.x) * k;
    this.aim.y += (s.y * go - this.aim.y) * k;
    c.aimX = this.aim.x;
    c.aimY = this.aim.y;
    c.chip = this.chip;
    c.finesse = this.finesse;
    c.slow = v.phase === 'runup' && v.toContact > 0.65 && v.toContact < 1.15 ? this.slow : 0;
    const was = c.kick;
    c.kick = false;
    if (v.phase === 'waiting') c.kick = this.t > this.wait && (v.ring === null || Math.abs(v.ring - this.nerve) <= PHYSICS.dt);
    else if (v.phase === 'charging') c.kick = v.power < this.power;
    else if (v.phase === 'runup' && !this.pressed && -v.toContact >= this.press) {
      c.kick = true;
      this.pressed = true;
    }
    if (c.kick && !was) c.kickPressedAgo = 0;
    return c;
  }
}
