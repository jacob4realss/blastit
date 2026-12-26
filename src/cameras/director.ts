import type { PerspectiveCamera } from 'three';
import { Vector3 } from 'three';
import type { ReplayAngle } from '../replay/recorder';
import { damp } from '../utils/math';

export type Shot =
  | { kind: 'intro'; t: number }
  | { kind: 'takerWalk' }
  | { kind: 'takerFace' }
  | { kind: 'shooter' }
  | { kind: 'keeper' }
  | { kind: 'broadcast' }
  | { kind: 'reactTaker' }
  | { kind: 'reactKeeper' }
  | { kind: 'replay'; angle: ReplayAngle }
  | { kind: 'menu'; t: number };

export interface Subjects {
  ball: Vector3;
  taker: Vector3;
  takerHead: Vector3;
  keeper: Vector3;
  keeperHead: Vector3;
  /** +1 for a right-footed taker. */
  foot: number;
  /** 0..1 progress of tension during charge and run-up. */
  tension: number;
  struck: boolean;
}

/** Chooses a lens for the moment and moves it like an operator: cuts between shots, eases within one. */
export class Director {
  private readonly pos = new Vector3(0, 3, 20);
  private readonly look = new Vector3(0, 1, 0);
  private fov = 35;
  private key = '';
  focus = 10;
  /** Depth-of-field strength; zero whenever the player has to read the picture. */
  blur = 0;
  private side = 1;

  constructor(private readonly camera: PerspectiveCamera) {}

  /** True when the camera faces the pitch from the goal, so screen right is world -x. */
  static mirrored(s: Shot): boolean {
    return s.kind === 'keeper';
  }

  update(shot: Shot, s: Subjects, dt: number): void {
    const key = shot.kind + ('angle' in shot ? shot.angle : '');
    const cut = key !== this.key;
    if (cut) {
      this.key = key;
      this.side = s.ball.x >= 0 ? 1 : -1;
    }
    const p = _p;
    const l = _l;
    let fov = 32;
    let rate = 6;
    let blur = 0;
    let focus = 0;
    switch (shot.kind) {
      case 'menu': {
        const a = shot.t * 0.05;
        p.set(Math.sin(a) * 7 - 3.4, 1.5 + Math.sin(shot.t * 0.13) * 0.3, 19.5);
        l.set(-0.6, 1.5, 0);
        fov = 34;
        break;
      }
      case 'intro': {
        const k = Math.min(1, shot.t / 4.5);
        p.set(26 - 20 * k, 17 - 13 * k * k, 48 - 26 * k);
        l.set(0, 3 - 2 * k, -2);
        fov = 42;
        rate = 20;
        break;
      }
      case 'takerWalk':
        p.set(s.taker.x - 1.7, 1.15, s.taker.z - 3.4);
        l.copy(s.takerHead).setY(s.takerHead.y * 0.72);
        fov = 32;
        rate = 3.5;
        blur = 0.03;
        break;
      case 'takerFace':
        p.set(s.takerHead.x * 0.6 - s.foot * 0.3, 1.5, s.takerHead.z - 4.2);
        l.copy(s.takerHead).setY(s.takerHead.y - 0.08);
        fov = 15;
        rate = 4;
        blur = 0.045;
        break;
      case 'shooter': {
        const push = s.struck ? 1.4 : s.tension * 0.7;
        p.set(s.foot * 0.75, 2.35 - 0.15 * s.tension, 20.8 - push);
        l.set((s.struck ? s.ball.x * 0.2 : 0) - s.foot * 0.12, 0.8, 0);
        fov = 28.5 - 1.5 * s.tension;
        rate = s.struck ? 3 : 5;
        break;
      }
      case 'keeper':
        // Under the bar and off one shoulder, so neither the frame nor the keeper hides the taker.
        p.set(s.keeper.x * 0.35 + 0.6 * s.foot, 2.25, -5.0);
        l.set(0, 0.85, 9.5);
        fov = 44 - 3 * s.tension;
        break;
      case 'broadcast':
        p.set(-15.5, 5.2, 20);
        l.set(s.ball.x * 0.3 - 0.4, 0.9, s.ball.z * 0.55 + 0.6);
        fov = 27;
        rate = 4;
        break;
      case 'reactTaker':
        p.set(s.taker.x + s.foot * 1.1, 1.45, s.taker.z - 3.7);
        l.copy(s.takerHead).setY(s.takerHead.y * 0.86);
        fov = 26;
        rate = 3;
        blur = 0.045;
        break;
      case 'reactKeeper':
        p.set(s.keeper.x * 0.6 + 1.0, 1.25, s.keeper.z + 4.6);
        l.copy(s.keeperHead).multiplyScalar(0.7).addScaledVector(s.keeper, 0.3);
        fov = 27;
        rate = 3;
        blur = 0.04;
        break;
      case 'replay':
        switch (shot.angle) {
          case 'side':
            // Runs alongside the ball at grass height.
            p.set(-3.6, 0.85, Math.max(2.1, s.ball.z * 0.72 + 2.2));
            l.set(s.ball.x * 0.7, Math.max(0.55, s.ball.y * 0.8), s.ball.z * 0.92);
            fov = 36;
            rate = 12;
            blur = 0.02;
            break;
          case 'behindGoal':
            p.set(this.side * -1.7, 1.45, -4.3);
            l.set(s.ball.x * 0.55, 0.95, Math.min(6, s.ball.z * 0.6));
            fov = 48;
            rate = 9;
            break;
          case 'taker':
            p.set(s.taker.x + s.foot * 1.6, 0.42, s.taker.z - 2.6);
            l.lerpVectors(s.taker, s.ball, 0.3).setY(0.72);
            fov = 40;
            rate = 8;
            blur = 0.03;
            break;
          case 'keeper':
            p.set(s.keeper.x * 0.5 + this.side * 2.4, 1.1, 5.2);
            l.copy(s.keeper).setY(1);
            fov = 34;
            rate = 6;
            blur = 0.025;
            break;
          case 'broadcast':
            p.set(-15.5, 5.2, 20);
            l.set(s.ball.x * 0.3, 0.9, s.ball.z * 0.55 + 0.6);
            fov = 24;
            rate = 5;
        }
    }
    const k = cut ? 1 : damp(rate, dt);
    this.pos.lerp(p, k);
    this.look.lerp(l, k);
    this.fov += (fov - this.fov) * k;
    this.blur += (blur - this.blur) * (cut ? 1 : damp(4, dt));
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    // Upright phones keep the width of the picture, so the whole goal still fits.
    const narrow = Math.max(1, 1.45 / this.camera.aspect);
    const upright = (Math.atan(Math.tan((this.fov * Math.PI) / 360) * narrow) * 360) / Math.PI;
    if (Math.abs(this.camera.fov - upright) > 0.01) {
      this.camera.fov = upright;
      this.camera.updateProjectionMatrix();
    }
    focus = this.pos.distanceTo(this.look);
    this.focus = focus;
  }
}
const _p = new Vector3();
const _l = new Vector3();
