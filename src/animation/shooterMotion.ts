import { Euler, Quaternion, Vector3 } from 'three';
import { lat, other, type Rig, type Side } from '../characters/rig';
import { BALL, RUNUP } from '../core/config';
import type { RunUpStyleId } from '../gameplay/teams';
import { clamp, damp, lerp, ramp, smooth } from '../utils/math';
import { PoseBlender } from './blender';
import { BodyPose, placeFoot, solveBody } from './bodyPose';
import { Grounding } from './grounding';
import { StepPlan, walkPlan, type Step } from './footsteps';
import { Track } from './spline';

/** Which surface of the boot meets the ball. */
export type StrikeKind = 'laces' | 'driven' | 'inside' | 'curl' | 'chip';
export type ShooterPhase = 'carry' | 'retreat' | 'ready' | 'runup' | 'recover' | 'react';
export type Reaction = 'fists' | 'wings' | 'quiet' | 'relief' | 'handsOnHead' | 'lookDown' | 'kneel' | 'frustrated';

interface RunUpStyle {
  angle: number;
  distance: number;
  steps: number;
  /** Seconds per stride, first to last. */
  cadence: [number, number];
  /** Per-stride tempo character; longer entries linger. */
  rhythm: number[];
  run: number;
}

const STYLES: Record<RunUpStyleId, RunUpStyle> = {
  metronome: { angle: 0.52, distance: 3.5, steps: 5, cadence: [0.42, 0.29], rhythm: [1], run: 0.85 },
  prowler: { angle: 0.32, distance: 4.0, steps: 7, cadence: [0.56, 0.28], rhythm: [1.15, 1.1, 1.05, 1], run: 0.7 },
  strider: { angle: 0.46, distance: 4.9, steps: 6, cadence: [0.38, 0.27], rhythm: [1], run: 1 },
  stutter: { angle: 0.4, distance: 3.6, steps: 8, cadence: [0.36, 0.27], rhythm: [1, 0.8, 1.25, 0.75, 1.3, 1, 1, 1], run: 0.7 },
  minimal: { angle: 0.3, distance: 2.3, steps: 3, cadence: [0.42, 0.3], rhythm: [1], run: 0.8 },
};

/** What sets one kind of strike apart from another, over the shared timing of the kicking action. */
interface StrikeShape {
  /** Effort of hips, trunk and arms at power 0 and 1. */
  effort: [number, number];
  /** Extra trunk lean over the ball (+) or away from it (-) through contact, radians. */
  over: number;
  /** Size and height of the follow-through. */
  through: number;
  rise: number;
  /** How far the leg finishes across the body, metres. */
  across: number;
  /** Outward turn of the knee through contact. */
  knee: number;
  /** Extra bend of the standing leg, metres. */
  sit: number;
  /** Plant foot position beside the ball: sideways gap and distance past it. */
  plant: [number, number];
}
const SHAPES: Record<StrikeKind, StrikeShape> = {
  laces: { effort: [0.55, 1], over: 0, through: 1, rise: 1, across: 0.18, knee: 0.1, sit: 0, plant: [0.27, 0.05] },
  // Knee and chest over the ball, plant foot well up, leg stays long and low afterwards.
  driven: { effort: [0.6, 1], over: 0.15, through: 1.12, rise: 0.42, across: 0.1, knee: 0.04, sit: 0.02, plant: [0.25, 0.1] },
  // Open hip, short pendulum swing, firm ankle, square finish.
  inside: { effort: [0.5, 0.6], over: 0.02, through: 0.72, rise: 0.5, across: 0.02, knee: 0.5, sit: 0.01, plant: [0.3, 0.02] },
  // The same surface, but the leg wraps round the ball and the body falls away from it.
  curl: { effort: [0.6, 0.85], over: -0.06, through: 0.9, rise: 0.8, across: 0.44, knee: 0.42, sit: 0.015, plant: [0.33, -0.02] },
  // A stab under the ball that stops almost at once.
  chip: { effort: [0.35, 0.35], over: -0.12, through: 0.42, rise: 0.55, across: 0, knee: 0.1, sit: 0.025, plant: [0.27, 0] },
};

const PLANT_LEAD = 0.11;
const KICK_LIFT = -0.29;
const LANDING = 0.6;
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const _q = new Quaternion();
const _v = new Vector3();
const _e = new Euler();

export interface ShooterControl {
  /** 0..1 slow-down (L2) and speed-up (R2). */
  slow: number;
  fast: number;
  /** Horizontal launch direction, radians to the shooter's right. */
  azimuth: number;
  power: number;
  strike: StrikeKind;
  /** How much of the true aim shows in the body, 0..1. */
  tell: number;
}

/**
 * Drives the penalty taker from ball placement to celebration. During the run-up everything is a
 * function of `tau`, the time relative to boot-ball contact, so contact is exact at any tempo.
 */
export class ShooterMotion {
  phase: ShooterPhase = 'ready';
  /** Seconds until contact in motion time; 0 is the strike. */
  tau = -Infinity;
  tempo = 1;
  /** True on the tick when boot meets ball. */
  contact = false;
  planted = false;
  /** Overrides the ball while it is carried. */
  readonly ballHeld = { active: false, pos: new Vector3(), q: new Quaternion() };
  readonly pose = new BodyPose();
  readonly lookAt = new Vector3(0, 1.3, 0);
  /** 0..1 nervousness: faster, shallower breathing. */
  tension = 0.3;
  private readonly style: RunUpStyle;
  private readonly kick: Side;
  private readonly k: number;
  private plan!: StepPlan;
  private plantStep: Step | null = null;
  private runStart = 0;
  private t = 0;
  private clock = 0;
  private az = 0;
  private reaction: Reaction = 'quiet';
  private readonly blend = new PoseBlender();
  readonly ground: Grounding;
  private readonly mark = { x: 0, z: 0, yaw: Math.PI };
  private power = 0.5;
  private strike: StrikeKind = 'laces';

  constructor(
    readonly rig: Rig,
    foot: Side,
    style: RunUpStyleId,
    readonly ball: Vector3,
  ) {
    this.kick = foot;
    this.k = foot === 'R' ? 1 : -1;
    this.style = STYLES[style];
    this.ground = new Grounding(rig);
    this.setMark(0);
  }

  /** Lateral start offset chosen by the player before charging, metres. */
  setMark(offset: number): void {
    const s = this.style;
    const a = clamp(s.angle + offset * this.k * -0.18, 0.08, 1.0);
    this.mark.x = this.ball.x - this.k * Math.sin(a) * s.distance;
    this.mark.z = this.ball.z + Math.cos(a) * s.distance;
    this.mark.yaw = Math.PI - this.k * a;
  }

  startAtMark(): void {
    this.ground.reset();
    this.phase = 'ready';
    this.t = 0;
    this.standAt(this.mark.x, this.mark.z, this.mark.yaw);
    this.compose(0, this.pose);
    this.blend.out.copy(this.pose);
    this.blend.start(0.001);
    this.finish(0);
  }

  /** Begin with the ball in hand behind the spot. */
  startPlacement(): void {
    this.ground.reset();
    this.phase = 'carry';
    this.t = 0;
    this.standAt(this.ball.x, this.ball.z + 0.42, Math.PI);
    this.ballHeld.active = true;
    this.compose(0, this.pose);
    this.blend.out.copy(this.pose);
    this.blend.start(0.001);
    this.finish(0);
  }

  private standAt(x: number, z: number, yaw: number): void {
    this.plan = walkPlan({ x, z, yaw }, { x: x + Math.sin(yaw) * 0.01, z: z + Math.cos(yaw) * 0.01, yaw }, 1, 0.01, 'L', 0, 0.12);
  }

  /** Commit: from here `tau` counts down to contact. */
  startRunUp(power: number, strike: StrikeKind, azimuth: number): number {
    this.phase = 'runup';
    this.power = power;
    this.strike = strike;
    this.az = azimuth;
    this.planted = false;
    this.contact = false;
    this.buildRunUp();
    this.tau = this.runStart;
    this.blend.start(0.25);
    return -this.runStart;
  }

  private buildRunUp(): void {
    const { style, kick, k, ball, mark } = this;
    const plantSide = other(kick);
    const pace = lerp(1.08, 0.94, this.power);
    const yawT = Math.PI - this.az;
    const n = style.steps;
    // Stride lengths grow into the ball; the last one, into the plant, is the longest.
    const weights = Array.from({ length: n }, (_, i) => lerp(0.62, 1.15, i / Math.max(1, n - 1)) + (i === n - 1 ? 0.25 : 0));
    const total = weights.reduce((a, b) => a + b, 0);
    const right = { x: Math.cos(this.az), z: Math.sin(this.az) };
    const fwd = { x: Math.sin(this.az), z: -Math.cos(this.az) };
    const [gap, past] = SHAPES[this.strike].plant;
    const plantX = ball.x - right.x * k * gap + fwd.x * past;
    const plantZ = ball.z - right.z * k * gap + fwd.z * past;
    const lx = Math.cos(mark.yaw);
    const lz = -Math.sin(mark.yaw);
    const w = 0.09;
    const pathEndX = plantX - lx * lat(plantSide) * w;
    const pathEndZ = plantZ - lz * lat(plantSide) * w;

    const downs: number[] = new Array(n);
    let t = -PLANT_LEAD;
    downs[n - 1] = t;
    for (let i = n - 2; i >= 0; i--) {
      const c = lerp(style.cadence[0], style.cadence[1], i / Math.max(1, n - 2 || 1)) * style.rhythm[i % style.rhythm.length]! * pace;
      t -= c;
      downs[i] = t;
    }
    const steps: Step[] = [];
    const sideOf = (i: number): Side => ((n - 1 - i) % 2 === 0 ? plantSide : kick);
    // Last standing contact for each foot is where it already is.
    const stand = (s: Side): Step => ({ side: s, x: mark.x + lx * lat(s) * 0.12 + Math.sin(mark.yaw) * 0.09, z: mark.z + lz * lat(s) * 0.12 + Math.cos(mark.yaw) * 0.09, yaw: mark.yaw + lat(s) * 0.12, down: -100, up: 0 });
    steps.push(stand('L'), stand('R'));
    let acc = 0;
    const swing = lerp(0.34, 0.27, style.run) + 0.08;
    for (let i = 0; i < n; i++) {
      acc += weights[i]!;
      const u = acc / total;
      const side = sideOf(i);
      const prev = steps.filter((s) => s.side === side).pop()!;
      prev.up = Math.min(downs[i]! - 0.16, Math.max(prev.down + 0.08, downs[i]! - swing));
      const last = i === n - 1;
      const step: Step = last
        ? { side, x: plantX, z: plantZ, yaw: lerp(mark.yaw, yawT, 0.8), down: downs[i]!, up: 0.44 }
        : { side, x: lerp(mark.x, pathEndX, u) + lx * lat(side) * w, z: lerp(mark.z, pathEndZ, u) + lz * lat(side) * w, yaw: mark.yaw + lat(side) * 0.06, down: downs[i]!, up: Infinity };
      if (last) this.plantStep = step;
      steps.push(step);
    }
    const kickPrev = steps.filter((s) => s.side === kick).pop()!;
    kickPrev.up = Math.max(kickPrev.down + 0.05, KICK_LIFT);
    // Follow-through steps: the momentum has to go somewhere.
    const carry = lerp(0.5, 0.85, this.power);
    const after = (side: Side, d: number, down: number, up: number): Step => ({ side, x: ball.x + fwd.x * d + right.x * -lat(side) * 0.11 - right.x * k * 0.1, z: ball.z + fwd.z * d + right.z * -lat(side) * 0.11 - right.z * k * 0.1, yaw: yawT + lat(side) * 0.1, down, up });
    steps.push(after(kick, carry, LANDING, 1.08), after(plantSide, carry + 0.42, 0.95, Infinity), after(kick, carry + 0.5, 1.45, Infinity));
    this.runStart = Math.min(...steps.filter((s) => s.down === -100).map((s) => s.up)) - 0.12;
    this.plan = new StepPlan(steps, style.run, w);
  }

  react(r: Reaction): void {
    this.reaction = r;
    this.phase = 'react';
    this.t = 0;
    this.blend.start(0.45);
  }

  get timeToContact(): number {
    return this.phase === 'runup' ? -this.tau : Infinity;
  }

  update(dt: number, ctl: ShooterControl): void {
    this.clock += dt;
    this.t += dt;
    this.contact = false;
    switch (this.phase) {
      case 'carry':
        if (this.t > PLACE_END) {
          this.phase = 'retreat';
          this.t = 0;
          this.ballHeld.active = false;
          this.plan = walkPlan({ x: this.ball.x, z: this.ball.z + 0.42, yaw: Math.PI }, this.mark, 0.55, 0.5, this.kick, 0, 0.12);
          this.blend.start(0.3);
        }
        break;
      case 'retreat':
        if (this.t > this.plan.end + 0.35) {
          this.phase = 'ready';
          this.t = 0;
          this.standAt(this.mark.x, this.mark.z, this.mark.yaw);
          this.blend.start(0.3);
        }
        break;
      case 'ready':
        this.standAt(this.mark.x, this.mark.z, this.mark.yaw);
        break;
      case 'runup': {
        this.power = ctl.power;
        const committed = this.tau > -0.62;
        const want = committed ? 1 : clamp(1 - ctl.slow * (1 - RUNUP.slowest) + ctl.fast * (RUNUP.fastest - 1), RUNUP.slowest, RUNUP.fastest);
        this.tempo += (want - this.tempo) * damp(RUNUP.tempoResponse * (committed ? 2 : 1), dt);
        const before = this.tau;
        this.tau += dt * this.tempo;
        if (this.tau < -0.03) this.az = lerp(this.az, ctl.azimuth, damp(14, dt));
        this.strike = ctl.strike;
        // The plant foot gives away as much of the aim as this player lets it.
        if (this.plantStep && this.tau < this.plantStep.down) this.plantStep.yaw = lerp(this.mark.yaw, Math.PI - this.az * ctl.tell, 0.8);
        this.planted = this.tau >= -PLANT_LEAD;
        if (before < 0 && this.tau >= 0) this.contact = true;
        if (this.tau > 1.55) {
          this.phase = 'recover';
          this.t = 0;
        }
        break;
      }
      default:
        this.tau += dt;
    }
    this.compose(dt, this.pose);
    this.finish(dt);
  }

  private finish(dt: number): void {
    solveBody(this.rig, this.ground.apply(this.blend.update(dt, this.pose), dt));
    if (this.ballHeld.active) this.updateHeldBall();
  }

  private compose(_dt: number, p: BodyPose): void {
    const { rig } = this;
    p.look.copy(this.lookAt);
    p.lookW = 0;
    p.grip.w = 0;
    switch (this.phase) {
      case 'carry':
        this.composePlacement(p);
        break;
      case 'retreat':
        this.plan.evaluate(rig, this.t, p);
        this.lookDownThenUp(p, ramp(0.5, 1.4, this.t));
        break;
      case 'ready':
        this.plan.evaluate(rig, 100, p);
        this.idle(p, 1);
        this.settle(p);
        break;
      case 'runup':
      case 'recover': {
        this.plan.evaluate(rig, this.tau, p);
        this.kickLayer(p, this.tau);
        // Eyes: from the target area back to the ball as the approach commits, then follow the shot.
        const toBall = ramp(this.runStart + 0.1, this.runStart + 0.7, this.tau) * (1 - ramp(0.12, 0.45, this.tau));
        p.look.copy(this.lookAt).lerp(this.ball, toBall);
        p.lookW = 0.95;
        if (this.phase === 'recover') this.idle(p, ramp(0, 0.8, this.t));
        break;
      }
      case 'react':
        this.plan.evaluate(rig, this.tau, p);
        this.idle(p, 1);
        this.reactionLayer(p, this.t);
        break;
    }
  }

  private lookDownThenUp(p: BodyPose, up: number): void {
    p.look.copy(this.ball).lerp(this.lookAt, up);
    p.lookW = 0.9;
  }

  /** Before the kick: eyes go from the goal down to the ball and back, shoulders are loosened, knees give. */
  private settle(p: BodyPose): void {
    const c = this.clock % 7.3;
    const down = ramp(2.4, 2.8, c) * (1 - ramp(4.1, 4.6, c));
    const roll = Math.sin(clamp((c - 5.2) / 1.1, 0, 1) * Math.PI) * (1 - 0.5 * this.tension);
    p.look.copy(this.lookAt).lerp(this.ball, down * 0.96);
    p.lookW = 1;
    p.spine.x += 0.05 * down - 0.04 * roll;
    p.pelvis.y -= 0.018 * down + 0.008 * roll;
    for (const s of ['L', 'R'] as const) {
      p.arm[s].shrug += 0.17 * roll;
      p.arm[s].pos.z -= 0.05 * roll;
    }
  }

  /** Breathing, weight shift and relaxed hands on top of a standing pose. */
  private idle(p: BodyPose, w: number): void {
    const c = this.clock;
    const rate = lerp(1.5, 2.5, this.tension);
    const breath = Math.sin(c * rate);
    const shift = Math.sin(c * 0.7) * 0.6 + Math.sin(c * 0.31 + 1) * 0.4;
    const x = Math.cos(this.mark.yaw);
    const z = -Math.sin(this.mark.yaw);
    p.pelvis.x += x * shift * 0.028 * w;
    p.pelvis.z += z * shift * 0.028 * w;
    p.pelvis.y -= (0.012 + 0.006 * Math.abs(shift)) * w;
    p.pelvisQ.multiply(_q.setFromAxisAngle(Z, -shift * 0.04 * w));
    p.spine.x += (0.03 - breath * 0.018) * w;
    p.spine.z -= shift * 0.05 * w;
    for (const s of ['L', 'R'] as const) {
      const a = p.arm[s];
      a.shrug += (0.02 + breath * 0.02) * w;
      a.pos.x = lerp(a.pos.x, 0.27 + breath * 0.008, w);
      a.pos.y = lerp(a.pos.y, -0.92, w);
      a.pos.z = lerp(a.pos.z, 0.1 + Math.sin(c * 1.1 + (s === 'L' ? 0 : 2)) * 0.015, w);
      a.curl = lerp(a.curl, 0.38 + 0.12 * Math.sin(c * 0.9 + (s === 'L' ? 1 : 0)), w);
    }
  }

  private composePlacement(p: BodyPose): void {
    const { rig, ball } = this;
    this.plan.evaluate(rig, 100, p);
    this.idle(p, 0.5);
    const t = this.t;
    const down = ramp(0.5, 1.3, t) * (1 - ramp(2.15, 2.95, t));
    p.pelvis.y -= 0.36 * down;
    p.pelvis.z += 0.2 * down;
    p.pelvisQ.multiply(_q.setFromAxisAngle(X, 0.62 * down));
    p.spine.x += 0.75 * down;
    p.lookW = 1;
    p.look.copy(ball).lerp(this.lookAt, Math.max(1 - ramp(0.1, 0.5, t), ramp(2.4, 3, t)) * 0.9);
    const placed = ramp(0.6, 1.3, t);
    const release = ramp(1.95, 2.25, t);
    const held = _v.set(ball.x, 1.02, ball.z + 0.14).lerp(ball, placed);
    // Two little turns of the ball to seat it.
    const turn = smooth((t - 1.35) / 0.25) * 0.5 - smooth((t - 1.65) / 0.25) * 0.8;
    this.ballHeld.pos.copy(held);
    this.ballHeld.q.setFromAxisAngle(Y, turn);
    this.ballHeld.active = t < 1.98;
    for (const s of ['L', 'R'] as const) {
      const a = p.arm[s];
      const side = -lat(s); // facing -z, the character's left is world -x
      const reach = BALL.radius + 0.028;
      // Free arms hang under the shoulders however far the torso is folded.
      const fold = 1.35 * down;
      a.pos.set(0.24, -0.9 * Math.cos(fold), 0.9 * Math.sin(fold) + 0.06);
      a.world.set(held.x + side * reach, held.y + 0.045, held.z + 0.075 - side * turn * 0.05);
      a.worldW = 1 - release;
      a.palm.set(-side, 0, -0.1);
      a.palmW = 0.9 * (1 - release);
      a.elbow.set(0.8, -0.5, -0.8);
      a.curl = lerp(0.28, 0.4, release);
      a.spread = 0.6 * (1 - release);
    }
    p.grip.centre.copy(this.ballHeld.pos);
    p.grip.radius = BALL.radius;
    p.grip.w = 1 - release;
  }

  /** Lowest point of the kicking boot's toe, for turf contact. */
  toeOf(side: Side, out: Vector3): Vector3 {
    const { rig } = this;
    return out.copy(rig.offset[rig.b[side].toe]!).multiplyScalar(0.6).setY(-rig.toeHeight).applyQuaternion(rig.world[rig.b[side].toe]!).add(rig.pos[rig.b[side].toe]!);
  }

  private updateHeldBall(): void {
    // Follow the solved hands rather than the request, so the ball never floats off the palms.
    const l = this.rig.pos[this.rig.b.L.hand]!;
    const r = this.rig.pos[this.rig.b.R.hand]!;
    const mid = _v.addVectors(l, r).multiplyScalar(0.5);
    const want = this.ballHeld.pos;
    want.x = lerp(want.x, mid.x, 0.5);
    if (want.y > 0.3) want.y = lerp(want.y, mid.y - 0.03, 0.5);
    want.y = Math.max(BALL.radius, want.y);
  }

  /** Hips, torso, arms and the striking leg around contact. */
  private kickLayer(p: BodyPose, tau: number): void {
    if (tau < -0.75 || tau > 1.4) return;
    const { rig, kick, k, power } = this;
    const P = other(kick);
    const shape = SHAPES[this.strike];
    const hard = lerp(shape.effort[0], shape.effort[1], power);
    const over = shape.over * ramp(-0.2, 0, tau) * (1 - ramp(0.2, 0.6, tau));
    // tau, lean back(-)/over(+), tilt to plant side, hip turn (- open), sink, spine twist, spine curl
    const body = BODY.sample(tau);
    p.pelvisQ.setFromAxisAngle(Y, this.facing(tau));
    p.pelvisQ.multiply(_q.setFromAxisAngle(Y, body[2]! * k * lerp(0.7, 1.05, hard)));
    p.pelvisQ.multiply(_q.setFromAxisAngle(Z, -body[1]! * k * lerp(0.7, 1.1, hard)));
    p.pelvisQ.multiply(_q.setFromAxisAngle(X, body[0]! * lerp(0.7, 1.1, hard) + over * 0.6));
    p.pelvis.y += body[3]! * lerp(0.8, 1.1, hard) - shape.sit * ramp(-0.25, -0.05, tau) * (1 - ramp(0.15, 0.5, tau));
    p.spine.set(p.spine.x * (1 - ramp(-0.4, -0.2, tau)) + body[5]! + over, p.spine.y * (1 - ramp(-0.5, -0.25, tau)) + body[4]! * k * hard, body[1]! * k * -0.35);

    const w = ramp(-0.55, -0.25, tau) * (1 - ramp(0.55, 1.1, tau));
    const plantArm = PLANT_ARM.sample(tau);
    const kickArm = KICK_ARM.sample(tau);
    for (const [s, key] of [[P, plantArm], [kick, kickArm]] as const) {
      const a = p.arm[s];
      a.pos.lerp(_v.set(key[0]!, key[1]!, key[2]!), w * lerp(0.75, 1, hard));
      a.elbow.lerp(_v.set(0.5, -0.5, -0.8), w);
      a.curl = lerp(a.curl, 0.35, w);
      a.spread = 0.5 * w;
    }

    const kickSteps = this.plan.steps.filter((s) => s.side === kick);
    const off = kickSteps.filter((s) => s.up <= 0 && s.up !== Infinity).pop()!;
    if (tau <= off.up || tau >= LANDING) return;
    const land = kickSteps.find((s) => s.down === LANDING)!;
    const f = p.foot[kick];
    f.pin = 0;
    // Endpoints come from the step plan so the swing leaves and lands seamlessly.
    const start = SCRATCH.foot.L;
    const end = SCRATCH.foot.R;
    placeFoot(rig, start, kick, off.x, 0, off.z, off.yaw, 0.95);
    placeFoot(rig, end, kick, land.x, 0, land.z, land.yaw, -0.18);
    const hit = this.contactFoot();
    const yaw = Math.PI - this.az;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = -fz * k; // toward the kicking side
    const rz = fx * k;
    const swing = lerp(0.72, 1.12, hard);
    const high = lerp(0.45, 1.05, hard);
    const far = shape.through;
    const rise = high * shape.rise;
    const x = shape.across;
    const at = (t: number, fw: number, up: number, side: number) => [t, hit.pos.x + fx * fw * swing + rx * side, hit.pos.y + up, hit.pos.z + fz * fw * swing + rz * side];
    const path = new Track([
      [off.up, start.pos.x, start.pos.y, start.pos.z],
      at(-0.155, -0.72, 0.34 * high + 0.05, 0.13),
      at(-0.085, -0.6, 0.27 * high + 0.02, 0.12),
      at(-0.035, -0.29, 0.07, 0.06),
      [0, hit.pos.x, hit.pos.y, hit.pos.z],
      at(0.035, 0.28 * lerp(0.7, 1, Math.min(1, far)), 0.05, -0.02 - x * 0.08),
      at(0.1, 0.78 * far, 0.36 * rise, -x * 0.45),
      at(0.19, 1.0 * far, 0.72 * rise, -x),
      at(0.34, 0.86 * far, 0.45 * rise, -x * 0.9),
      [LANDING, end.pos.x, end.pos.y, end.pos.z],
    ]).sample(tau);
    f.pos.set(path[0]!, path[1]!, path[2]!);
    // Foot orientation: heel-up on the backswing, ankle locked through contact, relaxed in follow-through.
    const cocked = _q.setFromEuler(_e.set(1.35, yaw - k * 0.15, 0, 'YXZ')).clone();
    if (tau < -0.05) f.q.copy(start.q).slerp(cocked, ramp(off.up, -0.16, tau)).slerp(hit.q, ramp(-0.12, -0.05, tau));
    else if (tau < 0.06) f.q.copy(hit.q);
    else f.q.copy(hit.q).slerp(_q.setFromEuler(_e.set(-0.25 - 0.35 * rise, yaw + k * 0.1, 0, 'YXZ')), ramp(0.06, 0.22, tau)).slerp(end.q, ramp(0.3, LANDING, tau));
    f.toeBend = 0;
    f.kneeOut = lerp(0.1, shape.knee, ramp(-0.2, 0, tau) * (1 - ramp(0.1, 0.35, tau)));
    // Never let the boot clip through the turf.
    _v.copy(rig.offset[rig.b[kick].toe]!).multiplyScalar(1.5).applyQuaternion(f.q);
    f.pos.y = Math.max(f.pos.y, 0.012 - _v.y);
  }

  private facing(tau: number): number {
    return lerp(this.mark.yaw, Math.PI - this.az, ramp(-0.5, 0.05, tau));
  }

  /** Foot placement that puts the striking surface exactly on the back of the ball. */
  private contactFoot(): { pos: Vector3; q: Quaternion } {
    const { rig, kick, k, ball, strike } = this;
    const yaw = Math.PI - this.az;
    const toe = rig.offset[rig.b[kick].toe]!;
    const q = new Quaternion();
    const local = new Vector3();
    let height = BALL.radius * 0.95;
    if (strike === 'laces' || strike === 'driven') {
      // Driven: ankle stretched further, boot straighter through the ball.
      q.setFromEuler(strike === 'driven' ? _e.set(0.7, yaw - k * 0.14, -k * 0.08, 'YXZ') : _e.set(0.62, yaw - k * 0.22, -k * 0.12, 'YXZ'));
      local.set(toe.x * 0.5, toe.y * 0.35 + 0.012, toe.z * 0.62);
    } else if (strike === 'inside' || strike === 'curl') {
      q.setFromEuler(strike === 'curl' ? _e.set(0.16, yaw - k * 0.86, -k * 0.1, 'YXZ') : _e.set(0.02, yaw - k * 1.12, 0, 'YXZ'));
      local.set(k * 0.045, toe.y * 0.45, toe.z * 0.45);
    } else {
      q.setFromEuler(_e.set(0.2, yaw, 0, 'YXZ'));
      local.set(toe.x, toe.y + 0.01, toe.z * 1.35);
      height = 0.035;
    }
    const pos = new Vector3(ball.x - Math.sin(yaw) * BALL.radius * 0.97, height, ball.z - Math.cos(yaw) * BALL.radius * 0.97).sub(local.applyQuaternion(q));
    const tip = _v.copy(toe).multiplyScalar(1.5).applyQuaternion(q);
    pos.y = Math.max(pos.y, 0.012 - tip.y);
    return { pos, q };
  }

  private reactionLayer(p: BodyPose, t: number): void {
    const inn = ramp(0, 0.6, t);
    const L = p.arm.L;
    const R = p.arm.R;
    const beat = Math.sin(t * 7);
    const set = (a: typeof L, x: number, y: number, z: number, w = inn) => a.pos.lerp(_v.set(x, y, z), w);
    p.lookW = 0;
    switch (this.reaction) {
      case 'fists': {
        const pump = Math.max(0, Math.sin(t * 8)) * (1 - ramp(1.4, 2.2, t));
        set(R, 0.22, -0.02 + pump * 0.26, 0.52);
        set(L, 0.3, -0.42, 0.42);
        for (const a of [L, R]) {
          a.curl = lerp(a.curl, 1.5, inn);
          a.elbow.set(0.55, -1, -0.1);
          // Knuckles forward, palm side of the fist turned in.
          a.palm.set(0, 0.1, -1).applyQuaternion(this.rig.world[this.rig.b.chest]!);
          a.palmW = 0.7 * inn;
        }
        p.pelvis.y -= 0.06 * inn + 0.03 * pump;
        p.spine.x += 0.12 * inn;
        p.head.x -= 0.18 * inn;
        break;
      }
      case 'wings':
        set(R, 0.86, 0.18 + beat * 0.02, 0.12);
        set(L, 0.86, 0.18 - beat * 0.02, 0.12);
        for (const a of [L, R]) {
          a.curl = lerp(a.curl, 0.08, inn);
          a.spread = inn;
          a.elbow.set(0.1, -1, -0.4);
        }
        p.spine.x -= 0.2 * inn;
        p.head.x -= 0.3 * inn;
        break;
      case 'quiet':
        set(R, 0.3, 0.42, 0.5, inn * (1 - ramp(1.8, 2.6, t)));
        R.curl = lerp(R.curl, 0.12, inn);
        R.palm.set(0, 0, 1).applyQuaternion(this.rig.world[this.rig.b.chest]!);
        R.palmW = 0.8 * inn * (1 - ramp(1.8, 2.6, t));
        p.head.x += 0.12 * inn;
        break;
      case 'relief':
        p.head.x -= 0.42 * bumpHold(t, 0.3, 2.4);
        p.spine.x -= 0.1 * inn;
        set(L, 0.3, -0.55, 0.45);
        set(R, 0.3, -0.55, 0.45);
        L.curl = R.curl = 0.8;
        break;
      case 'handsOnHead':
        for (const s of ['L', 'R'] as const) {
          const a = p.arm[s];
          const head = this.rig.b.head;
          const side = _v.set(lat(s), 0, 0).applyQuaternion(this.rig.world[head]!);
          a.world.set(0, 0.17, 0.02).applyQuaternion(this.rig.world[head]!).addScaledVector(side, 0.15).add(this.rig.pos[head]!);
          a.worldW = inn;
          a.palm.set(0, -0.8, 0).applyQuaternion(this.rig.world[head]!).addScaledVector(side, -0.6);
          a.palmW = inn;
          a.elbow.lerp(_v.set(1, 0.25, 0.45), inn);
          a.onHead = inn;
          a.curl = 0.3;
        }
        p.head.x += 0.18 * inn;
        p.spine.x += 0.1 * inn;
        break;
      case 'kneel':
      case 'lookDown':
        p.head.x += 0.6 * inn;
        p.spine.x += 0.22 * inn;
        p.spine.z += Math.sin(t * 1.2) * 0.02;
        if (this.reaction === 'kneel') {
          // Folded over, hands on knees.
          const d = ramp(0.2, 1.1, t);
          p.pelvis.y -= 0.2 * d;
          p.spine.x += 0.42 * d;
          p.pelvisQ.multiply(_q.setFromAxisAngle(X, 0.42 * d));
          for (const s of ['L', 'R'] as const) {
            const knee = this.rig.pos[this.rig.b[s].shin]!;
            p.arm[s].world.set(knee.x, knee.y + 0.1, knee.z).addScaledVector(_v.set(Math.sin(Math.PI - this.az), 0, Math.cos(Math.PI - this.az)), 0.03);
            p.arm[s].worldW = d;
            p.arm[s].elbow.set(1, 0, -0.3);
          }
        }
        break;
      case 'frustrated': {
        const swipe = bumpHold(t, 0.2, 0.7);
        set(R, 0.4 - 0.2 * swipe, -0.6 + 0.5 * swipe, 0.35 + 0.3 * swipe);
        R.curl = L.curl = 1.5;
        p.head.x += 0.35 * inn;
        p.spine.y += 0.25 * swipe * lat('R');
        p.spine.x += 0.12 * inn;
        break;
      }
    }
  }
}

const SCRATCH = new BodyPose();
const PLACE_END = 3;
const bumpHold = (t: number, a: number, b: number) => ramp(a - 0.2, a + 0.2, t) * (1 - ramp(b, b + 0.5, t));

//                       tau    lean   tilt   turn   sink   twist  curl
const BODY = new Track([
  [-0.75, 0.1, 0, 0, 0, 0, 0.05],
  [-0.45, 0.06, 0.03, -0.12, -0.01, 0.1, 0.04],
  [-0.28, -0.04, 0.09, -0.36, -0.03, 0.4, 0.0],
  [-0.13, -0.15, 0.17, -0.58, -0.065, 0.62, -0.05],
  [0, -0.13, 0.23, -0.1, -0.075, 0.05, 0.16],
  [0.1, -0.06, 0.2, 0.26, -0.03, -0.42, 0.3],
  [0.22, 0.04, 0.1, 0.36, 0.0, -0.5, 0.28],
  [0.6, 0.12, 0.0, 0.08, -0.03, -0.12, 0.14],
  [1.4, 0.03, 0, 0, 0, 0, 0.03],
]);
//                            tau   out    up     fwd   (arm on the plant side: winds up wide, sweeps across)
const PLANT_ARM = new Track([
  [-0.55, 0.5, -0.6, 0.2],
  [-0.28, 0.8, -0.1, -0.1],
  [-0.12, 0.86, 0.05, -0.3],
  [0, 0.78, -0.12, 0.2],
  [0.12, 0.3, -0.3, 0.72],
  [0.3, 0.12, -0.45, 0.65],
  [0.8, 0.3, -0.8, 0.25],
]);
const KICK_ARM = new Track([
  [-0.55, 0.35, -0.75, 0.1],
  [-0.28, 0.4, -0.5, 0.45],
  [-0.12, 0.5, -0.45, 0.4],
  [0, 0.6, -0.55, -0.15],
  [0.12, 0.62, -0.5, -0.5],
  [0.3, 0.6, -0.6, -0.35],
  [0.8, 0.3, -0.85, 0.05],
]);
