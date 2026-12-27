// How far balls of different speed push the net, and when: run.mjs tools/sim/netPush.ts
import { Vector3 } from 'three';
import { BALL, GOAL, PHYSICS } from '../../src/core/config';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
export async function main() {
  await initPhysics();
  for (const [speed, up] of [[4, 1], [6, 1], [10, 0.6], [18, 0.5], [28, 0.5]] as const) {
    const w = new PhysicsWorld();
    w.resetBall(new Vector3(0.6, BALL.radius + 0.9, 0.3));
    w.launch(new Vector3(0, up, -speed), new Vector3());
    let most = 0, at = 0, asleep = -1, low = 0, bulge = 0, knots = 0;
    const line: string[] = [];
    for (let i = 0; i < 7 / PHYSICS.dt; i++) {
      w.step();
      const d = w.net.maxDisplacement;
      if (d > most) { most = d; at = i * PHYSICS.dt; }
      // How far the ball stands beyond where the panel hangs, and how much of the net is visibly moved.
      const p = w.ballPos;
      bulge = Math.max(bulge, -p.z + BALL.radius - (GOAL.netDepthTop + (GOAL.netDepthBottom - GOAL.netDepthTop) * (1 - p.y / GOAL.height)));
      let k = 0;
      const { pos, resting, count } = w.net;
      for (let n = 0; n < count * 3; n += 3) if (Math.hypot(pos[n]! - resting[n]!, pos[n + 1]! - resting[n + 1]!, pos[n + 2]! - resting[n + 2]!) > 0.15) k++;
      knots = Math.max(knots, k);
      low = Math.min(low, w.ballPos.z);
      if (i % 24 === 0 && i < 360) line.push(d.toFixed(2));
      if (w.net.asleep && i > 60) { if (asleep < 0) asleep = i * PHYSICS.dt; } else if (i > 60) asleep = -1;
    }
    console.log(`${speed} m/s: most ${most.toFixed(2)} m at ${at.toFixed(2)} s, bulge ${bulge.toFixed(2)} m, ${knots} knots moved over 15 cm, asleep ${asleep.toFixed(1)} s | ${line.join(' ')}`);
    w.dispose();
  }
}
