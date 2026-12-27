import { Vector3 } from 'three';
import { KeeperMotion } from '../animation/keeperMotion';
import { ShooterMotion, type Reaction } from '../animation/shooterMotion';
import { Rig, type RigData } from '../characters/rig';
import { BALL, GOAL, KEEPER, PACING, PHYSICS, SHOT, type KeeperTuning, type ShotTiming } from '../core/config';
import { KeeperBody } from '../goalkeeper/keeperBody';
import { BallTracker, observe, type KeeperView } from '../goalkeeper/perception';
import type { Contact, PhysicsWorld } from '../physics/world';
import { groundHeight } from '../physics/ground';
import { clamp } from '../utils/math';
import { Emitter } from '../utils/emitter';
import type { Rng } from '../utils/rng';
import { AimController } from './aim';
import type { KeeperCommand, ShooterCommand } from './commands';
import { ComposureRing, composureRating, cycleDuration, type Capture, type Moment } from './composureRing';
import { dispersion, gradeTiming, strikeBall, strikeFor, classifyShot, unease, type Shot, type ShotIntent, type TimingGrade } from './shotModel';
import type { KickOutcome } from './shootout';
import type { PlayerProfile } from './teams';

export type PenaltyState =
  | 'BALL_PLACEMENT'
  | 'PLAYER_POSITIONING'
  | 'GOALKEEPER_PREPARATION'
  | 'READY'
  | 'AIMING'
  | 'POWER_CHARGING'
  | 'RUN_UP'
  | 'FOOT_PLANT'
  | 'KICK_CONTACT'
  | 'BALL_FLIGHT'
  | 'GOALKEEPER_REACTION'
  | 'SAVE_OR_GOAL_RESOLUTION'
  | 'PLAYER_REACTION';

/** The only legal moves between states. Anything else is a bug and throws. */
export const TRANSITIONS: Record<PenaltyState, PenaltyState[]> = {
  BALL_PLACEMENT: ['PLAYER_POSITIONING', 'GOALKEEPER_PREPARATION'],
  PLAYER_POSITIONING: ['GOALKEEPER_PREPARATION'],
  GOALKEEPER_PREPARATION: ['READY'],
  READY: ['AIMING', 'POWER_CHARGING'],
  AIMING: ['READY', 'POWER_CHARGING'],
  POWER_CHARGING: ['RUN_UP'],
  RUN_UP: ['FOOT_PLANT'],
  FOOT_PLANT: ['KICK_CONTACT'],
  KICK_CONTACT: ['BALL_FLIGHT'],
  BALL_FLIGHT: ['GOALKEEPER_REACTION', 'SAVE_OR_GOAL_RESOLUTION'],
  GOALKEEPER_REACTION: ['SAVE_OR_GOAL_RESOLUTION'],
  SAVE_OR_GOAL_RESOLUTION: ['PLAYER_REACTION'],
  PLAYER_REACTION: [],
};

/** How the goalkeeper got to it, read from which part of the body the ball actually hit. */
export type SaveKind = 'catch' | 'chestCatch' | 'parry' | 'oneHanded' | 'fingertip' | 'body' | 'foot' | 'reflex';
export type SaveHeight = 'low' | 'high' | null;

/** A body meeting the turf. Only for sound and pictures: nothing in the simulation listens. */
export interface GroundContact {
  kind: 'step' | 'plant' | 'boot' | 'push' | 'land' | 'slide';
  x: number;
  z: number;
  /** Direction and speed of the body part, m/s. */
  vx: number;
  vz: number;
  /** 0..1. */
  strength: number;
  yaw: number;
}

export interface PenaltyResult {
  outcome: KickOutcome;
  shot: Shot;
  timing: TimingGrade;
  timingError: number | null;
  /** What the ring gave, null in classic mode. */
  composure: Capture | null;
  power: number;
  caught: boolean;
  save: { kind: SaveKind; height: SaveHeight } | null;
  /** Where the ball was when it was decided. */
  end: Vector3;
  /** Peak speed off the boot, km/h. */
  kmh: number;
}

export interface PenaltyEvents {
  state: PenaltyState;
  whistle: undefined;
  footstep: { x: number; z: number; strength: number };
  ground: GroundContact;
  timing: { grade: TimingGrade | 'late'; error: number };
  composure: Capture;
  strike: Shot;
  contact: Contact;
  dive: { dir: number };
  caught: undefined;
  resolved: PenaltyResult;
}

export interface PenaltySetup {
  world: PhysicsWorld;
  takerRig: RigData;
  keeperRig: RigData;
  taker: PlayerProfile;
  keeperTuning: KeeperTuning;
  rng: Rng;
  pressure: number;
  fatigue: number;
  assist: number;
  shotTiming: ShotTiming;
  moment: Moment;
}

export const SPOT = new Vector3(0, BALL.radius, GOAL.spotZ);

/** One penalty, from ball in hand to reactions. Deterministic for a given seed and command stream. */
export class Penalty {
  state: PenaltyState = 'BALL_PLACEMENT';
  readonly events = new Emitter<PenaltyEvents>();
  readonly shooter: ShooterMotion;
  readonly keeper: KeeperMotion;
  readonly aim = new AimController();
  power = 0;
  timing: TimingGrade = 'none';
  timingError: number | null = null;
  shot: Shot | null = null;
  result: PenaltyResult | null = null;
  /** Current one-sigma placement error, metres: the accuracy circle. */
  sigma = 0.2;
  stateTime = 0;
  time = 0;
  /** Seconds since the strike. */
  sinceStrike = -1;
  startOffset = 0;
  /** Null in classic mode. Private to the taker: the goalkeeper never receives it. */
  readonly ring: ComposureRing | null;
  readonly unease: number;
  private readonly body: KeeperBody;
  private readonly eyes = new BallTracker();
  private touched = false;
  private woodwork = false;
  private caught = false;
  private catchT = 0;
  private readonly catchFrom = new Vector3();
  private readonly spot = SPOT.clone();
  private charged = false;
  private hesitation = 0;
  private readonly feetDown = { L: true, R: true };
  private readonly keeperFeet = { L: true, R: true };
  private save: { kind: SaveKind; height: SaveHeight } | null = null;
  private readonly toe = { now: new Vector3(), was: new Vector3(), best: Infinity, x: 0, z: 0, vx: 0, vz: 0, done: false };
  private diveT = 0;
  private slideT = 0;
  private away = 0;

  constructor(readonly setup: PenaltySetup) {
    const { world, taker } = setup;
    this.shooter = new ShooterMotion(new Rig(setup.takerRig), taker.foot, taker.style, this.spot);
    this.keeper = new KeeperMotion(new Rig(setup.keeperRig));
    this.unease = unease(taker, setup.pressure);
    this.ring = setup.shotTiming === 'ring' ? new ComposureRing(cycleDuration(composureRating(taker.composure), setup.moment)) : null;
    this.shooter.tension = this.unease;
    this.shooter.lookAt.set(0, 1.2, 0);
    world.clearKinematic();
    world.resetBall(this.spot);
    this.body = new KeeperBody(this.keeper.rig, world);
    this.shooter.startPlacement();
    world.placeBall(this.shooter.ballHeld.pos, this.shooter.ballHeld.q);
    world.ballPrev.copy(world.ballPos);
    this.aim.reset(setup.rng.range(0, 20));
  }

  private go(next: PenaltyState): void {
    if (!TRANSITIONS[this.state].includes(next)) throw new Error(`Illegal penalty transition ${this.state} -> ${next}`);
    this.state = next;
    this.stateTime = 0;
    this.events.emit('state', next);
  }

  /** Skip the walk-up: used by the confirm button and by simulations. */
  skipPreparation(): void {
    if (this.state !== 'BALL_PLACEMENT' && this.state !== 'PLAYER_POSITIONING') return;
    this.shooter.ballHeld.active = false;
    this.setup.world.resetBall(this.spot);
    this.shooter.startAtMark();
    this.go('GOALKEEPER_PREPARATION');
  }

  get canShoot(): boolean {
    return this.state === 'READY' || this.state === 'AIMING';
  }
  get live(): boolean {
    return this.state === 'BALL_FLIGHT' || this.state === 'GOALKEEPER_REACTION';
  }

  /** Before the press the ring counts as its best, so the accuracy circle shows what the kick could be. */
  intent(finesse: boolean, chip: boolean): ShotIntent {
    return { aim: this.aim.point, power: this.power, finesse, chip, timing: this.timing, composure: this.ring ? (this.ring.captured?.size ?? 0) : null, aimMotion: this.aim.motion, pressure: this.setup.pressure, fatigue: this.setup.fatigue, weakFoot: false };
  }

  /** What the goalkeeper can see right now. */
  view(): KeeperView {
    return observe(this.shooter, this.setup.world.ballPos, this.spot, this.setup.taker.foot);
  }

  tick(shoot: ShooterCommand, keep: KeeperCommand): void {
    const dt = PHYSICS.dt;
    const { world } = this.setup;
    this.time += dt;
    this.stateTime += dt;
    if (this.sinceStrike >= 0) this.sinceStrike += dt;

    this.updateShooter(shoot, dt);
    this.updateKeeper(keep, dt);
    this.body.sync();
    world.step();
    this.updateBall(dt);
  }

  private updateShooter(c: ShooterCommand, dt: number): void {
    const { shooter, aim, setup, ring } = this;
    ring?.update(dt);
    const steady = this.state === 'POWER_CHARGING' || this.state === 'RUN_UP' || this.state === 'FOOT_PLANT';
    const aimable = this.canShoot || steady;
    if (aimable) aim.update(dt, c.aimX, c.aimY, this.unease * (0.5 + 0.7 * this.power), setup.assist);

    switch (this.state) {
      case 'BALL_PLACEMENT':
        if (shooter.phase === 'retreat') this.go('PLAYER_POSITIONING');
        break;
      case 'PLAYER_POSITIONING':
        if (shooter.phase === 'ready') this.go('GOALKEEPER_PREPARATION');
        break;
      case 'GOALKEEPER_PREPARATION':
        if (this.stateTime >= PACING.keeperPreparation) {
          this.events.emit('whistle', undefined);
          ring?.activate();
          this.go('READY');
        }
        break;
      case 'READY':
      case 'AIMING': {
        if (Math.abs(c.startX) > 0.05) {
          this.startOffset = clamp(this.startOffset + c.startX * dt * 1.4, -1, 1);
          shooter.setMark(this.startOffset);
        }
        const aiming = Math.hypot(c.aimX, c.aimY) > 0.02;
        // With the ring only a fresh press counts: a button already held down when READY arrives selects nothing.
        if (ring ? c.kickPressedAgo !== null : c.kick) {
          const got = ring?.captureComposure(c.kickPressedAgo!);
          this.go('POWER_CHARGING');
          if (got) this.events.emit('composure', got);
        }
        else if (aiming && this.state === 'READY') this.go('AIMING');
        else if (!aiming && this.state === 'AIMING') this.go('READY');
        break;
      }
      case 'POWER_CHARGING':
        this.power = Math.min(1, this.power + dt / SHOT.maxCharge);
        if (!c.kick || (!ring && this.power >= 1)) {
          this.charged = true;
          const type = classifyShot(this.intent(c.finesse, c.chip));
          shooter.startRunUp(this.power, strikeFor(type), Math.atan2(aim.point.x, GOAL.spotZ));
          ring?.fadeOut();
          this.go('RUN_UP');
        }
        break;
      case 'RUN_UP':
      case 'FOOT_PLANT':
        if (!ring && c.kickPressedAgo !== null && this.timing === 'none' && !(this.charged && this.stateTime < 0.05 && this.state === 'RUN_UP')) {
          const tau = shooter.tau - c.kickPressedAgo * shooter.tempo;
          const grade = gradeTiming(tau);
          if (grade) {
            this.timing = grade;
            this.timingError = tau - SHOT.timing.ideal;
            this.events.emit('timing', { grade, error: this.timingError });
          }
        }
        this.hesitation += c.slow * dt;
        if (this.state === 'RUN_UP' && shooter.planted) this.go('FOOT_PLANT');
        break;
      case 'KICK_CONTACT':
        this.go('BALL_FLIGHT');
        break;
      default:
        if (!ring && c.kickPressedAgo !== null && this.sinceStrike >= 0 && this.sinceStrike < 0.2 && this.timing === 'none' && this.timingError === null) {
          // Too late: the ball has gone, and it stays exactly where it was going.
          this.timingError = this.sinceStrike;
          this.events.emit('timing', { grade: 'late', error: this.sinceStrike });
        }
    }

    const intent = this.intent(c.finesse, c.chip);
    if (aimable) this.sigma = dispersion(setup.taker, intent);
    shooter.update(dt, {
      slow: c.slow,
      fast: c.fast,
      azimuth: Math.atan2(aim.point.x, GOAL.spotZ),
      power: this.power,
      strike: strikeFor(classifyShot(intent)),
      tell: 1 - 0.75 * setup.taker.deception * (0.6 + 0.4 * setup.taker.composure),
    });
    this.footsteps();

    if (shooter.contact && this.state === 'FOOT_PLANT') {
      aim.locked = true;
      ring?.hide();
      this.shot = strikeBall(setup.taker, intent, this.spot, setup.taker.foot, setup.rng);
      setup.world.launch(this.shot.velocity, this.shot.spin);
      this.sinceStrike = 0;
      this.go('KICK_CONTACT');
      this.events.emit('strike', this.shot);
    }
  }

  private footsteps(): void {
    for (const s of ['L', 'R'] as const) {
      const f = this.shooter.pose.foot[s];
      const down = f.pin > 0.5;
      if (down && !this.feetDown[s]) {
        const running = this.shooter.phase === 'runup';
        this.events.emit('footstep', { x: f.pos.x, z: f.pos.z, strength: running ? 1 : 0.35 });
        const plant = running && this.shooter.planted && this.sinceStrike < 0;
        const [x, , z] = this.shooter.toeOf(s, _v).toArray();
        const yaw = Math.atan2(_w.set(0, 0, 1).applyQuaternion(this.shooter.rig.world[this.shooter.rig.b.hips]!).x, _w.z);
        const v = running ? 3.5 : 0.8;
        this.events.emit('ground', { kind: plant ? 'plant' : 'step', x, z, vx: Math.sin(yaw) * v, vz: Math.cos(yaw) * v, strength: plant ? 1 : running ? 0.5 : 0.15, yaw });
      }
      this.feetDown[s] = down;
    }
    this.bootInTurf();
  }

  /** The kicking boot nearly always brushes the turf behind the ball: find its lowest point and how fast it went. */
  private bootInTurf(): void {
    const t = this.toe;
    const { tau } = this.shooter;
    if (t.done || this.shooter.phase !== 'runup' || tau < -0.08) return;
    const foot = this.setup.taker.foot;
    t.was.copy(t.now);
    this.shooter.toeOf(foot, t.now);
    const y = t.now.y - groundHeight(t.now.x, t.now.z);
    if (t.was.lengthSq() > 0 && y < t.best) Object.assign(t, { best: y, x: t.now.x, z: t.now.z, vx: (t.now.x - t.was.x) / PHYSICS.dt, vz: (t.now.z - t.was.z) / PHYSICS.dt });
    if (tau < 0.02) return;
    t.done = true;
    // Studs reach a couple of centimetres below the sole's skin of grass.
    const depth = clamp((0.045 - t.best) / 0.035, 0, 1);
    if (depth > 0) this.events.emit('ground', { kind: 'boot', x: t.x, z: t.z, vx: t.vx, vz: t.vz, strength: depth * clamp(Math.hypot(t.vx, t.vz) / 22, 0, 1), yaw: Math.atan2(t.vx, t.vz) });
  }

  private keeperOnTurf(dt: number): void {
    const { keeper } = this;
    const d = keeper.dive;
    const { rig } = keeper;
    for (const s of ['L', 'R'] as const) {
      const f = keeper.ground.pose.foot[s];
      const down = f.pin > 0.5;
      if (down && !this.keeperFeet[s]) this.events.emit('ground', { kind: 'step', x: f.pos.x, z: f.pos.z + 0.1, vx: keeper.vx, vz: 0, strength: 0.25, yaw: 0 });
      this.keeperFeet[s] = down;
    }
    if (!d) return;
    const was = this.diveT;
    const t = (this.diveT = keeper.diveTime);
    const at = (kind: 'push' | 'land' | 'slide', i: number, vx: number, strength: number) => this.events.emit('ground', { kind, x: rig.pos[i]!.x, z: rig.pos[i]!.z, vx, vz: 0.3, strength, yaw: (d.dir * Math.PI) / 2 });
    const lead = rig.b[d.dir > 0 ? 'L' : 'R'];
    if (was < d.push * 0.9 && t >= d.push * 0.9) at('push', lead.toe, -d.dir * d.vx, clamp(0.35 + d.vx / 7 + d.vy / 8, 0, 1));
    if (d.standing) return;
    if (was < d.land && t >= d.land) {
      at('land', rig.b.hips, d.dir * d.vx, clamp(0.45 + d.vx / 10, 0, 1));
      at('land', lead.upperarm, d.dir * d.vx, clamp(0.3 + d.vx / 10, 0, 1));
      this.slideT = 0;
    }
    if (keeper.savePhase === 'sliding' && (this.slideT += dt) > 0.035) {
      this.slideT = 0;
      const v = d.vx * clamp(1 - ((t - d.land) * 11) / d.vx, 0, 1);
      at('slide', rig.b.hips, d.dir * v, v / 6);
      at('slide', lead.shin, d.dir * v, v / 9);
    }
  }

  private updateKeeper(c: KeeperCommand, dt: number): void {
    const { keeper, setup } = this;
    const { world } = setup;
    const deciding = this.result === null;
    keeper.move = deciding && this.sinceStrike < 0 ? c.move : 0;
    keeper.gesture = !deciding || this.state === 'RUN_UP' || this.state === 'FOOT_PLANT' || this.live ? 'none' : c.raise ? 'raise' : c.point ? 'point' : c.distract ? 'distract' : c.intimidate ? 'intimidate' : 'none';
    if (c.point) keeper.gestureSide = c.point;
    const loaded = this.state === 'RUN_UP' ? clamp(1 - (shooterLead(this.shooter) - 0.15) / 0.5, 0, 1) : this.sinceStrike >= 0 || this.state === 'FOOT_PLANT' ? 1 : 0;
    keeper.focus += (loaded - keeper.focus) * (1 - Math.exp(-9 * dt));
    keeper.lookAt.copy(world.ballPos);
    // Until the run-up has begun a dive would only be a pantomime.
    if (c.dive && deciding && (this.state === 'RUN_UP' || this.state === 'FOOT_PLANT' || this.state === 'KICK_CONTACT' || this.live)) {
      if (keeper.startDive(c.dive.x, c.dive.y, setup.keeperTuning.diveSpeed)) this.events.emit('dive', { dir: keeper.dive!.standing ? 0 : keeper.dive!.dir });
    }
    if (this.state === 'BALL_FLIGHT' && keeper.dive) this.go('GOALKEEPER_REACTION');
    if (this.sinceStrike >= 0 && !this.caught) {
      // Hands follow the ball the keeper can see, after a visual delay, never the shot's true target.
      this.eyes.see(this.time, world.ballPos);
      if (!this.touched && deciding) {
        const p = this.eyes.predict(this.time, KEEPER.z + 0.42, setup.keeperTuning.reaction[0] * 0.65);
        if (p) keeper.guide(p.x, p.y, dt);
      }
    }
    keeper.update(dt);
    this.keeperOnTurf(dt);
  }

  private updateBall(dt: number): void {
    const { world, rng, keeperTuning } = this.setup;
    const { shooter, keeper } = this;
    if (this.sinceStrike < 0) {
      if (shooter.ballHeld.active) world.placeBall(shooter.ballHeld.pos, shooter.ballHeld.q);
      else if (world.ballPos.distanceToSquared(this.spot) > 1e-8) world.placeBall(this.spot, shooter.ballHeld.q);
      else world.ballPrev.copy(world.ballPos);
      return;
    }
    if (this.caught) {
      this.catchT = Math.min(1, this.catchT + dt / 0.12);
      const p = keeper.ballInHands(_v);
      world.placeBall(_w.lerpVectors(this.catchFrom, p, this.catchT));
    }
    for (const c of world.contacts) {
      this.events.emit('contact', c);
      if (c.kind === 'post' || c.kind === 'crossbar') this.woodwork = true;
      if (c.kind === 'keeper') {
        this.touched = true;
        this.save ??= this.describe(c);
        if (!this.caught && !this.result && this.canCatch(c) && rng.chance(this.catchChance(c, keeperTuning.catchSkill))) {
          this.caught = true;
          this.catchT = 0;
          this.catchFrom.copy(world.ballPos);
          keeper.holding = true;
          this.save = { kind: c.part === 'chest' ? 'chestCatch' : 'catch', height: this.save?.height ?? null };
          world.placeBall(world.ballPos);
          this.events.emit('caught', undefined);
        }
      }
    }
    if (this.result) {
      if (this.state === 'SAVE_OR_GOAL_RESOLUTION' && this.stateTime > 0.45) {
        this.react();
        this.go('PLAYER_REACTION');
      }
      return;
    }
    const call = world.lineCall;
    const p = world.ballPos;
    const v = world.ballVel;
    if (call === 'goal') return this.resolve('goal');
    const beaten = this.touched ? 'saved' : this.woodwork ? 'woodwork' : 'missed';
    if (this.caught) return this.catchT >= 1 ? this.resolve('saved') : undefined;
    if (call === 'out' || p.z < -0.3 || Math.abs(p.x) > 25) return this.resolve(beaten);
    // A loose ball still spinning toward goal stays live; one that is clearly leaving does not.
    this.away = v.z > 0.4 ? this.away + dt : 0;
    if (this.away > 0.9 || v.lengthSq() < 0.03 || this.sinceStrike > PACING.resolveTimeout) this.resolve(beaten);
  }

  /** Name the save from the first contact: what it hit, how much it turned the ball, how long there was. */
  private describe(c: Contact): { kind: SaveKind; height: SaveHeight } {
    const part = c.part ?? '';
    const d = this.keeper.dive;
    const height: SaveHeight = d && !d.standing ? (c.position.y < 0.9 ? 'low' : 'high') : null;
    if (/foot|shin|thigh/.test(part)) return { kind: 'foot', height };
    const quick = this.sinceStrike < 0.5 && !!d?.standing;
    if (/hand|forearm/.test(part)) {
      const { rig } = this.keeper;
      const both = (['L', 'R'] as const).every((s) => rig.pos[rig.b[s].hand]!.distanceTo(c.position) < 0.34);
      const turned = c.strength / Math.max(1, c.incoming.length());
      return { kind: !both && turned < 0.55 ? 'fingertip' : quick ? 'reflex' : both ? 'parry' : 'oneHanded', height };
    }
    return { kind: quick ? 'reflex' : 'body', height };
  }

  /** Only a ball meeting both gloves can stick, or one smothered against the chest. */
  private canCatch(c: Contact): boolean {
    if (c.part === 'chest') {
      // Straight at the body: the arms only have to close over it.
      const { rig, dive } = this.keeper;
      return (!dive || dive.standing) && (['L', 'R'] as const).every((s) => rig.pos[rig.b[s].hand]!.distanceTo(c.position) < KEEPER.armsClose);
    }
    if (!c.part?.startsWith('hand')) return false;
    const { rig } = this.keeper;
    return (['L', 'R'] as const).every((s) => _v.copy(rig.handDir[s]).multiplyScalar(0.09).applyQuaternion(rig.world[rig.b[s].hand]!).add(rig.pos[rig.b[s].hand]!).distanceTo(c.position) < 0.25);
  }
  private catchChance(c: Contact, skill: number): number {
    return clamp(skill * 1.5 - (c.incoming.length() - 10) / 24, 0, 0.95);
  }

  private resolve(outcome: KickOutcome): void {
    const { world } = this.setup;
    this.result = { outcome, shot: this.shot!, timing: this.timing, timingError: this.timingError, composure: this.ring?.captured ?? null, power: this.power, caught: this.caught, save: outcome === 'saved' ? this.save : null, end: world.ballPos.clone(), kmh: this.shot!.velocity.length() * 3.6 };
    this.go('SAVE_OR_GOAL_RESOLUTION');
    this.events.emit('resolved', this.result);
  }

  private react(): void {
    const { rng, taker, pressure } = this.setup;
    const scored = this.result!.outcome === 'goal';
    const good: Reaction[] = pressure > 0.6 ? ['fists', 'relief', 'wings', 'fists'] : taker.confidence > 0.8 ? ['wings', 'quiet', 'fists'] : ['quiet', 'fists', 'relief'];
    const bad: Reaction[] = pressure > 0.7 ? ['kneel', 'handsOnHead'] : ['lookDown', 'handsOnHead', 'frustrated'];
    this.shooter.react(rng.pick(scored ? good : bad));
    this.keeper.react(scored ? (rng.chance(0.4) ? 'slapGround' : 'dejected') : this.result!.outcome === 'saved' ? 'roar' : 'fist');
  }
}

const shooterLead = (s: ShooterMotion) => Math.max(0, -s.tau);
const _v = new Vector3();
const _w = new Vector3();
