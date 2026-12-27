import { Quaternion, Vector3 } from 'three';
import { lat, SIDES, type Rig, type Side } from '../characters/rig';
import { KEEPER, PHYSICS } from '../core/config';
import { bump, clamp, damp, lerp, ramp, smooth } from '../utils/math';
import { PoseBlender } from './blender';
import { Grounding, penetration } from './grounding';
import { BodyPose, placeFoot, solveBody } from './bodyPose';

export type KeeperGesture = 'none' | 'raise' | 'point' | 'distract' | 'intimidate';
export type KeeperPhase = 'ready' | 'dive' | 'down' | 'recover' | 'react';
/** What a viewer would call this moment of a save. */
export type SavePhase = 'ready' | 'anticipation' | 'weightTransfer' | 'pushOff' | 'extension' | 'interception' | 'landing' | 'sliding' | 'grounded' | 'recovery';
/** Which part of the body the attempt is built around. */
export type SaveStyle = 'twoHands' | 'oneHand' | 'foot';
export type KeeperReaction = 'roar' | 'fist' | 'dejected' | 'slapGround' | 'calm';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const _q = new Quaternion();
const _v = new Vector3();
const LIE = 0.225;
/** Hips have to travel this far before a keeper gives up the second hand to gain reach, metres. */
const ONE_HAND = 1.2;
/** Friction of a body on turf, m/s^2. */
const SLIDE = 11;

/** A committed save attempt. Everything is fixed at push-off except small hand corrections. */
export interface Dive {
  /** +1 toward world +x (the keeper's own left), -1 the other way, 0 central. */
  dir: number;
  target: Vector3;
  start: Vector3;
  /** Push-off duration, take-off velocity, time at which the hands arrive, landing time. */
  push: number;
  vx: number;
  vy: number;
  y0: number;
  reach: number;
  land: number;
  lean: number;
  standing: boolean;
  style: SaveStyle;
}

/**
 * The goalkeeper's body. A dive is planned as a real jump: weight shift, push off a planted foot,
 * ballistic flight of the pelvis, landing and friction. Reach is whatever the skeleton can reach.
 */
export class KeeperMotion {
  phase: KeeperPhase = 'ready';
  readonly pose = new BodyPose();
  readonly lookAt = new Vector3(0, 0.11, 11);
  /** Requested lateral movement along the line, -1..1 in world x. */
  move = 0;
  gesture: KeeperGesture = 'none';
  gestureSide = 1;
  dive: Dive | null = null;
  /** Seconds since push-off began. */
  diveTime = 0;
  /** 0..1, how low and loaded the ready stance is. */
  focus = 0;
  /** Ball has stuck: bring it into the chest. */
  hold = 0;
  holding = false;
  x = 0;
  vx = 0;
  private z: number = KEEPER.z;
  private clock = 0;
  private t = 0;
  private gestureT = 0;
  private gestureW = 0;
  private shown: KeeperGesture = 'none';
  private reaction: KeeperReaction = 'calm';
  private readonly feet = { L: { x: 0.3, from: 0.3, to: 0.3, t: 1 }, R: { x: -0.3, from: -0.3, to: -0.3, t: 1 } };
  private readonly blend = new PoseBlender();
  private readonly lastPelvis = new Vector3();
  readonly ground: Grounding;
  private lift = 0;

  constructor(readonly rig: Rig) {
    this.ground = new Grounding(rig);
    this.reset();
  }

  reset(): void {
    this.ground.reset();
    this.lift = 0;
    this.phase = 'ready';
    this.dive = null;
    this.x = 0;
    this.vx = 0;
    this.z = KEEPER.z;
    this.holding = false;
    this.hold = 0;
    this.gesture = 'none';
    this.gestureW = 0;
    this.focus = 0;
    for (const s of SIDES) Object.assign(this.feet[s], { x: lat(s) * 0.3, from: lat(s) * 0.3, to: lat(s) * 0.3, t: 1 });
    this.composeReady(this.pose, 0);
    this.blend.out.copy(this.pose);
    this.blend.start(0.001);
    this.solve(1);
  }

  /** Distance from pelvis to wrist with the body fully extended. */
  private get stretch(): number {
    const { rig } = this;
    return rig.restPos[rig.b.L.upperarm]!.y - rig.restPos[rig.b.hips]!.y + rig.len.upperarm + rig.len.forearm + 0.1;
  }

  /** Commit to a save. Irreversible: returns false when already committed. */
  startDive(tx: number, ty: number, speed: number): boolean {
    if (this.phase !== 'ready') return false;
    const p = this.blend.out.pelvis;
    const dx = tx - p.x;
    const dist = Math.abs(dx);
    const y = clamp(ty, 0.08, 2.75);
    const R = this.stretch;
    const standing = dist < 0.5;
    const high = clamp((y - 0.3) / 1.9, 0, 1);
    const target = new Vector3(tx, y, this.z + 0.42);
    let d: Dive;
    if (standing) {
      const crouched = p.y;
      const needRise = Math.max(0, y - (crouched + R * 0.93));
      const vy = Math.min(3.1, Math.sqrt(2 * PHYSICS.gravity * needRise) * 1.05);
      d = { dir: Math.sign(dx) || 1, target, start: p.clone(), push: vy > 0.3 ? 0.26 : 0.22, vx: 0, vy, y0: y < 0.75 ? lerp(0.42, 0.66, y / 0.75) : vy > 0.3 ? this.rig.hipHeight - 0.03 : this.rig.hipHeight - 0.09, reach: 0, land: Infinity, lean: clamp(dx * 0.5, -0.3, 0.3), standing: true, style: y < 0.5 && dist > 0.2 ? 'foot' : 'twoHands' };
      d.reach = d.push + (vy > 0.3 ? (vy / PHYSICS.gravity) * 0.9 : 0.02);
    } else {
      // Pelvis height when the hands arrive, and the lateral reach left over at that height.
      const hp = clamp(0.3 + (y - 0.25) * 0.44, 0.27, 1.14);
      const rx = Math.sqrt(Math.max(0.04, (R * 0.98) ** 2 - (y - hp) ** 2));
      const travel = Math.max(0.12, dist - rx);
      const push = lerp(0.17, 0.25, clamp(travel / 1.8, 0, 1));
      const vx = clamp(travel / (push / 2.2 + 0.2), 1.5, speed);
      const fly = clamp((travel - (vx * push) / 2.2) / vx, 0.05, 0.6);
      const y0 = lerp(0.56, 0.94, high);
      const vy = clamp((hp - y0) / fly + 0.5 * PHYSICS.gravity * fly, -1.6, 3.1);
      const drop = y0 - LIE;
      const airtime = (vy + Math.sqrt(vy * vy + 2 * PHYSICS.gravity * drop)) / PHYSICS.gravity;
      d = { dir: Math.sign(dx), target, start: p.clone(), push, vx, vy, y0, reach: push + fly, land: push + airtime, lean: clamp(Math.atan2(rx, y - hp), 0.5, 1.62), standing: false, style: dist - rx > ONE_HAND ? 'oneHand' : 'twoHands' };
    }
    this.dive = d;
    this.diveTime = 0;
    this.phase = 'dive';
    this.gesture = 'none';
    this.t = 0;
    this.blend.start(0.12);
    return true;
  }

  /** In-flight hand correction toward where the ball is seen to be going: slow and short, like a real one. */
  guide(x: number, y: number, dt: number): void {
    const d = this.dive;
    if (!d || this.phase !== 'dive') return;
    const limit = d.standing ? 0.6 : 0.65;
    _v.set(clamp(x, d.start.x + (d.standing ? -0.75 : d.dir > 0 ? 0.2 : -9), d.start.x + (d.standing ? 0.75 : d.dir > 0 ? 9 : -0.2)), clamp(y, 0.08, 2.75), d.target.z).sub(d.target);
    const step = Math.min(_v.length(), 4.5 * dt);
    if (this.correction + step > limit || step === 0) return;
    this.correction += step;
    d.target.add(_v.setLength(step));
  }
  private correction = 0;

  react(r: KeeperReaction): void {
    this.reaction = r;
    if (this.phase === 'ready') this.phase = 'react';
    this.t = 0;
  }

  update(dt: number): void {
    this.clock += dt;
    this.t += dt;
    const p = this.pose;
    if (this.gesture !== 'none' && this.gesture !== this.shown) {
      this.shown = this.gesture;
      this.gestureT = 0;
    }
    this.gestureT += dt;
    this.gestureW += ((this.gesture === 'none' ? 0 : 1) - this.gestureW) * damp(9, dt);
    if (this.holding) this.hold = Math.min(1, this.hold + dt * 2.6);
    switch (this.phase) {
      case 'ready':
      case 'react':
        this.correction = 0;
        this.shuffle(dt);
        this.composeReady(p, dt);
        if (this.phase === 'react') this.reactStanding(p);
        break;
      case 'dive': {
        this.diveTime += dt;
        const d = this.dive!;
        if (d.standing) this.composeStandingSave(p, d);
        else this.composeDive(p, d);
        if (this.diveTime > (d.standing ? d.reach + 0.75 : d.land + 0.75)) {
          this.phase = d.standing ? 'react' : 'down';
          this.t = 0;
          if (d.standing) {
            this.x = this.blend.out.pelvis.x;
            this.settleFeet();
            this.blend.start(0.4);
          }
        }
        break;
      }
      case 'down':
        this.diveTime += dt;
        this.composeDive(p, this.dive!);
        if (this.reaction === 'slapGround') this.slap(p);
        if (this.t > 0.9) {
          this.phase = 'recover';
          this.t = 0;
          this.x = this.blend.out.pelvis.x - this.dive!.dir * 0.05;
          this.z = this.blend.out.pelvis.z;
          this.lastPelvis.copy(this.blend.out.pelvis);
          this.blend.start(0.7);
        }
        break;
      case 'recover':
        this.composeRecover(p, this.t);
        if (this.t > 1.75) {
          this.phase = 'react';
          this.settleFeet();
          this.blend.start(0.45);
        }
        break;
    }
    p.grip.w = 0;
    if (this.hold > 0) this.cradle(p);
    this.solve(dt);
  }

  private solve(dt: number): void {
    const { rig } = this;
    solveBody(rig, this.ground.apply(this.blend.update(dt, this.pose), dt));
    // Hips, knees and elbows rest on the turf, never in it.
    const deep = penetration(rig);
    this.lift += (deep - this.lift) * (deep > this.lift ? 1 - Math.exp(-90 * dt) : 1 - Math.exp(-14 * dt));
    if (this.lift < 1e-4) return;
    rig.root.y += this.lift;
    for (const j of rig.pos) j.y += this.lift;
  }

  /** The moment of the save, from the motion itself. */
  get savePhase(): SavePhase {
    const d = this.dive;
    if (this.phase === 'ready') return this.focus > 0.5 ? 'anticipation' : 'ready';
    if (this.phase === 'recover' || this.phase === 'react') return 'recovery';
    if (!d) return 'ready';
    const t = this.diveTime;
    if (t < d.push * 0.45) return 'weightTransfer';
    if (t < d.push) return 'pushOff';
    if (t < d.reach - 0.06) return 'extension';
    if (t < Math.min(d.land, d.reach + 0.1)) return 'interception';
    if (t < d.land + 0.1) return 'landing';
    return t < d.land + d.vx / SLIDE ? 'sliding' : 'grounded';
  }

  private settleFeet(): void {
    for (const s of SIDES) {
      const x = this.x + lat(s) * 0.3;
      Object.assign(this.feet[s], { x, from: x, to: x, t: 1 });
    }
  }

  /** Sidestep: the trailing foot closes, the leading foot reaches, feet never drag. */
  private shuffle(dt: number): void {
    const want = clamp(this.move, -1, 1) * KEEPER.shuffleSpeed;
    this.vx += (want - this.vx) * damp(7, dt);
    const nx = clamp(this.x + this.vx * dt, -KEEPER.maxLateral, KEEPER.maxLateral);
    if (nx === this.x) this.vx = 0;
    this.x = nx;
    const moving = (Math.abs(this.vx) > 0.12);
    for (const s of SIDES) {
      const f = this.feet[s];
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / 0.17);
        f.x = lerp(f.from, f.to, smooth(f.t));
        continue;
      }
      const other = this.feet[s === 'L' ? 'R' : 'L'];
      const home = this.x + lat(s) * 0.3 + this.vx * 0.14;
      const err = home - f.x;
      if (Math.abs(err) > (moving ? 0.13 : 0.05) && other.t >= 1) {
        f.from = f.x;
        f.to = home;
        f.t = 0;
      }
    }
  }

  private composeReady(p: BodyPose, _dt: number): void {
    const { rig, clock } = this;
    const fo = this.focus;
    // Bouncing on the balls of the feet until the ball is about to be struck.
    const bounce = Math.sin(clock * 6.2) * (1 - fo);
    const sway = Math.sin(clock * 1.9) * 0.035 * (1 - fo);
    const crouch = KEEPER.crouch + 0.09 * fo;
    p.pelvis.set(this.x + sway, rig.hipHeight - crouch + bounce * 0.016, this.z - 0.06 - 0.03 * fo);
    p.pelvisQ.setFromAxisAngle(X, 0.3 + 0.12 * fo);
    p.pelvisQ.premultiply(_q.setFromAxisAngle(Z, -this.vx * 0.05));
    p.spine.set(0.22 + 0.1 * fo, 0, this.vx * 0.05);
    p.look.copy(this.lookAt);
    p.lookW = 1;
    p.head.set(0, 0, 0);
    for (const s of SIDES) {
      const f = this.feet[s];
      const lift = f.t < 1 ? bump(0, 1, f.t) * 0.055 : 0;
      placeFoot(rig, p.foot[s], s, f.x, lift, this.z + 0.02, lat(s) * 0.3, 0.12 + 0.1 * fo + Math.max(0, bounce) * 0.1);
      p.foot[s].pin = f.t < 1 ? 0 : 1;
      p.foot[s].kneeOut = 0.25;
      const a = p.arm[s];
      const live = Math.sin(clock * 3.1 + (s === 'L' ? 0 : 1.7)) * 0.03;
      a.pos.set(0.36 + 0.08 * fo, -0.44 + live + 0.05 * fo, 0.52 + live * 0.5);
      a.elbow.set(0.75, -0.55, -0.6);
      a.palm.set(-lat(s) * 0.25, 0.1, 1);
      a.palmW = 0.9;
      a.worldW = 0;
      a.curl = 0.16;
      a.spread = 0.8;
      a.shrug = 0;
    }
    if (this.gestureW > 0.01) this.gestureLayer(p, this.gestureW);
  }

  private gestureLayer(p: BodyPose, w: number): void {
    const t = this.gestureT;
    for (const s of SIDES) {
      const a = p.arm[s];
      const m = lat(s);
      switch (this.shown) {
        case 'raise':
          a.pos.lerp(_v.set(0.42, 0.88, 0.12), w);
          a.elbow.lerp(_v.set(1, 0.2, -0.3), w);
          a.palm.lerp(_v.set(0, 0, 1), w);
          break;
        case 'point':
          if (m === Math.sign(this.gestureSide)) {
            a.pos.lerp(_v.set(0.93, 0.02 + 0.03 * Math.sin(t * 9), 0.25), w);
            a.curl = lerp(a.curl, 0.55, w);
            a.palm.lerp(_v.set(0, -1, 0.2), w);
          }
          break;
        case 'distract': {
          // Big alternating arm waves with side steps of the hips.
          const k = Math.sin(t * 8 + (s === 'L' ? 0 : Math.PI));
          a.pos.lerp(_v.set(0.72, 0.35 + 0.45 * k, 0.2), w);
          a.elbow.lerp(_v.set(0.8, -0.5, -0.4), w);
          break;
        }
        case 'intimidate': {
          // Slap the gloves together, then spread wide.
          const clap = Math.max(0, Math.sin(t * 7)) * (t < 1.35 ? 1 : 0);
          a.pos.lerp(_v.set(lerp(0.85, -0.16, clap), lerp(0.12, -0.02, clap), lerp(0.3, 0.62, clap)), w);
          a.palm.lerp(_v.set(-m, 0, 0.3 + (1 - clap)), w);
          break;
        }
        default:
      }
    }
    if (this.shown === 'raise' || this.shown === 'intimidate') {
      p.pelvis.y += 0.07 * w;
      p.pelvisQ.slerp(_q.identity(), 0.6 * w);
      p.spine.x *= 1 - 0.8 * w;
    }
    if (this.shown === 'distract') p.pelvis.x += Math.sin(t * 8) * 0.06 * w;
  }

  /** Pelvis path of a committed dive at time t: position and whether it is airborne. */
  pathAt(d: Dive, t: number, out: Vector3): Vector3 {
    const g = PHYSICS.gravity;
    if (t <= d.push) {
      const u = clamp(t / d.push, 0, 1);
      const u2 = u * u;
      const u3 = u2 * u;
      const y = (2 * u3 - 3 * u2 + 1) * d.start.y + (-2 * u3 + 3 * u2) * d.y0 + (u3 - u2) * d.vy * d.push;
      return out.set(d.start.x + (d.dir * d.vx * d.push * Math.pow(u, 2.2)) / 2.2, y, d.start.z + 0.05 * u);
    }
    const base = (d.vx * d.push) / 2.2;
    const tf = Math.min(t, d.land) - d.push;
    let s = base + d.vx * tf;
    const y = Math.max(LIE, d.y0 + d.vy * tf - 0.5 * g * tf * tf);
    if (t > d.land) {
      // Sliding on wet grass: constant friction deceleration.
      const mu = SLIDE;
      const slide = Math.min(t - d.land, d.vx / mu);
      s += d.vx * slide - 0.5 * mu * slide * slide;
    }
    return out.set(d.start.x + d.dir * s, y, d.start.z + 0.05 + 0.18 * ramp(d.push, d.land, t));
  }

  private composeDive(p: BodyPose, d: Dive): void {
    const { rig } = this;
    const t = this.diveTime;
    const lead: Side = d.dir > 0 ? 'L' : 'R';
    this.pathAt(d, t, p.pelvis);
    const landed = ramp(d.land - 0.05, d.land + 0.16, t);
    // Lean builds through the push, completes as the hands arrive, and flattens on landing.
    const early = Math.pow(ramp(0, d.reach * 1.05, t), 1.15);
    const lean = lerp(d.lean * early, 1.5, ramp(d.reach, d.land + 0.06, t));
    p.pelvisQ.setFromAxisAngle(Z, -d.dir * lean);
    // Chest stays open to the ball in flight; the body rolls slightly forward onto the grass.
    p.pelvisQ.multiply(_q.setFromAxisAngle(Y, -d.dir * (0.12 * early - 0.32 * landed)));
    p.pelvisQ.multiply(_q.setFromAxisAngle(X, lerp(0.42 * (1 - early), 0.12, landed)));
    // Landing compression passes hip, ribs, shoulder.
    p.spine.set(0.12 + 0.12 * landed, 0, d.dir * -0.0 + -d.dir * lerp(0.22 * early, -0.1, landed));
    p.look.copy(d.target).lerp(this.lookAt, 0.55);
    p.lookW = 0.9;
    p.head.set(0, 0, 0);

    for (const s of SIDES) {
      const isLead = s === lead;
      const m = lat(s);
      const f = p.foot[s];
      const home = this.feet[s].x;
      const release = isLead ? d.push : d.push * 0.72;
      // Free-leg shape in pelvis space: bottom knee drives forward, top leg trails long.
      const relax = ramp(d.push, d.push + 0.3, t);
      const down = landed;
      if (isLead) _v.set(m * 0.12, lerp(-0.86, -0.62, relax), lerp(-0.02, -0.12, relax) + 0.05 * down);
      else _v.set(m * lerp(0.16, 0.26, relax) - m * 0.12 * down, lerp(-0.84, -0.74, relax) + 0.02 * down, lerp(-0.12, -0.22, relax) + 0.22 * down);
      _v.applyQuaternion(p.pelvisQ).add(p.pelvis);
      _v.y = Math.max(_v.y, isLead ? 0.07 : 0.12);
      _q.copy(p.pelvisQ).multiply(FREE_FOOT);
      if (t < release) {
        const step = isLead ? d.dir * 0.14 : 0;
        const k = smooth(t / (d.push * 0.5));
        const x = home + step * k;
        const lift = isLead && t < d.push * 0.5 ? bump(0, 1, k) * 0.05 : 0;
        const heel = isLead ? 0.75 * ramp(d.push * 0.6, d.push, t) : 0.85 * ramp(0.05, release, t);
        placeFoot(rig, f, s, x, lift, this.z + 0.02, m * 0.3 + (isLead ? d.dir * 0.35 * k : 0), Math.max(0.1, heel));
        f.pin = lift > 0.002 ? 0 : 1;
        f.kneeOut = 0.15;
      } else {
        const x = home + (isLead ? d.dir * 0.14 : 0);
        placeFoot(rig, f, s, x, 0, this.z + 0.02, m * 0.3 + (isLead ? d.dir * 0.35 : 0), isLead ? 0.75 : 0.85);
        const k = ramp(release, release + (isLead ? 0.26 : 0.22), t);
        f.pos.lerp(_v, k);
        f.q.slerp(_q, k);
        f.toeBend *= 1 - k;
        f.pin = 0;
        f.kneeOut = 0.1;
      }
      this.reachArm(p, s, d, t, isLead);
    }
  }

  private reachArm(p: BodyPose, s: Side, d: Dive, t: number, isLead: boolean): void {
    const a = p.arm[s];
    const m = lat(s);
    // Loading: arms gather low and in front before they extend.
    const load = bump(0, d.push * 1.1, t);
    a.pos.set(0.34 + 0.06 * load, -0.5 - 0.12 * load, 0.5);
    a.elbow.set(0.8, -0.4, -0.45);
    a.curl = 0.14;
    a.spread = 1;
    a.shrug = 0.14 * ramp(d.push * 0.5, d.reach, t);
    const landed = ramp(d.land - 0.02, d.land + 0.2, t);
    const T = d.target;
    // Hands work as a pair, one just behind the other along the line of the body.
    const gap = 0.12;
    const vertical = clamp(1 - Math.abs(T.x - d.start.x) * 0.5, 0, 1);
    a.world.set(T.x - (d.standing ? 0 : d.dir * 0.06) + m * gap * (d.standing ? 1 : vertical), T.y + (d.standing ? 0 : isLead ? -gap : gap) * (1 - vertical), T.z);
    // Once grounded the arms travel with the body instead of staying glued to a point in space.
    if (!d.standing && t > d.reach) {
      const now = this.pathAt(d, t, _v).x;
      const then = this.pathAt(d, d.reach, _w).x;
      // The ball has gone by: hands ride with the body instead of hanging in the air where it was.
      a.world.x += (now - then) * Math.max(landed, ramp(d.reach + 0.03, d.reach + 0.14, t));
      a.world.y = lerp(a.world.y, isLead ? 0.09 : 0.24, ramp(Math.max(d.reach, d.land - 0.08), Math.max(d.reach, d.land) + 0.14, t));
    }
    let spare = 1;
    if (d.style === 'oneHand') {
      // At full stretch one hand goes: the upper one for a high ball, the lower one for a low ball.
      const chosen = isLead === T.y < 1.05;
      if (chosen) a.world.lerp(_w.set(T.x, T.y, T.z), ramp(d.push * 0.6, d.reach, t) * (1 - landed));
      else {
        // The other arm folds in front of the chest and cushions the fall.
        const k = ramp(d.push * 0.4, d.reach, t);
        a.pos.lerp(_w.set(0.3, isLead ? -0.35 : -0.15, 0.55), k);
        spare = 1 - k * (1 - 0.6 * landed);
      }
    }
    a.world.y = Math.max(a.world.y, 0.09);
    a.worldW = isLead || d.standing ? ramp(d.push * 0.25, Math.max(d.push * 0.9, d.reach * 0.85), t) : ramp(d.push * 0.4, d.reach * 0.95, t);
    a.worldW *= spare;
    a.palm.set(-d.dir * 0.15, d.standing && T.y < 0.8 ? 0.35 : 0, 1);
    a.palmW = 0.95;
  }

  private composeStandingSave(p: BodyPose, d: Dive): void {
    const { rig } = this;
    const t = this.diveTime;
    const T = d.target;
    const k = ramp(0, d.push, t);
    const low = clamp((0.95 - T.y) / 0.7, 0, 1);
    const back = ramp(d.reach + 0.35, d.reach + 0.8, t);
    let y: number;
    if (d.vy > 0.3) {
      const tf = clamp(t - d.push, 0, (2 * d.vy) / PHYSICS.gravity);
      y = t < d.push ? lerp(d.start.y, d.y0, Math.pow(k, 2)) - 0.05 * bump(0, d.push * 0.8, t) : d.y0 + d.vy * tf - 0.5 * PHYSICS.gravity * tf * tf;
      if (t > d.push + (2 * d.vy) / PHYSICS.gravity) y -= 0.1 * bump(0, 0.4, t - d.push - (2 * d.vy) / PHYSICS.gravity);
    } else y = lerp(d.start.y, d.y0, k);
    p.pelvis.set(d.start.x + (T.x - d.start.x) * 0.5 * k, y, d.start.z - 0.05 * low * k);
    p.pelvisQ.setFromAxisAngle(X, lerp(0.34, lerp(0.05, 0.5, low), k));
    p.pelvisQ.premultiply(_q.setFromAxisAngle(Z, -d.lean * k));
    p.spine.set(lerp(0.25, lerp(0.02, 0.62, low), k), 0, -d.lean * 0.6 * k);
    p.look.copy(T).setZ(T.z + 1.2);
    p.lookW = 0.8;
    p.head.set(0, 0, 0);
    const air = d.vy > 0.3 ? Math.max(0, y - d.y0) : 0;
    for (const s of SIDES) {
      const f = p.foot[s];
      const m = lat(s);
      const step = clamp(T.x - d.start.x, -0.35, 0.35) * (m === d.dir ? 0.7 : 0.35) * smooth(t / 0.18);
      placeFoot(rig, f, s, this.feet[s].x + step + m * 0.06 * low * k, air + (m === d.dir ? bump(0, 0.18, t) * 0.04 : 0), this.z + 0.02, m * lerp(0.3, 0.55, low), lerp(0.12, 0.55, Math.min(1, air * 4)) + 0.25 * low * k);
      f.pin = air > 0 ? 0 : 1;
      f.kneeOut = 0.25 + 0.3 * low * k;
      if (d.style === 'foot' && m === d.dir) {
        // The near leg shoots out along the turf, toes up, while the other one carries the body.
        const out = ramp(0.03, d.push, t) * (1 - ramp(d.reach + 0.3, d.reach + 0.75, t));
        placeFoot(rig, FOOT_SAVE.foot[s], s, T.x + d.dir * 0.05, 0.02, d.target.z - 0.02, d.dir * 0.95, -0.4);
        f.pos.lerp(FOOT_SAVE.foot[s].pos, out);
        f.q.slerp(FOOT_SAVE.foot[s].q, out);
        f.toeBend *= 1 - out;
        f.pin = out > 0.02 ? 0 : 1;
        p.pelvis.y -= 0.12 * out;
        p.pelvis.x -= d.dir * 0.05 * out;
      }
      this.reachArm(p, s, d, t, m === d.dir);
      p.arm[s].worldW *= 1 - back * (this.holding ? 0 : 1);
    }
  }

  /** Lying -> up through one knee -> standing. */
  private composeRecover(p: BodyPose, t: number): void {
    const d = this.dive!;
    const { rig } = this;
    const kneel = ramp(0, 0.75, t);
    const stand = ramp(0.75, 1.6, t);
    const o = this.lastPelvis;
    p.pelvis.set(this.x, lerp(lerp(o.y, 0.52, kneel), rig.hipHeight - 0.05, stand), o.z);
    p.pelvisQ.setFromAxisAngle(Z, -d.dir * 1.45 * (1 - kneel));
    p.pelvisQ.multiply(_q.setFromAxisAngle(X, lerp(0.35, 0.05, stand) + 0.35 * bump(0.6, 1.4, t)));
    p.spine.set(0.3 * (1 - stand) + 0.1, 0, d.dir * 0.25 * bump(0, 0.9, t));
    p.look.set(this.x, 0.9, 9);
    p.lookW = 0.6 * kneel;
    const up: Side = d.dir > 0 ? 'R' : 'L';
    for (const s of SIDES) {
      const f = p.foot[s];
      const m = lat(s);
      f.pin = 0;
      f.kneeOut = 0.15;
      if (s === up) placeFoot(rig, f, s, this.x + m * 0.24, 0, o.z + lerp(0.34, 0.08, stand), m * 0.2, 0);
      else {
        // The knee is down: foot behind, then it steps through.
        placeFoot(rig, f, s, this.x + m * 0.17, bump(0.8, 1.5, t) * 0.08, o.z + lerp(-0.42, 0.06, stand), m * 0.12, lerp(1.25, 0, stand));
      }
      const a = p.arm[s];
      const push = bump(0.05, 0.8, t);
      a.worldW = 0;
      a.palmW = 0;
      a.curl = 0.35;
      a.spread = 0.2;
      a.shrug = 0;
      a.elbow.set(0.4, -0.3, -1);
      a.pos.set(0.3, -0.85, 0.12 + 0.2 * (1 - stand));
      if (s !== up) {
        // Lower hand presses into the turf.
        a.world.set(this.x + d.dir * 0.42, 0.09, o.z + 0.28);
        a.worldW = push;
        a.palm.set(0, -1, 0);
        a.palmW = push;
      }
    }
  }

  private reactStanding(p: BodyPose): void {
    const t = this.t;
    const w = ramp(0, 0.5, t);
    p.pelvis.y += (KEEPER.crouch - 0.03) * w;
    p.pelvisQ.slerp(_q.identity(), 0.8 * w);
    p.spine.x *= 1 - 0.7 * w;
    for (const s of SIDES) {
      const a = p.arm[s];
      a.palmW *= 1 - w;
      p.foot[s].kneeOut *= 1 - w * 0.6;
      switch (this.reaction) {
        case 'roar':
        case 'fist': {
          const pump = Math.max(0, Math.sin(t * 7)) * (1 - ramp(1.8, 2.6, t));
          a.pos.lerp(_v.set(0.42, -0.2 + 0.25 * pump, 0.5), w);
          a.elbow.lerp(_v.set(0.8, -0.8, -0.2), w);
          a.curl = lerp(a.curl, 1.2, w);
          a.spread *= 1 - w;
          break;
        }
        case 'dejected':
          a.pos.lerp(_v.set(0.24, -0.9, 0.1), w);
          a.elbow.lerp(_v.set(0.4, -0.2, -1), w);
          a.curl = 0.4;
          a.spread *= 1 - w;
          break;
        default:
          a.pos.lerp(_v.set(0.26, -0.88, 0.14), w);
          a.elbow.lerp(_v.set(0.4, -0.2, -1), w);
          a.curl = 0.35;
          a.spread *= 1 - w;
      }
    }
    if (this.reaction === 'roar') {
      p.spine.x += 0.2 * w;
      p.head.x -= 0.25 * w;
    }
    if (this.reaction === 'dejected' || this.reaction === 'slapGround') {
      p.lookW = 1 - w;
      p.head.x += 0.55 * w;
      p.spine.x += 0.15 * w;
    }
  }

  private slap(p: BodyPose): void {
    const s: Side = this.dive!.dir > 0 ? 'R' : 'L';
    const hit = Math.abs(Math.sin(this.t * 6)) * (this.t < 1 ? 1 : 0);
    p.arm[s].world.y = 0.1 + 0.35 * hit;
  }

  /** Both arms wrap the caught ball against the chest. */
  private cradle(p: BodyPose): void {
    const w = smooth(this.hold);
    for (const s of SIDES) {
      const a = p.arm[s];
      a.worldW *= 1 - w;
      a.pos.lerp(_v.set(-0.08, s === 'L' ? -0.34 : -0.22, 0.5), w);
      a.elbow.lerp(_v.set(0.9, -0.5, 0), w);
      a.palm.lerp(_v.set(0, 0, -1).applyQuaternion(p.pelvisQ), w);
      a.palmW = lerp(a.palmW, 0.5, w);
      a.curl = lerp(a.curl, 0.5, w);
      a.spread = lerp(a.spread, 0.3, w);
    }
    p.spine.x += 0.25 * w;
    p.grip.w = w;
    this.ballInHands(p.grip.centre);
  }

  /** Where a held ball sits: between the palms. */
  ballInHands(out: Vector3): Vector3 {
    const { rig } = this;
    const q = _q2.copy(rig.world[rig.b.chest]!);
    out.set(0, 0, 0);
    for (const s of SIDES) {
      const h = rig.b[s];
      out.add(_v.copy(rig.palm[s]).multiplyScalar(0.12).addScaledVector(rig.handDir[s], 0.07).applyQuaternion(rig.world[h.hand]!).add(rig.pos[h.hand]!));
    }
    out.multiplyScalar(0.5);
    // Against the chest once cradled.
    _v.set(0, 0.02, 0.3).applyQuaternion(q).add(rig.pos[rig.b.spine1]!);
    return out.lerp(_v, smooth(this.hold) * 0.6);
  }
}
const _w = new Vector3();
const FOOT_SAVE = new BodyPose();
const _q2 = new Quaternion();
const FREE_FOOT = new Quaternion().setFromAxisAngle(X, 0.7);
