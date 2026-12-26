import { play } from './play';
import { targetToStick } from '../../src/gameplay/aim';
import { idleKeeper, idleShooter } from '../../src/gameplay/commands';
/** Fixed aims, keeper never moves: does the outcome match where the ball went? */
export async function main() {
  for (const [x, y] of [[4.2, 1], [-4.1, 0.3], [1, 3.1], [3.71, 1], [0.8, 2.5], [2.5, 1]] as const) {
    let t = 0;
    const s = targetToStick(x, y);
    const r = await play({ seed: 3, pressure: 0, keep: () => idleKeeper(), shoot: (p, dt) => { t += dt; return { ...idleShooter(), aimX: s.x, aimY: s.y, kick: p.canShoot ? t > 2.2 : p.power < 0.55 && p.state === 'POWER_CHARGING' }; } });
    const k = r.result;
    console.log(`aim ${x},${y} intended ${k.shot.intended.x.toFixed(2)},${k.shot.intended.y.toFixed(2)} target ${k.shot.target.x.toFixed(2)},${k.shot.target.y.toFixed(2)} end ${k.end.toArray().map((v) => v.toFixed(2))} ${k.outcome} contacts ${r.contacts.slice(0, 4)}`);
  }
}
