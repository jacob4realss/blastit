import { Vector3 } from 'three';
import type { StrikeKind } from '../animation/shooterMotion';
import { AIM, BALL, COMPOSURE, PHYSICS, SHOT } from '../core/config';
import { solveLaunch } from '../physics/trajectory';
import { clamp, lerp, sampleCurve } from '../utils/math';
import type { Rng } from '../utils/rng';
import { placementError } from './composureRing';
import type { PlayerProfile } from './teams';

export type ShotType = 'instep' | 'power' | 'placement' | 'finesse' | 'lowDriven' | 'panenka';
export type TimingGrade = 'none' | 'excellent' | 'good' | 'poor' | 'mistimed';

export const SHOT_LABEL: Record<ShotType, string> = {
  instep: 'Instep drive',
  power: 'Power shot',
  placement: 'Side-foot placement',
  finesse: 'Finesse',
  lowDriven: 'Low driven',
  panenka: 'Panenka',
};

export interface ShotIntent {
  aim: { x: number; y: number };
  power: number;
  finesse: boolean;
  chip: boolean;
  /** Classic mode only; always 'none' with the ring. */
  timing: TimingGrade;
  /** Captured ring size 0..1, or null in classic mode. The two systems never apply together. */
  composure: number | null;
  /** 0..1 speed of the reticle at contact. */
  aimMotion: number;
  /** 0..1 how much this kick matters. */
  pressure: number;
  fatigue: number;
  weakFoot: boolean;
}

export interface Shot {
  type: ShotType;
  strike: StrikeKind;
  /** Where the taker meant to put it, and where this strike actually sends it. */
  intended: Vector3;
  target: Vector3;
  velocity: Vector3;
  spin: Vector3;
  speed: number;
  /** One-sigma placement error used, metres. */
  sigma: number;
}

export const classifyShot = (i: Pick<ShotIntent, 'aim' | 'power' | 'finesse' | 'chip'>): ShotType => {
  if (i.chip) return 'panenka';
  if (i.finesse) return 'finesse';
  if (i.power > 0.74) return 'power';
  if (i.aim.y < 0.55 && i.power > 0.45) return 'lowDriven';
  if (i.power < 0.44) return 'placement';
  return 'instep';
};

export const strikeFor = (t: ShotType): StrikeKind => (({ panenka: 'chip', finesse: 'curl', placement: 'inside', lowDriven: 'driven', instep: 'laces', power: 'laces' }) as const)[t];

/** Seconds from the ideal moment to a quality grade. `null` means the press came after contact and changes nothing. */
export const gradeTiming = (tauAtPress: number): TimingGrade | null => {
  if (tauAtPress >= 0) return null;
  const err = Math.abs(tauAtPress - SHOT.timing.ideal);
  if (err <= SHOT.timing.excellent) return 'excellent';
  if (err <= SHOT.timing.good) return 'good';
  if (err <= SHOT.timing.poor) return 'poor';
  return 'mistimed';
};

const TYPE_DISPERSION: Record<ShotType, number> = { instep: 1, power: 1.12, placement: 0.72, finesse: 0.95, lowDriven: 0.95, panenka: 0.85 };

/** Nervousness 0..1: how strongly the occasion shows, after composure. */
export const unease = (p: PlayerProfile, pressure: number): number => clamp(0.25 + pressure * 1.1 - p.composure * 0.55, 0.05, 1);

/** One-sigma placement error at the goal. The same number drives the on-screen accuracy circle. */
export function dispersion(p: PlayerProfile, i: ShotIntent): number {
  const skill = 0.45 * p.accuracy + 0.35 * p.penalty + 0.2 * p.technique;
  if (i.composure !== null) {
    // Occasion and temperament already act through the ring's pace, so they are not charged for again here.
    const hard = clamp((i.power - COMPOSURE.powerFrom) / (1 - COMPOSURE.powerFrom), 0, 1);
    const limit =
      placementError(i.composure) * lerp(1, 0.8, skill) +
      COMPOSURE.powerError * Math.pow(hard, COMPOSURE.powerExponent) * lerp(1.25, 0.7, skill) * TYPE_DISPERSION[classifyShot(i)];
    // The kick lands anywhere in a circle of radius `limit` with equal chance; half the radius is its deviation per axis.
    return (limit / 2) * (1 + SHOT.fatiguePenalty * i.fatigue) * (1 + (i.weakFoot ? SHOT.weakFootPenalty : 0)) + SHOT.aimMotionPenalty * i.aimMotion;
  }
  const raw = SHOT.dispersionBase + SHOT.dispersionPower * Math.pow(i.power, SHOT.dispersionPowerExponent);
  return (
    raw *
    lerp(1.75, 0.65, skill) *
    TYPE_DISPERSION[classifyShot(i)] *
    SHOT.timing.dispersion[i.timing] *
    (1 + SHOT.pressurePenalty * unease(p, i.pressure)) *
    (1 + SHOT.fatiguePenalty * i.fatigue) *
    (1 + (i.weakFoot ? SHOT.weakFootPenalty : 0)) +
    SHOT.aimMotionPenalty * i.aimMotion
  );
}

export function shotSpeed(p: PlayerProfile, i: ShotIntent): number {
  const strength = lerp(0.9, 1.06, p.power);
  const kind = { instep: 1, power: 1, placement: 1, finesse: 0.9, lowDriven: 1, panenka: 1 }[classifyShot(i)];
  return Math.min(SHOT.topSpeed, sampleCurve(SHOT.speedCurve, i.power) * strength * kind * SHOT.timing.speed[i.timing]);
}

/** Turns what the taker meant into what the ball does. Never looks at the goalkeeper or the goal. */
export function strikeBall(p: PlayerProfile, i: ShotIntent, from: Vector3, foot: 'L' | 'R', rng: Rng): Shot {
  const type = classifyShot(i);
  const sigma = dispersion(p, i);
  const c = SHOT.dispersionClamp;
  const intended = new Vector3(i.aim.x, i.aim.y, 0);
  const target = intended.clone();
  const ring = i.composure !== null;
  const angle = ring ? rng.range(0, Math.PI * 2) : 0;
  const miss = ring ? 2 * sigma * Math.sqrt(rng.next()) : 0;
  target.x += ring ? Math.cos(angle) * miss : rng.gauss(c) * sigma;
  // Leaning back under a big swing sends hard shots high more often than low.
  target.y += (ring ? Math.sin(angle) * miss : rng.gauss(c) * sigma * 0.85) + Math.max(0, i.power - 0.8) * sigma * 1.2;
  target.y = Math.max(target.y, AIM.minHeight);

  let speed = shotSpeed(p, i);
  // Inside of the right foot turns the ball to the left, and vice versa.
  const k = foot === 'R' ? 1 : -1;
  const tech = lerp(0.65, 1.1, p.technique);
  const spin = new Vector3();
  switch (type) {
    case 'finesse':
      spin.set(6, 62 * k * tech, 0);
      break;
    case 'placement':
      spin.set(6, 18 * k * tech, 0);
      break;
    case 'lowDriven':
      spin.set(-10, 5 * k, 0);
      break;
    case 'power':
      spin.set(9, 4 * k, 0);
      break;
    case 'panenka': {
      spin.set(16, 0, 0);
      // A lob is defined by its angle: choose the speed that arrives at the target from that loft.
      const angle = lerp(0.58, 0.42, i.power);
      const d = Math.hypot(target.x - from.x, target.z - from.z);
      const drop = d * Math.tan(angle) - (target.y - from.y);
      speed = Math.sqrt((PHYSICS.gravity * d * d) / (2 * Math.cos(angle) ** 2 * Math.max(0.6, drop))) * 1.03;
      break;
    }
    default:
      spin.set(12, 9 * k * tech, 0);
  }
  spin.x += rng.gauss(2) * 2;
  spin.y += rng.gauss(2) * 3;
  spin.clampLength(0, BALL.maxSpin);
  speed = Math.min(speed, BALL.maxSpeed);
  if (type !== 'panenka' && target.y < 0.4 && speed < 19) {
    // Slow and low is passed along the grass, not lobbed.
    spin.set(-speed / BALL.radius / 3, spin.y * 0.25, 0);
    const yaw = Math.atan2(target.x - from.x, from.z - target.z);
    const pitch = 0.02 + target.y * 0.12;
    const velocity = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(speed);
    return { type, strike: strikeFor(type), intended, target, velocity, spin, speed, sigma };
  }
  const launch = solveLaunch(from, target, speed, spin);
  return { type, strike: strikeFor(type), intended, target, velocity: launch.velocity, spin, speed, sigma };
}
