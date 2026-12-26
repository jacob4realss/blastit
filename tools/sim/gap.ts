import { Vector3 } from 'three';
import { play } from './play';
/** For correctly guessed dives: where are the gloves relative to the ball when it passes the keeper? */
export async function main(argv: string[]) {
  const n = Number(argv.find((a) => /^\d+$/.test(a)) ?? 40);
  for (let i = 1; i <= n; i++) {
    let row = '';
    const r = await play({ seed: i, difficulty: 'elite', onTick: (p) => {
      const b = p.setup.world.ballPos;
      if (row || b.z > 0.74 || !p.keeper.dive) return;
      const rig = p.keeper.rig;
      const d = (['L', 'R'] as const).map((s) => rig.pos[rig.b[s].hand]!.clone().sub(b));
      const k = d[0]!.length() < d[1]!.length() ? d[0]! : d[1]!;
      const dv = p.keeper.dive;
      row = `dive t=${p.keeper.diveTime.toFixed(2)}/reach ${dv.reach.toFixed(2)} aim(${dv.target.x.toFixed(1)},${dv.target.y.toFixed(1)}) ball(${b.x.toFixed(1)},${b.y.toFixed(1)}) hand gap x${k.x.toFixed(2)} y${k.y.toFixed(2)} z${k.z.toFixed(2)}`;
    } });
    if (r.penalty.keeper.dive && !r.penalty.keeper.dive.standing && Math.sign(r.result.shot.target.x) === r.penalty.keeper.dive.dir) console.log(i, r.brain.plan.padEnd(5), `at ${r.diveAt?.toFixed(2)}`, row, r.result.outcome, r.contacts[0]);
  }
  void Vector3;
}
