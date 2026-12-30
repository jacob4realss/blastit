import { clamp } from '../utils/math';
import { PITCH } from './config';
import type { Side } from './footballer';
import type { FootballMatch } from './match';

const NX = 14;
const NZ = 21;
const DX = (PITCH.halfWidth * 2) / NX;
const DZ = PITCH.length / NZ;

/**
 * Who would be first to every part of the pitch, worked out several times a second from where everybody is and how they are
 * moving. Players without the ball look for places their side would win; the carrier looks for team-mates standing in one.
 */
export class Space {
  /** 0..1 per cell: how surely side 0 gets there first. */
  private readonly own = new Float32Array(NX * NZ);
  private readonly best = [new Float32Array(NX * NZ), new Float32Array(NX * NZ)] as const;

  constructor(private readonly m: FootballMatch) {}

  update(): void {
    for (const side of [0, 1] as const) {
      const t = this.best[side];
      t.fill(9);
      for (const p of this.m.teams[side]) {
        if (p.out) continue;
        const x = p.x + p.vx * 0.35;
        const z = p.z + p.vz * 0.35;
        const pace = 0.9 * p.top;
        const late = p.down ? 1.1 : 0.2;
        for (let j = 0, k = 0; j < NZ; j++) {
          const dz = (j + 0.5) * DZ - z;
          for (let i = 0; i < NX; i++, k++) {
            const dx = (i + 0.5) * DX - PITCH.halfWidth - x;
            const s = late + Math.sqrt(dx * dx + dz * dz) / pace;
            if (s < t[k]!) t[k] = s;
          }
        }
      }
    }
    const [a, b] = this.best;
    for (let k = 0; k < this.own.length; k++) this.own[k] = 1 / (1 + Math.exp((a[k]! - b[k]!) * 3.2));
  }

  /** 0..1 at a point, seen by a side. */
  at(side: Side, x: number, z: number): number {
    const u = clamp((x + PITCH.halfWidth) / DX - 0.5, 0, NX - 1);
    const v = clamp(z / DZ - 0.5, 0, NZ - 1);
    const i = Math.min(NX - 2, Math.floor(u));
    const j = Math.min(NZ - 2, Math.floor(v));
    const f = u - i;
    const g = v - j;
    const o = this.own;
    const k = j * NX + i;
    const c = (o[k]! * (1 - f) + o[k + 1]! * f) * (1 - g) + (o[k + NX]! * (1 - f) + o[k + NX + 1]! * f) * g;
    return side === 0 ? c : 1 - c;
  }

  /** The most promising cells within reach of a place, best first. */
  pick(side: Side, x: number, z: number, rx: number, rz: number, worth: (x: number, z: number) => number, n = 3): { x: number; z: number; v: number }[] {
    const out: { x: number; z: number; v: number }[] = [];
    for (let j = 0; j < NZ; j++) {
      const cz = (j + 0.5) * DZ;
      if (Math.abs(cz - z) > rz) continue;
      for (let i = 0; i < NX; i++) {
        const cx = (i + 0.5) * DX - PITCH.halfWidth;
        if (Math.abs(cx - x) > rx) continue;
        const c = this.own[j * NX + i]!;
        const v = (side === 0 ? c : 1 - c) * worth(cx, cz);
        if (out.length === n && v <= out[n - 1]!.v) continue;
        if (out.length === n) out.pop();
        out.push({ x: cx, z: cz, v });
        out.sort((p, q) => q.v - p.v);
      }
    }
    return out;
  }
}
