import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { BALL, GOAL, PHYSICS, SURFACE } from '../core/config';
import { aeroForce } from './aero';
import { judgeLine, type LineCall } from './goalJudge';
import { GoalNet } from './net';

let ready: Promise<void> | null = null;
/** rapier3d-compat embeds its WASM, which must be initialised once before any world is created. */
export const initPhysics = (): Promise<void> => (ready ??= RAPIER.init());

export type ContactKind = 'ground' | 'post' | 'crossbar' | 'stanchion' | 'keeper' | 'net';

export interface Contact {
  kind: ContactKind;
  /** Which keeper body part, when kind is 'keeper'. */
  part?: string;
  /** Ball speed change in this tick, m/s: a proxy for how hard the hit was. */
  strength: number;
  /** Ball velocity immediately before the contact. */
  incoming: Vector3;
  position: Vector3;
}

export interface KinematicPart {
  name: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

/** The other goal line. */
export const PITCH_LENGTH = 105;
const TAG_GROUPS = 0x0001ffff;

export class PhysicsWorld {
  readonly ballPos = new Vector3();
  readonly ballPrev = new Vector3();
  readonly ballVel = new Vector3();
  readonly ballSpin = new Vector3();
  readonly ballQuat = new Quaternion();
  readonly ballPrevQuat = new Quaternion();
  readonly net = new GoalNet();
  /** The net at the other end, simulated in the near goal's own frame and turned half round the centre spot. */
  readonly farNet = new GoalNet();
  private readonly turnedPos = new Vector3();
  private readonly turnedVel = new Vector3();
  readonly contacts: Contact[] = [];
  lineCall: LineCall | null = null;
  /** Ball is attached to something (hands, or waiting on the spot) and is not simulated. */
  held = true;
  time = 0;

  private readonly world: RAPIER.World;
  private readonly events: RAPIER.EventQueue;
  private readonly ball: RAPIER.RigidBody;
  private readonly ballCollider: RAPIER.Collider;
  private readonly tags = new Map<number, { kind: ContactKind; part?: string }>();
  private readonly force = new Vector3();
  private readonly before = new Vector3();
  private netContact = false;
  private readonly parts: KinematicPart[] = [];

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -PHYSICS.gravity, z: 0 });
    this.world.timestep = PHYSICS.dt;
    this.world.maxCcdSubsteps = 4;
    this.events = new RAPIER.EventQueue(true);

    this.fixed(RAPIER.ColliderDesc.cuboid(60, 0.5, 90), 0, -0.5, PITCH_LENGTH / 2, SURFACE.grass, 'ground');
    const r = GOAL.postRadius;
    const px = GOAL.width / 2 + r;
    for (const far of [false, true]) {
      const at = (z: number) => (far ? PITCH_LENGTH - z : z);
      for (const s of [-1, 1]) this.fixed(RAPIER.ColliderDesc.cylinder(GOAL.height / 2 + r, r), s * px, GOAL.height / 2 + r, at(r), SURFACE.post, 'post');
      const bar = RAPIER.ColliderDesc.cylinder(px, r).setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2));
      this.fixed(bar, 0, GOAL.height + r, at(r), SURFACE.post, 'crossbar');
      for (const s of [-1, 1])
        this.fixed(RAPIER.ColliderDesc.cylinder(GOAL.height / 2, 0.03), s * (px + 0.12), GOAL.height / 2, at(-GOAL.netDepthTop - 0.75), SURFACE.post, 'stanchion');
    }

    this.ball = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, BALL.radius, GOAL.spotZ).setCcdEnabled(true).setLinearDamping(0).setAngularDamping(BALL.spinDecay).setCanSleep(false),
    );
    // Hollow sphere inertia (2/3 m r^2): a football spins up differently from a solid ball.
    const inertia = (2 / 3) * BALL.mass * BALL.radius ** 2;
    this.ballCollider = this.world.createCollider(
      RAPIER.ColliderDesc.ball(BALL.radius)
        .setMassProperties(BALL.mass, { x: 0, y: 0, z: 0 }, { x: inertia, y: inertia, z: inertia }, { x: 0, y: 0, z: 0, w: 1 })
        .setRestitution(0)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setFriction(1)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setCollisionGroups(TAG_GROUPS),
      this.ball,
    );
    this.placeBall(new Vector3(0, BALL.radius, GOAL.spotZ));
  }

  private fixed(desc: RAPIER.ColliderDesc, x: number, y: number, z: number, s: { restitution: number; friction: number }, kind: ContactKind): void {
    const c = this.world.createCollider(desc.setTranslation(x, y, z).setRestitution(s.restitution).setFriction(s.friction));
    this.tags.set(c.handle, { kind });
  }

  /** A capsule that follows an animated bone. Velocity is derived by Rapier from successive poses. */
  addKinematicCapsule(name: string, halfLength: number, radius: number, surface: { restitution: number; friction: number }): KinematicPart {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -5, 0));
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(halfLength, radius).setRestitution(surface.restitution).setFriction(surface.friction),
      body,
    );
    this.tags.set(collider.handle, { kind: 'keeper', part: name });
    const part = { name, body, collider };
    this.parts.push(part);
    return part;
  }

  /** Remove every keeper capsule, ready for the other goalkeeper. */
  clearKinematic(): void {
    for (const p of this.parts) {
      this.tags.delete(p.collider.handle);
      this.world.removeRigidBody(p.body);
    }
    this.parts.length = 0;
  }

  /** Teleport and hold the ball. Only valid between penalties or while a character carries it. */
  placeBall(p: Vector3, q?: Quaternion): void {
    this.held = true;
    this.ball.setEnabled(false);
    this.ballPrev.copy(this.ballPos.lengthSq() === 0 ? p : this.ballPos);
    this.ballPos.copy(p);
    this.ballPrevQuat.copy(this.ballQuat);
    if (q) this.ballQuat.copy(q);
    this.ballVel.set(0, 0, 0);
    this.ballSpin.set(0, 0, 0);
    this.lineCall = null;
  }

  /** Snap without interpolation, e.g. at the start of a new penalty. */
  resetBall(p: Vector3): void {
    this.placeBall(p);
    this.ballPrev.copy(p);
    this.ballPrevQuat.copy(this.ballQuat);
    this.net.reset();
    this.farNet.reset();
    this.netContact = false;
  }

  /** Strike: from here on only forces and collisions move the ball. */
  launch(velocity: Vector3, spin: Vector3): void {
    this.held = false;
    this.ball.setEnabled(true);
    this.ball.setTranslation(this.ballPos, true);
    this.ball.setRotation(this.ballQuat, true);
    this.ballVel.copy(velocity).clampLength(0, BALL.maxSpeed);
    this.ballSpin.copy(spin).clampLength(0, BALL.maxSpin);
    this.ball.setLinvel(this.ballVel, true);
    this.ball.setAngvel(this.ballSpin, true);
  }

  step(): void {
    this.contacts.length = 0;
    this.lineCall = null;
    this.time += PHYSICS.dt;
    if (!this.held) {
      aeroForce(this.ballVel, this.ballSpin, this.force);
      this.ball.resetForces(true);
      this.ball.addForce(this.force, true);
    }
    this.before.copy(this.ballVel);
    if (!this.held) {
      this.ballPrev.copy(this.ballPos);
      this.ballPrevQuat.copy(this.ballQuat);
    }
    this.world.step(this.events);
    if (this.held) {
      this.events.clear();
      this.stepNets();
      return;
    }
    this.ballPos.copy(this.ball.translation() as Vector3);
    this.ballVel.copy(this.ball.linvel() as Vector3);
    this.ballSpin.copy(this.ball.angvel() as Vector3);
    this.ballQuat.copy(this.ball.rotation() as Quaternion);

    this.events.drainCollisionEvents((a, b, started) => {
      const other = this.tags.get(a === this.ballCollider.handle ? b : a);
      if (!started || !other) return;
      this.contacts.push({ ...other, strength: this.force.subVectors(this.ballVel, this.before).length(), incoming: this.before.clone(), position: this.ballPos.clone() });
    });

    this.applyRolling();
    const impulse = this.stepNets();
    if (impulse > 0) {
      this.ball.setTranslation(this.ballPos, true);
      this.ball.setLinvel(this.ballVel, true);
      this.ballSpin.multiplyScalar(0.96);
      this.ball.setAngvel(this.ballSpin, true);
      if (!this.netContact) this.contacts.push({ kind: 'net', strength: this.before.length(), incoming: this.before.clone(), position: this.ballPos.clone() });
    }
    this.netContact = impulse > 0;
    this.lineCall = judgeLine(this.ballPrev, this.ballPos);
  }

  private stepNets(): number {
    const near = this.net.step(PHYSICS.dt, this.ballPos, this.ballVel);
    if (this.farNet.asleep && this.ballPos.z < PITCH_LENGTH - 1) return near;
    const p = this.turnedPos.set(-this.ballPos.x, this.ballPos.y, PITCH_LENGTH - this.ballPos.z);
    const v = this.turnedVel.set(-this.ballVel.x, this.ballVel.y, -this.ballVel.z);
    const far = this.farNet.step(PHYSICS.dt, p, v);
    if (far > 0) {
      this.ballPos.set(-p.x, p.y, PITCH_LENGTH - p.z);
      this.ballVel.set(-v.x, v.y, -v.z);
    }
    return near + far;
  }

  /** A boot, body or hand changes the ball's motion where it is. Position is never touched. */
  deflect(velocity: Vector3, spin: Vector3): void {
    if (this.held) return this.launch(velocity, spin);
    this.ballVel.copy(velocity).clampLength(0, BALL.maxSpeed);
    this.ballSpin.copy(spin).clampLength(0, BALL.maxSpin);
    this.ball.setLinvel(this.ballVel, true);
    this.ball.setAngvel(this.ballSpin, true);
  }

  private applyRolling(): void {
    if (this.ballPos.y > BALL.radius + 0.006 || Math.abs(this.ballVel.y) > 0.4) return;
    const v = Math.hypot(this.ballVel.x, this.ballVel.z);
    const loss = BALL.rollingDecel * PHYSICS.dt;
    const k = v <= loss ? 0 : (v - loss) / v;
    this.ballVel.x *= k;
    this.ballVel.z *= k;
    this.ball.setLinvel(this.ballVel, true);
    if (k === 0) this.ball.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  setPose(part: KinematicPart, p: Vector3, q: Quaternion, teleport = false): void {
    if (teleport) {
      part.body.setTranslation(p, true);
      part.body.setRotation(q, true);
    }
    part.body.setNextKinematicTranslation(p);
    part.body.setNextKinematicRotation(q);
  }

  dispose(): void {
    this.events.free();
    this.world.free();
  }
}
