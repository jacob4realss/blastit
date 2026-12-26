import { Vector3 } from 'three';
import { BALL, GOAL } from '../../src/core/config';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { Rng } from '../../src/utils/rng';
/** Balls into the net from everywhere: does any end up outside it? */
export async function main(argv: string[]) {
  await initPhysics();
  const w = new PhysicsWorld();
  const n = Number(argv[0] ?? 60);
  const r = new Rng(Number(argv[1] ?? 1));
  let out = 0;
  for (let i = 0; i < n; i++) {
    const from = new Vector3((r.next() - 0.5) * 6, BALL.radius + r.next() * 1.8, 0.4 + r.next() * 3);
    const to = new Vector3((r.next() - 0.5) * 6.8, 0.12 + r.next() * 2.1, -0.1);
    const speed = 4 + r.next() * 30;
    w.resetBall(from);
    w.launch(to.sub(from).normalize().multiplyScalar(speed), new Vector3((r.next() - 0.5) * 60, (r.next() - 0.5) * 60, 0));
    let inside = false;
    let when = '';
    for (let t = 0; t < 120 * 5; t++) {
      w.step();
      if (t > 120 && w.net.asleep && w.ballVel.length() < 0.03) break;
      const p = w.ballPos;
      if (p.z < -0.3 && Math.abs(p.x) < GOAL.width / 2 && p.y < GOAL.height) inside = true;
      if (inside && !when && (Math.abs(p.x) > GOAL.width / 2 + 0.75 || p.z < -GOAL.netDepthBottom - 1 || p.y > GOAL.height + 0.7)) when = `t=${(t / 120).toFixed(2)} at ${p.toArray().map((v) => v.toFixed(2))} v ${w.ballVel.length().toFixed(1)}`;
    }
    const p = w.ballPos;
    if (inside && (when || (p.z < -0.15 && (Math.abs(p.x) > GOAL.width / 2 + 0.35 || p.z < -GOAL.netDepthBottom - 0.5)))) {
      out++;
      console.log(`#${i} speed ${speed.toFixed(0)} ${when} end ${p.toArray().map((v) => v.toFixed(2))}`);
    }
  }
  console.log(`${out} of ${n} escaped`);
}
