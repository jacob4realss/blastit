import { Vector3 } from 'three';
import { BALL, PHYSICS } from '../core/config';

const AREA = Math.PI * BALL.radius ** 2;
const HALF_RHO_A = 0.5 * PHYSICS.airDensity * AREA;
const _lift = new Vector3();

export function dragCoefficient(speed: number): number {
  const t = 1 / (1 + Math.exp((speed - BALL.dragCrisisSpeed) / BALL.dragCrisisWidth));
  return BALL.cdHigh + (BALL.cdLow - BALL.cdHigh) * t;
}

/** Aerodynamic force (drag + Magnus) on the ball, in newtons. Gravity is not included. */
export function aeroForce(v: Vector3, w: Vector3, out: Vector3): Vector3 {
  const speed = v.length();
  if (speed < 0.05) return out.set(0, 0, 0);
  out.copy(v).multiplyScalar(-HALF_RHO_A * dragCoefficient(speed) * speed);
  _lift.crossVectors(w, v);
  const axis = _lift.length();
  if (axis > 1e-4) {
    // |w x v|/|v| is the spin component perpendicular to flight: rifling spin makes no lift.
    const spinParam = (BALL.radius * axis) / (speed * speed);
    const cl = Math.min(BALL.liftMax, BALL.liftSlope * spinParam);
    out.addScaledVector(_lift, (HALF_RHO_A * cl * speed * speed) / axis);
  }
  return out;
}

/** One free-flight step, integrated the same way Rapier does it (semi-implicit Euler). */
const _f = new Vector3();
export function stepFlight(p: Vector3, v: Vector3, w: Vector3, dt: number): void {
  aeroForce(v, w, _f);
  v.addScaledVector(_f, dt / BALL.mass);
  v.y -= PHYSICS.gravity * dt;
  p.addScaledVector(v, dt);
  w.multiplyScalar(1 - BALL.spinDecay * dt);
}
