import { AIM, GOAL } from '../core/config';
import { clamp, damp, lerp } from '../utils/math';

/** Stick deflection to a point on the goal plane. Full deflection lands outside the frame on purpose. */
export const stickToTarget = (x: number, y: number): { x: number; y: number } => ({
  x: x * AIM.halfWidth,
  y: y >= 0 ? lerp(AIM.neutralHeight, AIM.maxHeight, y) : lerp(AIM.neutralHeight, AIM.minHeight, -y),
});
export const targetToStick = (x: number, y: number): { x: number; y: number } => ({
  x: clamp(x / AIM.halfWidth, -1, 1),
  y: clamp(y >= AIM.neutralHeight ? (y - AIM.neutralHeight) / (AIM.maxHeight - AIM.neutralHeight) : -(AIM.neutralHeight - y) / (AIM.neutralHeight - AIM.minHeight), -1, 1),
});

/** The shooter's intended target: a continuous point that eases after the stick and wanders under pressure. */
export class AimController {
  /** Steady aim, before sway. */
  readonly base = { x: 0, y: AIM.neutralHeight as number };
  /** Aim including sway: this is what is struck. */
  readonly point = { x: 0, y: AIM.neutralHeight as number };
  /** Smoothed speed of the reticle, 0..1: a moving aim is a less certain strike. */
  motion = 0;
  locked = false;
  private t = 0;

  reset(phase = 0): void {
    this.base.x = this.point.x = 0;
    this.base.y = this.point.y = AIM.neutralHeight;
    this.motion = 0;
    this.locked = false;
    this.t = phase;
  }

  update(dt: number, stickX: number, stickY: number, unease: number, assist: number): void {
    if (this.locked) return;
    this.t += dt;
    const want = stickToTarget(stickX, stickY);
    const active = Math.hypot(stickX, stickY) > 0.01;
    const k = damp(active ? AIM.response : AIM.returnResponse, dt);
    const dx = (want.x - this.base.x) * k;
    const dy = (want.y - this.base.y) * k;
    this.base.x += dx;
    this.base.y += dy;
    this.motion += (clamp(Math.hypot(dx, dy) / dt / 6, 0, 1) - this.motion) * damp(8, dt);
    const w = AIM.swayFrequency * 2 * Math.PI;
    const a = AIM.swayAmplitude * unease;
    const t = this.t;
    let x = this.base.x + a * (Math.sin(t * w) * 0.6 + Math.sin(t * w * 1.73 + 1.3) * 0.4);
    let y = this.base.y + a * 0.8 * (Math.sin(t * w * 1.21 + 0.6) * 0.6 + Math.sin(t * w * 0.63 + 2) * 0.4);
    if (assist > 0) {
      // Optional help: a slightly wayward aim is eased back inside the frame, never snapped.
      const ix = clamp(x, -GOAL.width / 2 + 0.3, GOAL.width / 2 - 0.3);
      const iy = clamp(y, 0.2, GOAL.height - 0.3);
      if (Math.abs(x - ix) < 0.6) x = lerp(x, ix, assist);
      if (Math.abs(y - iy) < 0.5) y = lerp(y, iy, assist);
    }
    this.point.x = x;
    this.point.y = Math.max(AIM.minHeight, y);
  }
}
