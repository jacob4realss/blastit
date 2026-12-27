import { type Mesh, Vector3 } from 'three';
import type { GroundContact } from '../gameplay/penalty';
import type { TurfMap } from '../stadium/turfMap';
import { clamp } from '../utils/math';
import { environment } from './environment';
import { Particles } from './particles';
import type { Quality } from './quality';
import { Shards } from './shards';

export interface BallContact {
  kind: string;
  position: Vector3;
  strength: number;
}
interface Logged {
  t: number;
  run: () => void;
}

/**
 * Turns contacts reported by the simulation into marks on the turf, flying grass and water. Nothing here
 * is on a timer: if no boot touched the ground, no ground flies up. Contacts are remembered for the
 * replay, which throws the loose things again but does not damage the pitch twice.
 */
export class Effects {
  readonly particles: Particles;
  readonly shards: Shards;
  private log: Logged[] = [];
  private shown = 0;
  private replaying = false;

  constructor(
    q: Quality,
    private readonly turf: TurfMap,
    private readonly ripple: (x: number, z: number, strength: number) => void,
  ) {
    this.particles = new Particles(q.particles);
    this.shards = new Shards(q.shards);
  }

  get meshes(): Mesh[] {
    return [this.particles.mesh];
  }

  newPenalty(): void {
    this.log = [];
    this.shards.mark();
  }
  newMatch(): void {
    this.newPenalty();
    this.particles.clear();
    this.shards.clear();
    this.turf.reset();
  }

  ground(c: GroundContact, t: number): void {
    const { turf } = this;
    const s = c.strength;
    switch (c.kind) {
      case 'step':
        turf.flatten(c.x, c.z, 0.05, 0.13, c.yaw, 0.35 + 0.5 * s);
        if (s >= 0.4) turf.mark('scrape', c.x, c.z, 0.045, 0.1, c.yaw, 0.12);
        break;
      case 'plant':
        turf.flatten(c.x, c.z, 0.065, 0.17, c.yaw, 0.95);
        turf.mark('scrape', c.x, c.z, 0.05, 0.15, c.yaw, 0.5);
        turf.mark('soil', c.x, c.z, 0.05, 0.07, c.yaw, 0.22);
        break;
      case 'boot':
        turf.flatten(c.x + Math.sin(c.yaw) * 0.12, c.z + Math.cos(c.yaw) * 0.12, 0.07, 0.24, c.yaw, 0.5 + 0.5 * s);
        turf.mark('scrape', c.x, c.z, 0.045, 0.1 + 0.12 * s, c.yaw, 0.25 + 0.5 * s);
        if (s > 0.35) turf.mark('divot', c.x, c.z, 0.035 + 0.03 * s, 0.05 + 0.06 * s, c.yaw, 0.35 + 0.65 * s);
        break;
      case 'push':
        turf.flatten(c.x, c.z, 0.08, 0.17, c.yaw, 0.9);
        turf.mark('scrape', c.x, c.z, 0.06, 0.14, c.yaw, 0.3 + 0.5 * s);
        turf.mark('soil', c.x, c.z, 0.06, 0.08, c.yaw, 0.35 * s);
        break;
      case 'land':
        turf.flatten(c.x, c.z, 0.26, 0.42, c.yaw, 0.95);
        turf.mark('clump', c.x, c.z, 0.2, 0.32, c.yaw, 0.35);
        break;
      case 'slide':
        turf.flatten(c.x, c.z, 0.2, 0.24, c.yaw, 0.9);
        turf.mark('scrape', c.x, c.z, 0.16, 0.16, c.yaw, 0.10 + 0.12 * s);
        break;
    }
    this.play(t, () => this.throwGround(c));
  }

  ball(c: BallContact, t: number): void {
    const p = c.position.clone();
    const s = clamp(c.strength / 14, 0, 1);
    if (c.kind === 'ground' && c.strength > 0.8) this.turf.flatten(p.x, p.z, 0.07, 0.07, 0, 0.35 + 0.6 * s);
    this.play(t, () => {
      const wet = environment.u.uWet.value;
      if (c.kind === 'ground') {
        if (s > 0.12) this.particles.emit({ kind: 'grass', count: 2 + 8 * s, at: { x: p.x, y: 0.01, z: p.z }, vx: 0, vy: 0.7 + s, vz: 0, spread: 0.7, size: 0.011, patch: 0.05, life: 2 });
        if (wet > 0) {
          this.ripple(p.x, p.z, 0.4 + s);
          this.spray(p.x, 0.02, p.z, 0, 0.8 + 1.4 * s, 0, 8 + 26 * s, wet);
        }
      } else if (wet > 0 && c.strength > 1.5) this.spray(p.x, p.y, p.z, 0, 0.2, 0.4, 10 + 30 * s, wet, 1.6);
    });
  }

  /** Water leaves a wet ball when it is struck. */
  strike(at: Vector3, speed: number, t: number): void {
    const p = at.clone();
    this.play(t, () => {
      const wet = environment.u.uWet.value;
      if (wet > 0) this.spray(p.x, p.y, p.z, 0, 1.2, -speed * 0.12, 46, wet, 2.4);
    });
  }

  private throwGround(c: GroundContact): void {
    const { particles } = this;
    const wet = environment.u.uWet.value;
    const s = c.strength;
    const at = { x: c.x, y: 0.012, z: c.z };
    // Wet ground holds together: fewer crumbs, more water.
    const loose = 1 - 0.45 * wet;
    const grass = (count: number, k: number, up: number, spread: number, patch: number) => particles.emit({ kind: 'grass', count, at, vx: c.vx * k, vy: up, vz: c.vz * k, spread, size: 0.0125, patch, life: 3.2 });
    const soil = (count: number, k: number, up: number, spread: number, patch: number) => particles.emit({ kind: 'soil', count: count * loose, at, vx: c.vx * k, vy: up, vz: c.vz * k, spread, size: 0.0042, patch, life: 4 });
    switch (c.kind) {
      case 'step':
        if (s >= 0.4) {
          grass(3, -0.12, 0.7, 0.5, 0.05);
          soil(2, -0.15, 0.8, 0.5, 0.04);
        }
        break;
      case 'plant':
        grass(12, 0.2, 1.1, 0.9, 0.06);
        soil(10, 0.22, 1.1, 0.8, 0.05);
        break;
      case 'boot':
        grass(34 * s, 0.16, 1.9 * (0.4 + s), 1.2, 0.05);
        soil(30 * s, 0.17, 1.8 * (0.4 + s), 1.0, 0.045);
        if (s > 0.35) this.shards.burst(c.x, c.z, 0.026 + 0.026 * s, c.vx * 0.13, 1.1 + 1.6 * s, c.vz * 0.13, s);
        break;
      case 'push':
        grass(20 * s, 0.3, 1.2, 0.8, 0.07);
        soil(16 * s, 0.32, 1.1, 0.7, 0.06);
        if (s > 0.6) this.shards.burst(c.x, c.z, 0.028, c.vx * 0.25, 0.9 + s, 0.2, s * 0.6);
        break;
      case 'land':
        grass(18 * s, 0.25, 0.7, 0.9, 0.3);
        soil(6 * s, 0.25, 0.6, 0.7, 0.25);
        break;
      case 'slide':
        grass(3 * s, 0.4, 0.5, 0.5, 0.2);
        break;
    }
    if (wet <= 0) return;
    this.ripple(c.x, c.z, 0.3 + s);
    const big = c.kind === 'land' ? 90 : c.kind === 'slide' ? 24 : c.kind === 'boot' || c.kind === 'plant' ? 34 : 10;
    this.spray(c.x, 0.02, c.z, c.vx * 0.3, 0.8 + 1.2 * s, c.vz * 0.3, big * (0.3 + s), wet, c.kind === 'land' ? 1.7 : 1);
    if (c.kind === 'land') particles.emit({ kind: 'mist', count: 10 * wet, at: { x: c.x, y: 0.12, z: c.z }, vx: c.vx * 0.2, vy: 0.35, vz: 0, spread: 0.5, size: 0.16, patch: 0.3, life: 1.1 });
  }

  private spray(x: number, y: number, z: number, vx: number, vy: number, vz: number, count: number, wet: number, spread = 1): void {
    this.particles.emit({ kind: 'drop', count: count * wet, at: { x, y, z }, vx, vy, vz, spread, size: 0.0036, patch: 0.06, life: 1.1 });
  }

  private play(t: number, run: () => void): void {
    this.log.push({ t, run });
    run();
  }

  /** `t` is the moment on screen, which in a replay runs over the recorded past. */
  update(dt: number, t: number, replaying: boolean): void {
    if (replaying && (!this.replaying || t < this.shown)) {
      this.particles.clear();
      this.shards.rewind();
    } else if (replaying) for (const e of this.log) if (e.t > this.shown && e.t <= t) e.run();
    this.replaying = replaying;
    this.shown = t;
    this.particles.update(dt);
    this.shards.update(dt);
  }

  dispose(): void {
    this.particles.dispose();
    this.shards.dispose();
  }
}
