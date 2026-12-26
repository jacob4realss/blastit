import { Vector3 } from 'three';
import { solveLaunch } from '../../src/physics/trajectory';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
/** Sweep the goal mouth and report the largest net penetration. Escapes print a line. */
export async function main() {
  await initPhysics();
  const s = new Vector3(0, 0.11, 11);
  let n = 0, bad = 0, ms = 0, ticks = 0;
  for (const v of [14, 25, 33, 40]) for (const x of [-3.5, -2, 0, 3.5]) for (const y of [0.15, 1.2, 2.28]) {
    const w = new PhysicsWorld();
    w.resetBall(s); w.launch(solveLaunch(s, new Vector3(x, y, 0), v, new Vector3()).velocity, new Vector3());
    let min = 0, mx = 0, my = 0, back = false; const t0 = performance.now();
    for (let i = 0; i < 240; i++) { w.step(); ticks++; min = Math.min(min, w.ballPos.z); mx = Math.max(mx, Math.abs(w.ballPos.x)); my = Math.max(my, w.ballPos.y); if (w.ballPos.z < -0.2) back = true; }
    ms += performance.now() - t0; n++;
    if (min < -3 || mx > 4.5 || my > 3.1 || !back) { bad++; console.log('ESCAPE', v, x, y, 'minZ', min.toFixed(2), 'maxX', mx.toFixed(2), 'maxY', my.toFixed(2)); }
    w.dispose();
  }
  console.log({ shots: n, escapes: bad, msPerTick: ms / ticks });
}
