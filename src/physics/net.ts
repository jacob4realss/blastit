import { Vector3 } from 'three';
import { BALL, GOAL, NET, PHYSICS } from '../core/config';

const HARD_LIMIT = 1.1;
const IDLE_SUBSTEPS = 2;
/** The natural hang is the same for every net, so it is worked out once. */
let hung: Float32Array | null = null;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Goal net as a position-based cord simulation. One node per real knot (12 cm mesh), so the simulated
 * grid and the visible strands are the same thing. Top, back and side panels share their seam nodes.
 */
export class GoalNet {
  readonly count: number;
  readonly pos: Float32Array;
  readonly prev: Float32Array;
  readonly rest: Float32Array;
  /** Pairs of node indices; also used by the renderer to draw strands. */
  readonly cords: Uint16Array;
  /** Increments whenever node positions change, so consumers can skip uploads. */
  version = 0;
  asleep = false;
  /** Largest displacement from rest during the last step, metres. */
  maxDisplacement = 0;
  private readonly invMass: Float32Array;
  /** Outward panel normals; a knot in front of the ball must stay on its outer side. */
  private readonly normal: Float32Array;
  private readonly softNodes: number[] = [];
  private near: number[] = [];
  /** +1 when the ball is inside the goal, -1 when it hits the net from outside. */
  private side = 1;
  private readonly length: Float32Array;
  /** Diagonals of each mesh square, and every other knot along a cord. They resist distortion and sharp kinks. */
  private readonly weak: { a: Uint16Array; b: Uint16Array; rest: Float32Array; shear: number };
  private quiet = 0;
  private readonly settled: Float32Array;
  private readonly bp = new Vector3();
  private readonly bv = new Vector3();
  private readonly b0 = new Vector3();
  /** Sum of contact directions this substep: points from the ball into the net. */
  private readonly press = new Vector3();

  constructor() {
    const half = GOAL.width / 2;
    const nx = Math.round(GOAL.width / NET.cell);
    const nt = Math.round(GOAL.netDepthTop / NET.cell);
    const nb = Math.round(GOAL.height / NET.cell);
    const p: number[] = [];
    const w: number[] = [];
    const soft: number[] = [];
    const add = (x: number, y: number, z: number, fixed: boolean, isSoft = false) => {
      p.push(x, y, z);
      w.push(fixed ? 0 : 1 / NET.nodeMass);
      soft.push(isSoft ? 1 : 0);
      return w.length - 1;
    };
    const cords: number[] = [];
    const shear: number[] = [];
    const bend: number[] = [];
    const weave = (g: (number | undefined)[][]) =>
      g.forEach((row, j) =>
        row.forEach((n, i) => {
          const link = (list: number[], a?: number, b?: number) => a !== undefined && b !== undefined && a !== b && list.push(a, b);
          link(shear, n, g[j + 1]?.[i + 1]);
          link(shear, row[i + 1], g[j + 1]?.[i]);
          link(bend, n, row[i + 2]);
          link(bend, n, g[j + 2]?.[i]);
        }),
      );
    const sheet: number[][] = [];
    for (let j = 0; j <= nt + nb; j++) {
      const row: number[] = [];
      for (let i = 0; i <= nx; i++) {
        const x = -half + (GOAL.width * i) / nx;
        let y: number = GOAL.height;
        let z = 0;
        if (j <= nt) z = (-GOAL.netDepthTop * j) / nt;
        else {
          const k = (j - nt) / nb;
          y = GOAL.height * (1 - k);
          z = -(GOAL.netDepthTop + (GOAL.netDepthBottom - GOAL.netDepthTop) * k);
        }
        const corner = j === nt && (i === 0 || i === nx);
        row.push(add(x, y, z, j === 0 || j === nt + nb || corner, j === nt));
      }
      sheet.push(row);
    }
    for (let j = 0; j <= nt + nb; j++)
      for (let i = 0; i <= nx; i++) {
        if (i < nx) cords.push(sheet[j]![i]!, sheet[j]![i + 1]!);
        if (j < nt + nb) cords.push(sheet[j]![i]!, sheet[j + 1]![i]!);
      }
    weave(sheet);
    for (const side of [0, nx]) {
      const x = side === 0 ? -half : half;
      const grid: number[][] = [];
      for (let a = 0; a <= nt; a++) {
        const col: number[] = [];
        for (let b = 0; b <= nb; b++) {
          if (b === 0) col.push(sheet[a]![side]!);
          else if (a === nt) col.push(sheet[nt + b]![side]!);
          else {
            const depth = GOAL.netDepthTop + ((GOAL.netDepthBottom - GOAL.netDepthTop) * b) / nb;
            col.push(add(x, GOAL.height * (1 - b / nb), (-depth * a) / nt, a === 0 || b === nb));
          }
        }
        grid.push(col);
      }
      weave(grid);
      for (let a = 0; a <= nt; a++)
        for (let b = 0; b <= nb; b++) {
          if (a < nt && b > 0) cords.push(grid[a]![b]!, grid[a + 1]![b]!);
          if (b < nb && a < nt) cords.push(grid[a]![b]!, grid[a]![b + 1]!);
        }
    }
    this.count = w.length;
    this.pos = new Float32Array(p);
    this.prev = new Float32Array(p);
    this.rest = new Float32Array(p);
    this.invMass = new Float32Array(w);
    soft.forEach((v, n) => v && w[n] !== 0 && this.softNodes.push(n));
    this.normal = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      const depth = GOAL.netDepthTop + (GOAL.netDepthBottom - GOAL.netDepthTop) * (1 - p[i + 1]! / GOAL.height);
      const nxv = Math.abs(p[i]!) > half - 1e-6 ? Math.sign(p[i]!) : 0;
      const nyv = p[i + 1]! > GOAL.height - 1e-6 ? 1 : 0;
      const nzv = p[i + 2]! < -depth + 1e-6 ? -1 : 0;
      const l = Math.hypot(nxv, nyv, nzv) || 1;
      this.normal.set([nxv / l, nyv / l, nzv / l], i);
    }
    this.cords = new Uint16Array(cords);
    this.length = new Float32Array(cords.length / 2);
    for (let c = 0; c < this.length.length; c++) {
      const i = cords[c * 2]! * 3;
      const j = cords[c * 2 + 1]! * 3;
      this.length[c] = Math.hypot(p[i]! - p[j]!, p[i + 1]! - p[j + 1]!, p[i + 2]! - p[j + 2]!) * NET.slack;
    }
    const weak = [...shear, ...bend];
    const far = weak.length / 2;
    this.weak = { a: new Uint16Array(far), b: new Uint16Array(far), rest: new Float32Array(far), shear: shear.length / 2 };
    for (let c = 0; c < far; c++) {
      const i = (this.weak.a[c] = weak[c * 2]!) * 3;
      const j = (this.weak.b[c] = weak[c * 2 + 1]!) * 3;
      this.weak.rest[c] = Math.hypot(p[i]! - p[j]!, p[i + 1]! - p[j + 1]!, p[i + 2]! - p[j + 2]!);
    }
    // Let gravity form the natural sag once, then treat that as the resting shape.
    // Same step and sweeps as when it hangs undisturbed in play, or it would shift the moment it woke.
    if (!hung) {
      for (let i = 0; i < 1050; i++) this.substep(PHYSICS.dt / IDLE_SUBSTEPS, false, NET.iterations, i < 900 ? 3 : 8);
      hung = this.pos.slice();
    }
    this.pos.set(hung);
    this.prev.set(hung);
    this.settled = hung;
    this.asleep = true;
  }

  /** The natural hang of the undisturbed net. */
  get resting(): Float32Array {
    return this.settled;
  }

  reset(): void {
    this.pos.set(this.settled);
    this.prev.set(this.settled);
    this.asleep = true;
    this.quiet = 0;
    this.version++;
  }

  /**
   * Advance the net by one tick. `ballPos`/`ballVel` describe the ball after the rigid-body step and are
   * modified in place when it presses against the cords. Returns the impulse magnitude on the ball (N s).
   */
  step(dt: number, ballPos: Vector3, ballVel: Vector3): number {
    const near = ballPos.z < 0.35 && ballPos.z > -3.6 && Math.abs(ballPos.x) < 4.8 && ballPos.y < 3.6;
    const speed = ballVel.length();
    if (near && speed > 0.05) this.asleep = false;
    if (this.asleep) return 0;
    let impulse = 0;
    if (near) {
      this.gather(ballPos, speed * dt + 0.3);
      const n = this.near.length > 0 && speed > 3 ? NET.contactSubsteps : IDLE_SUBSTEPS;
      const h = dt / n;
      this.bv.copy(ballVel);
      this.bp.copy(ballPos).addScaledVector(ballVel, -dt);
      this.bp.y = Math.max(this.bp.y, BALL.radius);
      // The side is settled at the goal mouth: once in the net, the ball may be well beyond the resting panels.
      if (this.bp.z > -0.02) this.side = Math.abs(this.bp.x) < GOAL.width / 2 && this.bp.y < GOAL.height ? 1 : -1;
      let touched = false;
      for (let s = 0; s < n; s++) {
        this.b0.copy(this.bp);
        this.press.set(0, 0, 0);
        this.bp.addScaledVector(this.bv, h);
        let pressed = this.substep(h, true, NET.iterations);
        if (this.side > 0 && this.hardStop()) pressed = true;
        if (!pressed) continue;
        touched = true;
        this.bp.y = Math.max(this.bp.y, BALL.radius);
        this.press.normalize();
        const into = this.bv.dot(this.press);
        const entry = Math.hypot(this.bv.x, this.bv.z);
        this.bv.subVectors(this.bp, this.b0).divideScalar(h);
        let after = this.bv.dot(this.press);
        this.bv.addScaledVector(this.press, -after);
        // A net only absorbs energy, and gives back very little of it on the recoil.
        after = Math.max(-Math.abs(into), Math.min(Math.abs(into), after));
        if (after < 0) after *= Math.max(0, 1 - 40 * h);
        else after = Math.max(0, after - NET.friction * h);
        this.bv.multiplyScalar(Math.max(0, 1 - 4 * h)).addScaledVector(this.press, after);
        const flat = Math.hypot(this.bv.x, this.bv.z);
        if (flat > entry) {
          this.bv.x *= entry / flat;
          this.bv.z *= entry / flat;
        }
      }
      if (touched) {
        impulse = this.b0.subVectors(ballVel, this.bv).length() * BALL.mass;
        ballVel.copy(this.bv);
        ballPos.copy(this.bp);
      }
    } else for (let s = 0; s < IDLE_SUBSTEPS; s++) this.substep(dt / IDLE_SUBSTEPS, false, NET.iterations);
    this.trackMotion(dt);
    this.version++;
    return impulse;
  }

  /** Shear holds the squares roughly square; bending keeps cords from folding back on themselves. */
  private holdShape(): void {
    const { pos, invMass } = this;
    const { a, b, rest, shear } = this.weak;
    for (let c = 0; c < rest.length; c++) {
      const i = a[c]! * 3;
      const j = b[c]! * 3;
      const wa = invMass[a[c]!]!;
      const wb = invMass[b[c]!]!;
      if (wa + wb === 0) continue;
      const dx = pos[j]! - pos[i]!;
      const dy = pos[j + 1]! - pos[i + 1]!;
      const dz = pos[j + 2]! - pos[i + 2]!;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const L = rest[c]!;
      // Loose twine gives freely within a range and only then pushes back.
      const want = c < shear ? Math.max(L * NET.shearMin, Math.min(L * NET.shearMax, d)) : Math.max(L * NET.bendMin, d);
      if (want === d || d < 1e-6) continue;
      const s = ((d - want) / d / (wa + wb)) * NET.shapeStiffness;
      pos[i] = pos[i]! + dx * s * wa;
      pos[i + 1] = pos[i + 1]! + dy * s * wa;
      pos[i + 2] = pos[i + 2]! + dz * s * wa;
      pos[j] = pos[j]! - dx * s * wb;
      pos[j + 1] = pos[j + 1]! - dy * s * wb;
      pos[j + 2] = pos[j + 2]! - dz * s * wb;
    }
  }

  private substep(h: number, withBall: boolean, iterations: number, damping: number = NET.damping): boolean {
    const { pos, prev, invMass, rest, count } = this;
    const keep = Math.max(0, 1 - damping * h);
    const g = PHYSICS.gravity * h * h;
    for (let n = 0, i = 0; n < count; n++, i += 3) {
      if (invMass[n] === 0) continue;
      const x = pos[i]!;
      const y = pos[i + 1]!;
      const z = pos[i + 2]!;
      pos[i] = x + (x - prev[i]!) * keep;
      pos[i + 1] = Math.max(NET.cordRadius, y + (y - prev[i + 1]!) * keep - g);
      pos[i + 2] = z + (z - prev[i + 2]!) * keep;
      prev[i] = x;
      prev[i + 1] = y;
      prev[i + 2] = z;
    }
    let touched = false;
    this.holdShape();
    const { cords, length } = this;
    const m = length.length;
    // The ball meets the cords after each constraint sweep, so cord tension decelerates it.
    for (let it = 0; it < iterations; it++) {
      if (withBall && this.collideBall()) touched = true;
      for (let k = 0; k < m; k++) {
        // Alternate sweep direction to avoid a directional bias in the solve.
        const c = it & 1 ? m - 1 - k : k;
        const a = cords[c * 2]!;
        const b = cords[c * 2 + 1]!;
        const wa = invMass[a]!;
        const wb = invMass[b]!;
        const w = wa + wb;
        if (w === 0) continue;
        const i = a * 3;
        const j = b * 3;
        const dx = pos[j]! - pos[i]!;
        const dy = pos[j + 1]! - pos[i + 1]!;
        const dz = pos[j + 2]! - pos[i + 2]!;
        const d2 = dx * dx + dy * dy + dz * dz;
        const L = length[c]!;
        if (d2 <= L * L) continue; // Cords pull, they never push.
        const d = Math.sqrt(d2);
        const s = ((d - L) / d / w) * NET.stiffness;
        pos[i] = pos[i]! + dx * s * wa;
        pos[i + 1] = pos[i + 1]! + dy * s * wa;
        pos[i + 2] = pos[i + 2]! + dz * s * wa;
        pos[j] = pos[j]! - dx * s * wb;
        pos[j + 1] = pos[j + 1]! - dy * s * wb;
        pos[j + 2] = pos[j + 2]! - dz * s * wb;
      }
      // The rear top edge hangs from the stanchions on elastic ties.
      for (const n of this.softNodes) for (let i = n * 3; i < n * 3 + 3; i++) pos[i] = pos[i]! + (rest[i]! - pos[i]!) * 0.06;
    }
    // Twine lying against a ball at rest drags on it and lies still instead of chattering.
    if (withBall && this.bv.lengthSq() < 0.25) {
      for (const n of this.near) {
        if (invMass[n] === 0) continue;
        for (let i = n * 3; i < n * 3 + 3; i++) prev[i] = prev[i]! + (pos[i]! - prev[i]!) * 0.7;
      }
    }
    return touched;
  }

  /**
   * How far the net can bulge. Mid-panel it gives a lot; next to the frame and where it is pegged to the
   * ground it gives nothing, so a ball sliding down a stretched panel is gathered in, not let out below.
   */
  private hardStop(): boolean {
    const { bp } = this;
    if (bp.z > -BALL.radius) return false;
    const low = smooth((bp.y - BALL.radius) / 0.9);
    const front = smooth(-bp.z / 0.8);
    const give = (deep: number, k: number) => -BALL.radius * 0.7 + (deep + BALL.radius * 0.7) * k;
    const xMax = GOAL.width / 2 + give(0.6, Math.min(low, front));
    const depth = GOAL.netDepthTop + (GOAL.netDepthBottom - GOAL.netDepthTop) * (1 - Math.min(1, bp.y / GOAL.height));
    const x = Math.max(-xMax, Math.min(xMax, bp.x));
    const y = Math.min(GOAL.height + give(0.55, front), bp.y);
    const z = Math.max(-depth - give(0.85, low), bp.z);
    if (x === bp.x && y === bp.y && z === bp.z) return false;
    this.press.set(bp.x - x, bp.y - y, bp.z - z);
    bp.set(x, y, z);
    return true;
  }

  private collideBall(): boolean {
    const { pos, invMass, bp, normal, side } = this;
    const R = BALL.radius + NET.cordRadius;
    const wb = NET.yield / BALL.mass;
    let hit = false;
    for (const n of this.near) {
      const i = n * 3;
      const dx = pos[i]! - bp.x;
      const dy = pos[i + 1]! - bp.y;
      const dz = pos[i + 2]! - bp.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= R * R) continue;
      const wn = invMass[n]!;
      const nx = normal[i]! * side;
      const ny = normal[i + 1]! * side;
      const nz = normal[i + 2]! * side;
      const along = dx * nx + dy * ny + dz * nz;
      let ux: number, uy: number, uz: number, depth: number;
      if (along < R * 0.4) {
        // The knot is being pushed aside or has slipped behind the ball: carry it back over the leading
        // face, so cords cannot part and let the ball through.
        depth = -along + Math.sqrt(along * along + R * R - d2);
        ux = nx;
        uy = ny;
        uz = nz;
      } else {
        const d = Math.sqrt(d2);
        depth = R - d;
        ux = dx / d;
        uy = dy / d;
        uz = dz / d;
      }
      this.press.x += nx;
      this.press.y += ny;
      this.press.z += nz;
      const s = depth / (wn + wb);
      pos[i] = pos[i]! + ux * s * wn;
      pos[i + 1] = pos[i + 1]! + uy * s * wn;
      pos[i + 2] = pos[i + 2]! + uz * s * wn;
      // The mesh pockets the ball sideways, but barely supports it from below: it drops down the net.
      bp.x -= ux * s * wb;
      bp.y -= (uy < 0 && ny < 0.5 ? uy * 0.1 : uy) * s * wb;
      bp.z -= uz * s * wb;
      hit = true;
    }
    return hit;
  }

  /** Broad phase: knots the ball could reach this tick. */
  private gather(p: Vector3, reach: number): void {
    const { pos, count } = this;
    this.near.length = 0;
    for (let n = 0, i = 0; n < count; n++, i += 3) {
      if (Math.abs(pos[i]! - p.x) < reach && Math.abs(pos[i + 1]! - p.y) < reach && Math.abs(pos[i + 2]! - p.z) < reach) this.near.push(n);
    }
  }

  private trackMotion(dt: number): void {
    const { pos, prev, settled, count } = this;
    let v2 = 0;
    let d2 = 0;
    for (let i = 0; i < count * 3; i += 3) {
      const a = pos[i]! - prev[i]!;
      const b = pos[i + 1]! - prev[i + 1]!;
      const c = pos[i + 2]! - prev[i + 2]!;
      v2 = Math.max(v2, a * a + b * b + c * c);
      const dx = pos[i]! - settled[i]!;
      const dy = pos[i + 1]! - settled[i + 1]!;
      const dz = pos[i + 2]! - settled[i + 2]!;
      const q = dx * dx + dy * dy + dz * dz;
      d2 = Math.max(d2, q);
      if (q > HARD_LIMIT * HARD_LIMIT) {
        // A knot can never travel further than the cord allows; guards against solver blow-ups.
        const k = HARD_LIMIT / Math.sqrt(q);
        pos[i] = settled[i]! + dx * k;
        pos[i + 1] = settled[i + 1]! + dy * k;
        pos[i + 2] = settled[i + 2]! + dz * k;
      }
    }
    this.maxDisplacement = Math.sqrt(d2);
    this.quiet = (Math.sqrt(v2) * IDLE_SUBSTEPS) / dt < NET.sleepSpeed * 2 ? this.quiet + dt : 0;
    if (this.quiet > 0.6) this.asleep = true;
  }
}
