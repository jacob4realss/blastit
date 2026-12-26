import { Vector3 } from 'three';
import { BALL, PHYSICS, SURFACE } from '../core/config';
import { stepFlight } from './aero';

export interface PlaneHit {
  x: number;
  y: number;
  time: number;
  /** False when the ball stopped or turned back before the plane. */
  reached: boolean;
}

const _p = new Vector3();
const _v = new Vector3();
const _w = new Vector3();
const _prev = new Vector3();

/** Integrate the flight (with simple grass bounces) until the ball centre reaches z = planeZ. */
export function flyToPlane(from: Vector3, vel: Vector3, spin: Vector3, planeZ: number, out: PlaneHit, bounce = true): PlaneHit {
  _p.copy(from);
  _v.copy(vel);
  _w.copy(spin);
  const dt = PHYSICS.dt;
  out.reached = false;
  for (let t = 0; t < 4; t += dt) {
    _prev.copy(_p);
    stepFlight(_p, _v, _w, dt);
    if (bounce && _p.y < BALL.radius && _v.y < 0) {
      _p.y = BALL.radius;
      _v.y = Math.abs(_v.y) < 0.35 ? 0 : -_v.y * SURFACE.grass.restitution;
    }
    if (_p.z <= planeZ) {
      const k = (_prev.z - planeZ) / Math.max(1e-6, _prev.z - _p.z);
      out.x = _prev.x + (_p.x - _prev.x) * k;
      out.y = _prev.y + (_p.y - _prev.y) * k;
      out.time = t + dt * k;
      out.reached = true;
      return out;
    }
    if (_v.z > -0.2) break;
  }
  out.x = _p.x;
  out.y = _p.y;
  out.time = Infinity;
  return out;
}

export interface LaunchSolution {
  velocity: Vector3;
  time: number;
  /** Residual miss distance at the target plane, metres. */
  error: number;
}

/**
 * Finds the launch direction that carries the ball through `target` at the given speed and spin.
 * Newton iteration on (yaw, pitch) using the real flight model, so gravity, drag and Magnus are all
 * accounted for. If the speed cannot reach the target the best attempt is returned with its error.
 */
export function solveLaunch(from: Vector3, target: Vector3, speed: number, spin: Vector3): LaunchSolution {
  const dx = target.x - from.x;
  const dz = from.z - target.z;
  let yaw = Math.atan2(dx, dz);
  const dist = Math.hypot(dx, dz);
  let pitch = Math.atan2(target.y - from.y, dist) + (0.5 * PHYSICS.gravity * dist) / (speed * speed);
  pitch = Math.min(pitch, 0.9);
  const v = new Vector3();
  const hit: PlaneHit = { x: 0, y: 0, time: 0, reached: false };
  const h2: PlaneHit = { x: 0, y: 0, time: 0, reached: false };
  const launch = (y: number, p: number) => v.set(Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)).multiplyScalar(speed);
  let best = { yaw, pitch, err: Infinity, time: 0 };
  for (let i = 0; i < 14; i++) {
    flyToPlane(from, launch(yaw, pitch), spin, target.z, hit, false);
    const ex = target.x - hit.x;
    const ey = target.y - hit.y;
    const err = hit.reached ? Math.hypot(ex, ey) : 1e3;
    if (err < best.err) best = { yaw, pitch, err, time: hit.time };
    if (err < 0.002) break;
    if (!hit.reached) {
      pitch += 0.08;
      continue;
    }
    const e = 1e-3;
    flyToPlane(from, launch(yaw + e, pitch), spin, target.z, h2, false);
    const a = (h2.x - hit.x) / e;
    const c = (h2.y - hit.y) / e;
    flyToPlane(from, launch(yaw, pitch + e), spin, target.z, h2, false);
    const b = (h2.x - hit.x) / e;
    const d = (h2.y - hit.y) / e;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-6) break;
    const limit = 0.25;
    yaw += Math.max(-limit, Math.min(limit, (ex * d - b * ey) / det));
    pitch += Math.max(-limit, Math.min(limit, (a * ey - c * ex) / det));
    pitch = Math.max(-0.12, Math.min(1.1, pitch));
  }
  return { velocity: launch(best.yaw, best.pitch).clone(), time: best.time, error: best.err };
}
