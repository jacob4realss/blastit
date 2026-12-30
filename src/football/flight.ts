import { Vector3 } from 'three';
import { BALL, PHYSICS, SURFACE } from '../core/config';
import { dragCoefficient, stepFlight } from '../physics/aero';
import { solveLaunch } from '../physics/trajectory';
import { PITCH } from './config';

const AIR = (0.5 * PHYSICS.airDensity * Math.PI * BALL.radius ** 2) / BALL.mass;

/** Opening speed and travel time of a ball along the ground that still has `arrive` m/s after `dist` metres. */
export function groundPass(dist: number, arrive: number): { speed: number; time: number } {
  let v = arrive;
  let time = 0;
  const step = 0.5;
  for (let d = 0; d < dist; d += step) {
    const a = BALL.rollingDecel + AIR * dragCoefficient(v) * v * v;
    const next = Math.sqrt(v * v + 2 * a * step);
    time += (2 * step) / (v + next);
    v = next;
  }
  return { speed: v, time };
}

const _p = new Vector3();
const _v = new Vector3();
const _w = new Vector3();

/** Fly until the ball comes down through `height`; returns distance along and to the right of the kick, and the time. */
function land(speed: number, angle: number, spin: Vector3, from: number, height: number): { along: number; side: number; time: number } {
  _p.set(0, from, 0);
  _v.set(0, Math.sin(angle), -Math.cos(angle)).multiplyScalar(speed);
  _w.copy(spin);
  const dt = 1 / 60;
  for (let t = 0; t < 6; t += dt) {
    stepFlight(_p, _v, _w, dt);
    if (_v.y < 0 && _p.y <= height) return { along: -_p.z, side: _p.x, time: t + dt };
  }
  return { along: -_p.z, side: _p.x, time: 6 };
}

/** A ball played through the air at a chosen loft so that it comes down at `target`. Spin is given as if kicked toward -z. */
export function solveLob(from: Vector3, target: Vector3, angle: number, spin: Vector3, maxSpeed: number): { velocity: Vector3; spin: Vector3; time: number } {
  const dx = target.x - from.x;
  const dz = target.z - from.z;
  const dist = Math.hypot(dx, dz);
  let lo = 4;
  let hi = maxSpeed;
  let hit = land(hi, angle, spin, from.y, target.y);
  if (hit.along > dist)
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      hit = land(mid, angle, spin, from.y, target.y);
      if (hit.along < dist) lo = mid;
      else hi = mid;
    }
  // Aim off for the curl.
  const yaw = Math.atan2(-dx, -dz) + Math.atan2(hit.side, Math.max(1, hit.along));
  const q = new Vector3(0, 1, 0);
  const velocity = new Vector3(0, Math.sin(angle), -Math.cos(angle)).multiplyScalar(hi).applyAxisAngle(q, yaw);
  return { velocity, spin: spin.clone().applyAxisAngle(q, yaw), time: hit.time };
}

/** A shot at a point in either goal. `spin` is as seen by someone shooting at the near goal. */
export function solveShot(from: Vector3, target: Vector3, speed: number, spin: Vector3): { velocity: Vector3; spin: Vector3; time: number } {
  const far = target.z > PITCH.length / 2;
  const turn = (v: Vector3) => (far ? new Vector3(-v.x, v.y, PITCH.length - v.z) : v.clone());
  const s = solveLaunch(turn(from), turn(target), speed, spin);
  const back = (v: Vector3) => (far ? new Vector3(-v.x, v.y, -v.z) : v);
  return { velocity: back(s.velocity), spin: back(spin.clone()), time: s.time };
}

export interface PathPoint {
  t: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}
export const PATH_STEP = 0.05;
const PATH_POINTS = 80;

/** Where a free ball is heading, as anyone who has watched football could judge it: flight, bounces, roll. */
export class BallPath {
  readonly points: PathPoint[] = Array.from({ length: PATH_POINTS }, () => ({ t: 0, x: 0, y: 0, z: 0, vx: 0, vz: 0 }));
  update(pos: Vector3, vel: Vector3, spin: Vector3): void {
    _p.copy(pos);
    _v.copy(vel);
    _w.copy(spin);
    const dt = PATH_STEP / 2;
    for (let i = 0; i < PATH_POINTS; i++) {
      const q = this.points[i]!;
      q.t = i * PATH_STEP;
      q.x = _p.x;
      q.y = _p.y;
      q.z = _p.z;
      q.vx = _v.x;
      q.vz = _v.z;
      for (let k = 0; k < 2; k++) {
        if (_p.y <= BALL.radius + 0.01 && Math.abs(_v.y) < 0.6) {
          const v = Math.hypot(_v.x, _v.z);
          const a = BALL.rollingDecel + AIR * dragCoefficient(v) * v * v;
          const f = v > 0 ? Math.max(0, 1 - (a * dt) / v) : 0;
          _v.set(_v.x * f, 0, _v.z * f);
          _p.addScaledVector(_v, dt).setY(BALL.radius);
          continue;
        }
        stepFlight(_p, _v, _w, dt);
        if (_p.y < BALL.radius && _v.y < 0) {
          _p.y = BALL.radius;
          _v.y *= -SURFACE.grass.restitution;
          _v.x *= 0.8;
          _v.z *= 0.8;
        }
      }
    }
  }
  at(t: number): PathPoint {
    return this.points[Math.min(PATH_POINTS - 1, Math.max(0, Math.round(t / PATH_STEP)))]!;
  }
}
