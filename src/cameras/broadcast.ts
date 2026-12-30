import { type PerspectiveCamera, Vector3 } from 'three';
import { clamp, damp, Follow, lerp, ramp } from '../utils/math';

export const VIEWS = ['broadcast', 'close', 'tactical', 'endToEnd', 'player'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_LABEL: Record<View, string> = { broadcast: 'Broadcast', close: 'Close broadcast', tactical: 'Tactical wide', endToEnd: 'End to end', player: 'Player' };
export type ReplayView = 'main' | 'behind' | 'low' | 'scorer';
export const REPLAY_VIEWS: ReplayView[] = ['main', 'behind', 'low', 'scorer'];

export type Scene =
  | { kind: 'play'; view: View }
  | { kind: 'setPiece'; view: View; x: number; z: number; yaw: number; low: boolean; /** Goal line of the area a corner goes into. */ box?: number }
  /** Behind a goalkeeper steered by hand. `out` points up the pitch from that goal. */
  | { kind: 'keeper'; x: number; z: number; out: number }
  | { kind: 'intro'; t: number }
  | { kind: 'teams'; t: number }
  | { kind: 'person'; head: Vector3; yaw: number }
  | { kind: 'replay'; view: ReplayView; goalZ: number; head: Vector3 };

/** What the operator is following. */
export interface Action {
  ball: Vector3;
  velocity: Vector3;
  /** Direction along the pitch the team on the ball attacks, 0 when nobody has it. */
  attack: -1 | 0 | 1;
  /** Direction of the person's own team, for the view from behind it. */
  own: number;
  player: { x: number; z: number } | null;
}

/** Height 13..19 m, distance 18..28 m, vertical field of view 30..42 degrees. `lead` scales how far it looks ahead. */
const VIEW: Record<View, { height: number; back: number; fov: number; lead: number }> = {
  broadcast: { height: 14.2, back: 24.5, fov: 32.5, lead: 1 },
  close: { height: 13, back: 20.5, fov: 31, lead: 0.9 },
  tactical: { height: 18.5, back: 28, fov: 38, lead: 0.7 },
  endToEnd: { height: 15, back: 24, fov: 40, lead: 1 },
  player: { height: 14, back: 22.5, fov: 32.5, lead: 0.6 },
};
/** How far up the picture a high ball may go, as a share of the way from the middle to the top. */
const HEADROOM = 0.72;
/** Seconds the picture takes to catch up: the aim first, the dolly after it, the lens last. */
const EASE = { look: 0.36, dolly: 0.5, lens: 0.9 };

/** The match camera: follows play like an operator on the gantry, cutting only when the scene changes. */
export class Broadcast {
  private readonly pos = new Vector3(40, 18, 52);
  private readonly look = new Vector3(0, 0, 52);
  private fov = 40;
  private readonly aim = [new Follow(0), new Follow(0), new Follow(52)];
  private readonly dolly = [new Follow(40), new Follow(18), new Follow(52)];
  private readonly lens = new Follow(40);
  private side = 0;
  private key = '';
  /** True for the picture that starts a new shot. */
  jumped = false;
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

  /** Where the operator points during play: the ball, what lies ahead of it and, near a goal, the goal as well. */
  private follow(dt: number, view: View, a: Action, l: Vector3): number {
    const v = VIEW[view];
    const { ball, velocity: vel } = a;
    const speed = Math.hypot(vel.x, vel.z);
    // The side on the ball changes with every loose touch, so its weight comes and goes slowly.
    this.side += (a.attack - this.side) * damp(1.1, dt);
    // Three metres ahead of a slow attack, eight ahead of a fast one.
    let ahead = (this.side * 3 + clamp(vel.z * 0.42, -6, 6)) * v.lead;
    ahead = clamp(ahead, -8, 8);
    let x = ball.x + clamp(vel.x * 0.18, -3, 3) * v.lead;
    let z = ball.z + ahead;
    // A long ball: open up, and lean towards where it will come down.
    const up = Math.max(0, ball.y - 0.3);
    const fall = (vel.y + Math.sqrt(vel.y * vel.y + 19.6 * up)) / 9.8;
    const long = ramp(9, 26, speed * fall) * ramp(0.8, 3, up + Math.max(0, vel.y) * 0.3);
    if (long > 0) {
      x = lerp(x, ball.x + vel.x * fall * 0.85, 0.4 * long);
      z = lerp(z, ball.z + vel.z * fall * 0.85, 0.4 * long);
    }
    if (a.player) {
      const near = view === 'player' ? 0.6 : 0.16 * (1 - ramp(10, 20, Math.hypot(a.player.x - ball.x, a.player.z - ball.z)));
      x = lerp(x, a.player.x, near);
      z = lerp(z, a.player.z, near);
    }
    // In the last third the goal and its keeper belong in the picture.
    const goal = ball.z < 52.5 ? 0 : 105;
    const third = 1 - ramp(17, 33, Math.abs(ball.z - goal));
    const between = goal + (ball.z - goal) * 0.52;
    z = lerp(z, goal ? Math.max(z, between) : Math.min(z, between), third * 0.8);
    x *= 1 - 0.18 * third;
    l.set(x, 0.5, z);
    return long;
  }

  update(dt: number, s: Scene, a: Action): void {
    const p = _p;
    const l = _l;
    const { ball } = a;
    let fov = 40;
    let rate = 3.2;
    // One shot runs on until the kind of picture changes or somebody calls for a cut.
    const field = s.kind === 'play' || s.kind === 'setPiece';
    const low = s.kind === 'setPiece' && s.low;
    const key = low ? 'low' : field ? s.view + (s.view === 'endToEnd' ? a.own : '') : s.kind === 'replay' ? s.kind + s.view : s.kind;
    const cut = key !== this.key;
    this.key = key;
    this.jumped = cut;
    switch (s.kind) {
      case 'play':
      case 'setPiece': {
        const v = VIEW[s.view];
        const back = clamp(v.back * this.zoom, 18, 28);
        const height = clamp(v.height * this.height, 13, 19);
        const long = this.follow(dt, s.view, a, l);
        fov = clamp(v.fov * lerp(1, this.zoom, 0.5) + 6 * long, 30, 42);
        if (s.view === 'endToEnd') {
          l.x = clamp(l.x * 0.75, -22, 22);
          l.z += a.own * 5;
          p.set(l.x * 0.8, height, ball.z - a.own * back * 0.9);
        } else {
          // Near this side's touchline the picture looks further down: what is at its bottom edge lies under radar and thumbs.
          l.x = clamp(l.x * 0.8 - 0.6 + Math.max(0, l.x - 12) * 0.22, -23, 31);
          l.z = clamp(l.z, 12, 93);
          p.set(Math.min(l.x, 24) + back, height, l.z);
        }
        // A high ball: a wider lens and a tilt up, so that it stays in the picture above the place it is coming down on.
        const down = Math.atan2(p.y - l.y, Math.hypot(p.x - l.x, p.z - l.z));
        const high = ball.y + Math.max(0, a.velocity.y) * EASE.look;
        const over = down - Math.atan2(p.y - high, Math.hypot(p.x - ball.x, p.z - ball.z));
        if (high > 2.5 && over > 0) {
          fov = clamp(Math.max(fov, (over / HEADROOM) * 2 * (180 / Math.PI)), 30, 42);
          const spare = over - ((fov * Math.PI) / 360) * HEADROOM;
          if (spare > 0) l.y = p.y - Math.tan(down - spare) * Math.hypot(p.x - l.x, p.z - l.z);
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
          fov = 42;
        }
        break;
      }
      case 'keeper': {
        // Over the shoulder and over the bar, turned a little toward the ball but never swinging round behind it.
        const dx = ball.x - s.x;
        const dz = Math.max(4, (ball.z - s.z) * s.out);
        const a = clamp(Math.atan2(dx, dz) * 0.55, -0.75, 0.75);
        // High enough that the bar passes below the shoulders; the legs stay clear of the radar at the bottom of the picture.
        p.set(s.x - Math.sin(a) * 7.6, 5.3, s.z - s.out * Math.cos(a) * 7.6);
        l.set(lerp(s.x + Math.sin(a) * 6.5, ball.x, 0.3), clamp(ball.y * 0.55 - 0.6, 0, 5), s.z + s.out * Math.cos(a) * 6.5);
        fov = 54;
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
    if (cut && field) this.side = a.attack;
    if ((field || s.kind === 'keeper') && !cut) {
      this.look.set(this.aim[0]!.to(l.x, EASE.look, dt), this.aim[1]!.to(l.y, EASE.look, dt), this.aim[2]!.to(l.z, EASE.look, dt));
      this.pos.set(this.dolly[0]!.to(p.x, EASE.dolly, dt), this.dolly[1]!.to(p.y, EASE.dolly, dt), this.dolly[2]!.to(p.z, EASE.dolly, dt));
      this.fov = this.lens.to(fov, EASE.lens, dt);
    } else {
      const k = cut ? 1 : damp(rate, dt);
      this.pos.lerp(p, k);
      this.look.lerp(l, k);
      this.fov += (fov - this.fov) * k;
      this.look.toArray(_a).forEach((n, i) => this.aim[i]!.set(n));
      this.pos.toArray(_a).forEach((n, i) => this.dolly[i]!.set(n));
      this.lens.set(this.fov);
    }
    const c = this.camera;
    c.position.copy(this.pos);
    c.lookAt(this.look);
    // Anything narrower than 16:10 (an old tablet) opens up until it sees as much of the width.
    const narrow = Math.max(1, 1.6 / c.aspect);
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
const _a: number[] = [];
