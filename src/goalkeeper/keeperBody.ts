import { Quaternion, Vector3 } from 'three';
import { SIDES, type Rig } from '../characters/rig';
import { SURFACE } from '../core/config';
import type { KinematicPart, PhysicsWorld } from '../physics/world';

interface Limb {
  part: KinematicPart;
  from: number;
  /** Second joint, or an offset in the bone's own frame. */
  to: number | Vector3;
}
const UP = new Vector3(0, 1, 0);

/** Capsules strapped to the goalkeeper's skeleton: what you see is exactly what can touch the ball. */
export class KeeperBody {
  private readonly limbs: Limb[] = [];
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly q = new Quaternion();

  constructor(
    private readonly rig: Rig,
    private readonly world: PhysicsWorld,
  ) {
    const b = rig.b;
    const add = (name: string, from: number, to: number | Vector3, radius: number, glove = false) => {
      const len = typeof to === 'number' ? rig.restPos[from]!.distanceTo(rig.restPos[to]!) : to.length();
      this.limbs.push({ part: world.addKinematicCapsule(name, Math.max(0.01, len / 2 - radius * 0.35), radius, glove ? SURFACE.glove : SURFACE.body), from, to });
    };
    add('head', b.head, new Vector3(0, 0.15, 0.02), 0.095);
    add('chest', b.spine1, new Vector3(0, 0.24, 0.01), 0.155);
    add('pelvis', b.hips, new Vector3(0, 0.14, 0), 0.15);
    for (const s of SIDES) {
      const q = b[s];
      add(`upperarm.${s}`, q.upperarm, q.forearm, 0.05);
      add(`forearm.${s}`, q.forearm, q.hand, 0.045);
      add(`hand.${s}`, q.hand, rig.handDir[s].clone().multiplyScalar(0.17), 0.062, true);
      add(`thigh.${s}`, q.thigh, q.shin, 0.08);
      add(`shin.${s}`, q.shin, q.foot, 0.055);
      add(`foot.${s}`, q.foot, rig.offset[q.toe]!.clone().multiplyScalar(1.35), 0.045);
    }
    this.sync(true);
  }

  sync(teleport = false): void {
    for (const l of this.limbs) {
      this.a.copy(this.rig.pos[l.from]!);
      if (typeof l.to === 'number') this.b.copy(this.rig.pos[l.to]!);
      else this.b.copy(l.to).applyQuaternion(this.rig.world[l.from]!).add(this.a);
      this.q.setFromUnitVectors(UP, this.b.clone().sub(this.a).normalize());
      this.world.setPose(l.part, this.a.add(this.b).multiplyScalar(0.5), this.q, teleport);
    }
  }
}
