import { targetToStick } from '../../src/gameplay/aim';
import { idleShooter } from '../../src/gameplay/commands';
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

