/**
 * Every tunable number in the game lives here. Units are SI: metres, seconds, kilograms, radians.
 *
 * World axes: the goal line's rear edge is z = 0, the pitch extends to +z, the net is in -z.
 * +x is the shooter's right (and therefore the goalkeeper's left). +y is up.
 */
export const PHYSICS = {
  hz: 120,
  dt: 1 / 120,
  /** Simulation debt above this is dropped, so a stalled tab never fast-forwards. */
  maxCatchUp: 0.1,
  gravity: 9.81,
  airDensity: 1.2,
} as const;

export const BALL = {
  mass: 0.43,
  radius: 0.11,
  /** Drag coefficient is speed dependent: a football goes through its drag crisis near 12-15 m/s. */
  cdLow: 0.47,
  cdHigh: 0.22,
  dragCrisisSpeed: 13,
  dragCrisisWidth: 2.2,
  /** Lift coefficient = min(liftMax, liftSlope * spinParameter), spinParameter = r*omega/v. */
  liftSlope: 1.0,
  liftMax: 0.32,
  /** Air spin decay rate, 1/s. */
  spinDecay: 0.12,
  /** Deceleration of a rolling ball on short wet grass, m/s^2. */
  rollingDecel: 0.9,
  maxSpeed: 40,
  maxSpin: 90,
} as const;

/** Per-surface response. The ball uses "max" restitution and "min" friction so these apply directly. */
export const SURFACE = {
  grass: { restitution: 0.52, friction: 0.55 },
  post: { restitution: 0.68, friction: 0.25 },
  body: { restitution: 0.3, friction: 0.5 },
  glove: { restitution: 0.22, friction: 0.8 },
} as const;

/** Shape of the pitch, metres. The ball's plane stays exactly level: see physics/ground.ts. */
export const TURF = {
  relief: 0.0055,
  /** Dead level round the penalty spot, then easing into the relief. */
  levelRadius: 0.3,
  levelFade: 0.7,
} as const;

/** How feet meet the ground and how the hips ride over them. */
export const GROUNDING = {
  stiffness: 420,
  damping: 30,
  maxSink: 0.05,
  /** Downward speed given to the hips by a running footfall, m/s. */
  footfall: 0.32,
  /** A planted foot is held in place until the body has moved this far from it, then it steps. */
  stepAt: 0.07,
  stepTime: 0.2,
  stepLift: 0.045,
  tiltRate: 18,
  balanceRate: 3,
  maxBalance: 0.035,
} as const;

export const GOAL = {
  /** Inside measurements. */
  width: 7.32,
  height: 2.44,
  postRadius: 0.06,
  netDepthTop: 1.5,
  netDepthBottom: 2.1,
  spotZ: 11,
} as const;

export const NET = {
  /** Shape-keeping: how far a square may lean and a cord may fold before it resists, and how firmly. */
  shearMin: 0.82,
  shearMax: 1.12,
  bendMin: 0.86,
  shapeStiffness: 0.12,
  cell: 0.122,
  /** Effective mass of one knot including the cord around it. */
  nodeMass: 0.011,
  iterations: 6,
  /** Substeps used while the ball is touching or near the net. */
  contactSubsteps: 5,
  damping: 1.6,
  slack: 1.02,
  /** Fraction of overstretch removed per sweep: lower means stretchier cords. */
  stiffness: 0.4,
  /** Share of the cord reaction felt by the ball per sweep: lower means a deeper, softer catch. */
  yield: 0.2,
  /**
   * Twine slipping through its knots takes speed off at a steady rate, m/s2, however slow the ball. It is
   * what stops a chip within a hand's breadth or two while a hard shot still stretches the whole panel.
   */
  friction: 60,
  cordRadius: 0.004,
  sleepSpeed: 0.02,
} as const;

export const INPUT = {
  deadZone: 0.12,
  outerDeadZone: 0.03,
  /** Response curve exponent: >1 gives finer control near the centre. */
  curve: 1.6,
  sensitivity: 1,
  triggerThreshold: 0.08,
  bufferSeconds: 0.15,
  /** Keyboard aim ramps like a stick instead of snapping to full deflection. */
  keyboardRamp: 3.2,
} as const;

export const AIM = {
  /** Reachable target area is larger than the goal, so missing is always possible. */
  halfWidth: 4.35,
  minHeight: 0.11,
  maxHeight: 3.15,
  neutralHeight: 0.95,
  /** Critically damped smoothing rate of the reticle, 1/s. */
  response: 9,
  returnResponse: 5,
  swayAmplitude: 0.09,
  swayFrequency: 0.9,
  /** Assistance pulls slightly-off-target aim back inside the frame. 0 disables. */
  assist: 0,
} as const;

export const SHOT = {
  maxCharge: 1.2,
  /** Speed at power 0, 1/3, 2/3 and 1 (weak / controlled / strong / maximum). */
  /** Hardest strike any taker can produce, m/s. */
  topSpeed: 35,
  speedCurve: [11, 19, 26.5, 33.5],
  /** One-sigma placement error in metres at the goal, before modifiers. */
  dispersionBase: 0.12,
  dispersionPower: 0.55,
  dispersionPowerExponent: 2.4,
  /** Errors are truncated at this many sigma: no freak results. */
  dispersionClamp: 2.2,
  aimMotionPenalty: 0.1,
  pressurePenalty: 0.55,
  weakFootPenalty: 0.6,
  fatiguePenalty: 0.35,
  timing: {
    /** Perfect press, seconds relative to boot-ball contact. Early enough that the whole window precedes contact. */
    ideal: -0.035,
    excellent: 0.035,
    good: 0.075,
    poor: 0.14,
    dispersion: { none: 1, excellent: 0.45, good: 0.75, poor: 1.7, mistimed: 2.6 },
    speed: { none: 1, excellent: 1.04, good: 1.01, poor: 0.93, mistimed: 0.85 },
  },
} as const;

export type ShotTiming = 'ring' | 'classic';

/** The composure ring: one press, one selection, precision only. Power is charged separately. */
export const COMPOSURE = {
  minRadius: 0.16,
  maxRadius: 0.68,
  /** Border width at the smallest and largest ring, metres. */
  thickness: [0.025, 0.045],
  /** Height above the grass, metres. */
  height: 0.012,
  /** Seconds per full cycle by composure rating; straight lines in between. */
  cycle: [[45, 1.1], [57, 1.3], [69.5, 1.55], [79.5, 1.8], [89.5, 2.1], [97, 2.4]],
  /** Shorter cycles when more is at stake. Fixed before the ring appears, never changed afterwards. */
  pace: { normal: 1, final: 0.94, mustScore: 0.88, suddenDeath: 0.82 },
  /** Upper size limit of each grade. */
  grades: { perfect: 0.08, good: 0.22, fair: 0.45, loose: 0.7 },
  colors: [[0.03, 0x39ff72], [0.15, 0x8bef45], [0.335, 0xffe14a], [0.575, 0xff952f], [0.85, 0xff384d]],
  /** Ring size to the largest placement error at the goal, metres: the kick lands somewhere in a circle of this radius. */
  error: [[0, 0.02], [0.08, 0.08], [0.22, 0.18], [0.45, 0.4], [0.7, 0.8], [1, 1.6]],
  /** Hard hitting adds error whatever the ring said: nothing below `powerFrom`, `powerError` metres at full power. */
  powerFrom: 0.5,
  powerError: 0.6,
  powerExponent: 1.6,
  appear: 0.2,
  pulse: 0.1,
  hold: 0.25,
  fade: 0.3,
} as const;

export const RUNUP = {
  /** L2 / R2 scale approach tempo within these limits; the final strides are always committed. */
  slowest: 0.38,
  fastest: 1.35,
  tempoResponse: 8,
} as const;

export type Difficulty = 'beginner' | 'amateur' | 'professional' | 'worldClass' | 'elite';

export interface KeeperTuning {
  label: string;
  reaction: [number, number];
  /** Lateral push-off speed of the centre of mass, m/s. */
  diveSpeed: number;
  /** Chance of committing before the ball is struck. */
  anticipate: number;
  /** How reliably visible body cues are read, 0..1. */
  reading: number;
  /** One-sigma error of the intercept estimate, metres. */
  trackingError: number;
  /** Chance of holding the middle. */
  holdCentre: number;
  catchSkill: number;
}

export const KEEPER: {
  z: number;
  crouch: number;
  shuffleSpeed: number;
  maxLateral: number;
  /** Hands this near a ball on the chest can close over it, metres: about a forearm and hand. */
  armsClose: number;
  levels: Record<Difficulty, KeeperTuning>;
} = {
  z: 0.32,
  crouch: 0.14,
  shuffleSpeed: 1.5,
  maxLateral: 1.6,
  armsClose: 0.6,
  levels: {
    beginner: { label: 'Beginner', reaction: [0.35, 0.5], diveSpeed: 3.7, anticipate: 0.5, reading: 0.05, trackingError: 0.34, holdCentre: 0.2, catchSkill: 0.2 },
    amateur: { label: 'Amateur', reaction: [0.28, 0.4], diveSpeed: 4.1, anticipate: 0.6, reading: 0.22, trackingError: 0.25, holdCentre: 0.13, catchSkill: 0.35 },
    professional: { label: 'Professional', reaction: [0.22, 0.32], diveSpeed: 4.6, anticipate: 0.7, reading: 0.42, trackingError: 0.17, holdCentre: 0.09, catchSkill: 0.5 },
    worldClass: { label: 'World class', reaction: [0.17, 0.26], diveSpeed: 5, anticipate: 0.73, reading: 0.64, trackingError: 0.12, holdCentre: 0.07, catchSkill: 0.65 },
    elite: { label: 'Elite', reaction: [0.14, 0.21], diveSpeed: 5.4, anticipate: 0.76, reading: 0.88, trackingError: 0.07, holdCentre: 0.06, catchSkill: 0.75 },
  },
};

export const RULES = { rounds: 5 } as const;

/** Seconds spent in the scripted states of one penalty. All of them can be skipped. */
export const PACING = {
  intro: 4.5,
  selection: 2.2,
  keeperPreparation: 1.3,
  reaction: 3.4,
  scoreboard: 2.4,
  /** A human who does nothing eventually has to shoot. */
  readyTimeout: 25,
  /** Latest time after contact at which a penalty is still undecided. */
  resolveTimeout: 6,
} as const;
