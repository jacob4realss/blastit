import { targetToStick } from '../../src/gameplay/aim';
import { idleShooter, type ShooterCommand } from '../../src/gameplay/commands';
import type { Penalty } from '../../src/gameplay/penalty';

/** A scripted player: aim, charge to `power`, press again `press` seconds before contact. */
export const script = (x: number, y: number, power: number, press: number | null) => {
  const s = targetToStick(x, y);
  let t = 0;
  let pressed = false;
  return (p: Penalty, dt: number) => {
    t += dt;
    const c = { ...idleShooter(), aimX: s.x, aimY: s.y, kick: p.canShoot ? t > 2.2 : p.state === 'POWER_CHARGING' && p.power < power };
    if (press !== null && !pressed && p.shooter.phase === 'runup' && p.shooter.tau >= -press) {
      pressed = true;
      c.kickPressedAgo = 0;
    }
    return c;
  };
};


/** Aims, presses once when the shrinking ring reaches `size` (0 smallest, 1 largest), holds to `power`. */
export const ringScript = (x: number, y: number, power: number, size: number, extra: Partial<ShooterCommand> = {}) => {
  const s = targetToStick(x, y);
  let t = 0;
  return (p: Penalty, dt: number): ShooterCommand => {
    t += dt;
    const ring = p.ring!;
    const c = { ...idleShooter(), ...extra, aimX: s.x, aimY: s.y, kick: p.state === 'POWER_CHARGING' && p.power < power };
    // One full swing first, so the aim has settled.
    if (p.canShoot && ring.elapsed > ring.cycle && (size > 0.999 || ring.toSmallest > 0) && (size > 0.999 || ring.size() <= size)) {
      c.kick = true;
      c.kickPressedAgo = 0;
    }
    return c;
  };
};
