import { type PerspectiveCamera, Vector3 } from 'three';
import { clamp, damp, lerp } from '../utils/math';

export const VIEWS = ['broadcast', 'tactical', 'dynamic', 'endToEnd', 'player'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_LABEL: Record<View, string> = { broadcast: 'Broadcast', tactical: 'Tactical', dynamic: 'Dynamic', endToEnd: 'End to end', player: 'Player' };
export type ReplayView = 'main' | 'behind' | 'low' | 'scorer';
export const REPLAY_VIEWS: ReplayView[] = ['main', 'behind', 'low', 'scorer'];

export type Scene =
  | { kind: 'play'; view: View }
  | { kind: 'setPiece'; view: View; x: number; z: number; yaw: number; low: boolean; /** Goal line of the area a corner goes into. */ box?: number }
  | { kind: 'intro'; t: number }
  | { kind: 'teams'; t: number }
  | { kind: 'person'; head: Vector3; yaw: number }
  | { kind: 'replay'; view: ReplayView; goalZ: number; head: Vector3 };

/** Height 15..24 m, distance 22..38 m, field of view 35..55 degrees. */
const VIEW: Record<View, { height: number; back: number; fov: number; lead: number }> = {
  broadcast: { height: 15.5, back: 28, fov: 35, lead: 0.7 },
  tactical: { height: 24, back: 38, fov: 48, lead: 0.4 },
  dynamic: { height: 15, back: 25, fov: 38, lead: 1 },
  endToEnd: { height: 15, back: 24, fov: 46, lead: 0.5 },
  player: { height: 15, back: 22, fov: 35, lead: 0.5 },
};

/** The match camera: follows play like an operator on the gantry, cutting only when the scene changes. */
export class Broadcast {
  private readonly pos = new Vector3(40, 18, 52);
  private readonly look = new Vector3(0, 0, 52);
  private fov = 40;
  private key = '';
  /** 0.8 close to 1.25 wide. */
  zoom = 1;
  height = 1;
  /** Directions on the grass that match right and up on the picture. */
  readonly right = { x: 0, z: -1 };
  readonly up = { x: -1, z: 0 };

  constructor(private readonly camera: PerspectiveCamera) {}

  cut(): void {
    this.key = '';
  }

  update(dt: number, s: Scene, ball: Vector3, vel: Vector3, attack: number, player: { x: number; z: number } | null): void {
    const p = _p;
    const l = _l;
    let fov = 40;
    let rate = 3.2;
    // One shot runs on until the kind of picture changes or somebody calls for a cut.
    const field = s.kind === 'play' || s.kind === 'setPiece';
    const low = s.kind === 'setPiece' && s.low;
    const key = low ? 'low' : field ? s.view + (s.view === 'endToEnd' ? attack : '') : s.kind === 'replay' ? s.kind + s.view : s.kind;
    const cut = key !== this.key;
    this.key = key;
    switch (s.kind) {
      case 'play':
      case 'setPiece': {
        const v = VIEW[s.view];
        const back = clamp(v.back * this.zoom, 22, 38);
        const height = clamp(v.height * this.height, 15, 24);
        fov = clamp(v.fov * lerp(1, this.zoom, 0.4), 35, 55);
        // Look a little ahead of the ball, more when it travels fast.
        const lz = clamp(vel.z * 0.42 * v.lead, -9, 9);
        const lx = clamp(vel.x * 0.2 * v.lead, -4, 4);
        let tx = ball.x + lx;
        let tz = ball.z + lz;
        if (s.view === 'player' && player) {
          tx = lerp(player.x, tx, 0.35);
          tz = lerp(player.z, tz, 0.35);
        }
        if (s.view === 'endToEnd') {
          l.set(clamp(tx * 0.75, -22, 22), 0.6, tz + attack * 8);
          p.set(l.x * 0.8, height, tz - attack * back);
        } else {
          l.set(clamp(tx * 0.72 - 1.5, -21, 16), 0.4, clamp(tz, 13, 92));
          p.set(l.x + back, height, l.z + (l.z - 52.5) * -0.05);
        }
        if (low && s.kind === 'setPiece') {
          // Behind the ball for a direct free kick.
          p.set(s.x - Math.sin(s.yaw) * 9.5 + Math.cos(s.yaw) * 1.4, 3.1, s.z - Math.cos(s.yaw) * 9.5 - Math.sin(s.yaw) * 1.4);
          l.set(s.x + Math.sin(s.yaw) * 14, 0.7, s.z + Math.cos(s.yaw) * 14);
          fov = 40;
        }
        if (s.kind === 'setPiece' && s.box !== undefined && s.view !== 'endToEnd') {
          // A corner: the taker at one edge of the picture, the goalmouth in the middle of it.
          const side = Math.sign(s.box - 52.5);
          l.set(s.x * 0.36, 0.5, s.box - side * 9);
          p.set(l.x * 0.4 + 27, 13.5, s.box - side * 17);
          fov = 44;
        }
        rate = s.view === 'dynamic' ? 4.2 : 3;
        break;
      }
      case 'intro': {
        const k = Math.min(1, s.t / 3.2);
        p.set(52 - 24 * k, 26 - 12 * k, 108 - 46 * k);
        l.set(0, 4 - 3 * k, 50);
        fov = 50;
        rate = 20;
        break;
      }
      case 'teams':
        p.set(9, 1.7, 52.5 + 7 - s.t * 2.2);
        l.set(-3, 1.2, 52.5 - s.t * 0.7);
        fov = 42;
        rate = 20;
        break;
      case 'person':
        p.set(s.head.x + Math.sin(s.yaw) * 5.2, Math.max(1.1, s.head.y * 0.8), s.head.z + Math.cos(s.yaw) * 5.2);
        l.copy(s.head).setY(Math.max(0.5, s.head.y * 0.62));
        fov = 34;
        rate = 6;
        break;
      case 'replay': {
        const side = Math.sign(s.goalZ - 52.5);
        if (s.view === 'main') {
          p.set(30, 11, clamp(ball.z - side * 4, 10, 95));
          l.set(ball.x * 0.8, Math.max(0.6, ball.y * 0.6), ball.z);
          fov = 30;
        } else if (s.view === 'behind') {
          p.set(ball.x > 0 ? -2.4 : 2.4, 2, s.goalZ + side * 4.6);
          l.set(ball.x * 0.8, Math.max(0.6, ball.y * 0.6), clamp(ball.z, s.goalZ - 24, s.goalZ + 24));
          fov = 46;
        } else if (s.view === 'low') {
          p.set(ball.x + 6.5, 0.9, ball.z - side * 4.5);
          l.set(ball.x, Math.max(0.7, ball.y), ball.z + side * 1.5);
          fov = 40;
          rate = 7;
        } else {
          p.set(s.head.x + 3.6, 1.3, s.head.z + side * 3.4);
          l.copy(s.head).setY(1);
          fov = 38;
          rate = 7;
        }
        break;
      }
    }
    const k = cut ? 1 : damp(rate, dt);
    this.pos.lerp(p, k);
    this.look.lerp(l, k);
    this.fov += (fov - this.fov) * k;
    const c = this.camera;
    c.position.copy(this.pos);
    c.lookAt(this.look);
    // Upright phones see less of the width, so they open up a little, though not all the way.
    const narrow = Math.max(1, 1.25 / c.aspect);
    const wide = Math.min(62, (Math.atan(Math.tan((this.fov * Math.PI) / 360) * narrow) * 360) / Math.PI);
    if (Math.abs(c.fov - wide) > 0.01) {
      c.fov = wide;
      c.updateProjectionMatrix();
    }
    const fx = this.look.x - this.pos.x;
    const fz = this.look.z - this.pos.z;
    const n = Math.hypot(fx, fz) || 1;
    this.up.x = fx / n;
    this.up.z = fz / n;
    this.right.x = -fz / n;
    this.right.z = fx / n;
  }

  get focus(): number {
    return this.pos.distanceTo(this.look);
  }
}
const _p = new Vector3();
const _l = new Vector3();
