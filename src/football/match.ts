import { Quaternion, Vector3 } from 'three';
import type { RigData } from '../characters/rig';
import { BALL, GOAL, PHYSICS, type ShotTiming } from '../core/config';
import { idleInput, Match, type PlayerInput } from '../gameplay/match';
import { judgeLine } from '../physics/goalJudge';
import type { Contact, PhysicsWorld } from '../physics/world';
import { clamp, lerp } from '../utils/math';
import { Emitter } from '../utils/emitter';
import { Rng } from '../utils/rng';
import { TeamBrain } from './brain';
import { MatchClock } from './clock';
import { BUFFER, CLOCK, FOUL, LEVELS, MOVE, PITCH, STAMINA, type Level, type Mentality, type Tactic } from './config';
import { BallPath } from './flight';
import { angleDiff, Footballer, type Order, type Side } from './footballer';
import { FORMATIONS, type FormationName } from './formations';
import { Guard } from './guard';
import { defaultHelp, Human, type FootballInput, type Help } from './human';
import { Play } from './play';
import { Setup } from './setup';
import { Space } from './space';
import { CLUBS, penaltyProfile, type Club, type SquadPlayer } from './squads';

export type FootballState =
  | 'STADIUM_INTRO' | 'TEAM_PRESENTATION' | 'FIRST_HALF_KICKOFF' | 'SECOND_HALF_KICKOFF' | 'KICKOFF' | 'PLAYING' | 'ADVANTAGE' | 'BALL_OUT_OF_PLAY'
  | 'THROW_IN' | 'CORNER_KICK' | 'GOAL_KICK' | 'DIRECT_FREE_KICK' | 'INDIRECT_FREE_KICK' | 'PENALTY_KICK'
  | 'GOAL_CONFIRMATION' | 'GOAL_CELEBRATION' | 'INSTANT_REPLAY' | 'HALFTIME' | 'FULLTIME' | 'MATCH_STATISTICS';

const LIVE: FootballState[] = ['PLAYING', 'ADVANTAGE'];
const SET: FootballState[] = ['FIRST_HALF_KICKOFF', 'SECOND_HALF_KICKOFF', 'KICKOFF', 'THROW_IN', 'CORNER_KICK', 'GOAL_KICK', 'DIRECT_FREE_KICK', 'INDIRECT_FREE_KICK'];
/** The only legal moves between match states. Anything else throws. */
export const FLOW: Record<FootballState, FootballState[]> = {
  STADIUM_INTRO: ['TEAM_PRESENTATION', 'FIRST_HALF_KICKOFF'],
  TEAM_PRESENTATION: ['FIRST_HALF_KICKOFF'],
  FIRST_HALF_KICKOFF: LIVE,
  SECOND_HALF_KICKOFF: LIVE,
  KICKOFF: LIVE,
  PLAYING: ['ADVANTAGE', 'BALL_OUT_OF_PLAY', 'GOAL_CONFIRMATION', 'HALFTIME', 'FULLTIME'],
  ADVANTAGE: ['PLAYING', 'BALL_OUT_OF_PLAY', 'GOAL_CONFIRMATION', 'HALFTIME', 'FULLTIME'],
  BALL_OUT_OF_PLAY: ['THROW_IN', 'CORNER_KICK', 'GOAL_KICK', 'DIRECT_FREE_KICK', 'INDIRECT_FREE_KICK', 'PENALTY_KICK', 'HALFTIME', 'FULLTIME'],
  THROW_IN: LIVE,
  CORNER_KICK: LIVE,
  GOAL_KICK: LIVE,
  DIRECT_FREE_KICK: LIVE,
  INDIRECT_FREE_KICK: LIVE,
  PENALTY_KICK: ['PLAYING', 'GOAL_CONFIRMATION', 'BALL_OUT_OF_PLAY'],
  GOAL_CONFIRMATION: ['GOAL_CELEBRATION'],
  GOAL_CELEBRATION: ['INSTANT_REPLAY', 'KICKOFF', 'BALL_OUT_OF_PLAY', 'HALFTIME', 'FULLTIME'],
  INSTANT_REPLAY: ['KICKOFF', 'BALL_OUT_OF_PLAY', 'HALFTIME', 'FULLTIME'],
  HALFTIME: ['SECOND_HALF_KICKOFF'],
  FULLTIME: ['MATCH_STATISTICS'],
  MATCH_STATISTICS: [],
};

export type Drill = 'none' | 'free' | 'passing' | 'shooting' | 'freeKicks' | 'corners';
export type RestartKind = 'kickoff' | 'throwIn' | 'corner' | 'goalKick' | 'direct' | 'indirect' | 'penalty';
export interface Restart {
  kind: RestartKind;
  team: Side;
  x: number;
  z: number;
  taker: Footballer | null;
  /** Direction of the delivery, radians round +y; the taker lines up behind it. */
  yaw: number;
  t: number;
  taken: boolean;
}

export interface FootballOptions {
  /** Which side each input slot plays, or null for the computer. */
  players: [Side | null, Side | null];
  clubs: [Club, Club];
  formations: [FormationName, FormationName];
  level: Level;
  seed: number;
  /** Kicks off the first half; the other side starts the second. */
  first: Side;
  halfSeconds: number;
  /** Most added time per half, real seconds. 0 for none. */
  addedTime: number;
  help: Help;
  /** Seconds a press stays good while it cannot count yet. */
  buffer: number;
  intro: boolean;
  replays: boolean;
  drill: Drill;
  shotTiming: ShotTiming;
  /** Aim help at a penalty, as in the shootout. */
  assist: number;
}
export const defaultFootball = (o: Partial<FootballOptions> = {}): FootballOptions => ({ players: [0, null], clubs: CLUBS, formations: ['4-3-3', '4-3-3'], level: 'professional', seed: 1, first: 0, halfSeconds: CLOCK.half, addedTime: 0, help: defaultHelp(), buffer: BUFFER.normal, intro: false, replays: false, drill: 'none', shotTiming: 'ring', assist: 0, ...o });

export interface TeamCount {
  goals: number;
  shots: number;
  onTarget: number;
  offTarget: number;
  blocked: number;
  passes: number;
  completed: number;
  tackles: number;
  interceptions: number;
  saves: number;
  corners: number;
  offsides: number;
  fouls: number;
  yellows: number;
  reds: number;
  dribbles: number;
  /** Seconds with the ball. */
  possession: number;
}
const count = (): TeamCount => ({ goals: 0, shots: 0, onTarget: 0, offTarget: 0, blocked: 0, passes: 0, completed: 0, tackles: 0, interceptions: 0, saves: 0, corners: 0, offsides: 0, fouls: 0, yellows: 0, reds: 0, dribbles: 0, possession: 0 });

export interface GoalRecord {
  team: Side;
  scorer: Footballer;
  own: boolean;
  assist: Footballer | null;
  time: string;
}
export type KickSound = { x: number; y: number; z: number; speed: number; by: Footballer; type: Order['type'] | 'touch' | 'control' | 'deflection' };
export interface FootballEvents {
  state: FootballState;
  kick: KickSound;
  contact: Contact;
  goal: GoalRecord;
  whistle: 'short' | 'long' | 'double';
  foul: { by: Footballer; on: Footballer; x: number; z: number };
  card: { player: Footballer; colour: 'yellow' | 'red'; second: boolean };
  offside: { player: Footballer };
  advantage: Side;
  save: { keeper: Footballer; kind: string; x: number; y: number; z: number; speed: number };
  tackle: { by: Footballer; won: boolean; slide: boolean };
  bump: { x: number; z: number; strength: number };
  switched: { slot: 0 | 1; player: Footballer };
  lock: { slot: 0 | 1; player: Footballer; on: boolean };
  /** Everyone has been moved to new places: cut the picture. */
  cut: undefined;
  /** The penalty scene exists: attach the penalty views to it. */
  penalty: Match;
  substitution: { off: SquadPlayer; on: SquadPlayer; team: Side };
  tactic: { team: Side };
  finished: undefined;
}

/** Eleven against eleven. Headless: picture, sound and menus only listen. Same options and inputs give the same match. */
export class FootballMatch {
  state: FootballState = 'STADIUM_INTRO';
  stateTime = 0;
  time = 0;
  private ticks = 0;
  readonly events = new Emitter<FootballEvents>();
  readonly clock: MatchClock;
  readonly rng: Rng;
  readonly teams: [Footballer[], Footballer[]];
  readonly all: Footballer[];
  readonly bench: [SquadPlayer[], SquadPlayer[]];
  readonly formations: [FormationName, FormationName];
  readonly mentality: [Mentality, Mentality] = [2, 2];
  readonly tactic: [Tactic, Tactic] = ['balanced', 'balanced'];
  readonly stats: [TeamCount, TeamCount] = [count(), count()];
  readonly goals: GoalRecord[] = [];
  readonly brains: [TeamBrain, TeamBrain];
  readonly guards: [Guard, Guard];
  readonly humans: [Human | null, Human | null];
  readonly play: Play;
  readonly setup: Setup;
  readonly path = new BallPath();
  readonly space = new Space(this);
  /** Mentality as the side has taken it in so far, -2..2: a change of mind spreads through the team over a couple of seconds. */
  readonly mood: [number, number] = [0, 0];
  restart: Restart | null = null;
  /** Who has the ball under control, if anyone. */
  carrier: Footballer | null = null;
  lastTouch: Footballer | null = null;
  /** Side that last had it under control. */
  possession: Side | null = null;
  /** Which way each side plays: -1 toward z = 0. Exchanged at half-time. */
  readonly dir: [-1 | 1, -1 | 1] = [-1, 1];
  advantage: { team: Side; x: number; z: number; until: number; box: boolean; ball: number } | null = null;
  /** A penalty in the match runs on the shootout's own machinery. */
  spot: Match | null = null;
  private spotTeam: Side = 0;
  scorer: Footballer | null = null;
  /** Set by the replay player while it has something to show. */
  replayBusy = false;
  replayHandler: (() => boolean) | null = null;
  /** Work done by the computer players in the last tick, ms: diagnostics only, never read by the simulation. */
  aiMs = 0;
  private deadTime = 0;
  subsLeft: [number, number] = [3, 3];
  private resting = new Quaternion();

  constructor(
    readonly options: FootballOptions,
    readonly world: PhysicsWorld,
    readonly rigs: Record<string, RigData>,
  ) {
    this.rng = new Rng(options.seed);
    this.clock = new MatchClock(PHYSICS.hz, options.halfSeconds);
    this.formations = [...options.formations];
    const eleven = (t: Side) => this.lineUp(t).map((p, i) => new Footballer(t, i, p, FORMATIONS[this.formations[t]][i]!));
    this.teams = [eleven(0), eleven(1)];
    this.all = [...this.teams[0], ...this.teams[1]];
    this.bench = [options.clubs[0].squad.slice(11), options.clubs[1].squad.slice(11)];
    this.play = new Play(this);
    this.setup = new Setup(this);
    this.brains = [new TeamBrain(this, 0), new TeamBrain(this, 1)];
    this.guards = [new Guard(this, 0), new Guard(this, 1)];
    this.humans = options.players.map((s, i) => (s === null ? null : new Human(this, i as 0 | 1, s))) as [Human | null, Human | null];
    world.clearKinematic();
    world.resetBall(_v.set(0, BALL.radius, PITCH.length / 2));
  }

  /** The starting eleven, put into the slots of the formation by position. */
  private lineUp(t: Side): SquadPlayer[] {
    const pool = this.options.clubs[t].squad.slice(0, 11);
    return fit(pool, this.formations[t]);
  }

  begin(): void {
    const { drill, intro, first } = this.options;
    if (drill !== 'none') return this.setup.drill();
    this.setup.kickoff(first);
    if (intro) this.enter('STADIUM_INTRO');
    else this.kickoff(first, 'FIRST_HALF_KICKOFF');
  }

  get live(): boolean {
    return this.state === 'PLAYING' || this.state === 'ADVANTAGE';
  }
  get setPiece(): boolean {
    return SET.includes(this.state);
  }
  get ball(): Vector3 {
    return this.world.ballPos;
  }
  active(t: Side): Footballer[] {
    return this.teams[t].filter((p) => !p.out);
  }
  human(t: Side): Human | null {
    return this.humans.find((h) => h?.team === t) ?? null;
  }
  controlled(p: Footballer): Human | null {
    return this.humans.find((h) => h?.player === p) ?? null;
  }
  keeperOf(t: Side): Footballer {
    return this.teams[t][0]!;
  }
  /** Metres from this side's own goal line. */
  ahead(t: Side, z: number): number {
    return this.dir[t] < 0 ? PITCH.length - z : z;
  }
  zAt(t: Side, ahead: number): number {
    return this.dir[t] < 0 ? PITCH.length - ahead : ahead;
  }
  /** World x for a sideways position seen by this side, + to its right. */
  xAt(t: Side, right: number): number {
    return this.dir[t] < 0 ? right : -right;
  }
  /** The goal this side attacks. */
  goalZ(t: Side): number {
    return this.dir[t] < 0 ? 0 : PITCH.length;
  }
  inBox(defender: Side, x: number, z: number): boolean {
    return Math.abs(x) < PITCH.boxHalf && this.ahead(defender, z) < PITCH.boxDepth;
  }

  enter(s: FootballState): void {
    if (s === this.state && this.time === 0) {
      this.events.emit('state', s);
      return;
    }
    if (!FLOW[this.state].includes(s) && this.time > 0 && this.options.drill === 'none') throw new Error(`Illegal match transition ${this.state} -> ${s}`);
    this.state = s;
    this.stateTime = 0;
    this.events.emit('state', s);
  }

  kickoff(team: Side, state: 'FIRST_HALF_KICKOFF' | 'SECOND_HALF_KICKOFF' | 'KICKOFF'): void {
    this.setup.kickoff(team);
    this.enter(state);
    this.events.emit('whistle', 'short');
  }

  // --- One tick ------------------------------------------------------------------------------------

  tick(inputs: [FootballInput, FootballInput], spotInputs: [PlayerInput, PlayerInput] = [idleInput(), idleInput()], confirm = false): void {
    const dt = PHYSICS.dt;
    this.time += dt;
    this.stateTime += dt;
    this.ticks++;
    if (this.state === 'PENALTY_KICK') return this.tickPenalty(spotInputs, confirm);
    // Every step that starts with the ball in play counts, whatever happens during it.
    if (this.live && !this.clock.over) this.clock.tick();

    if (this.ticks % 4 === 0 || this.play.kicked) this.path.update(this.world.ballPos, this.world.ballVel, this.world.ballSpin);
    this.play.kicked = false;
    if (this.live || this.setPiece) this.humans.forEach((h, i) => h?.update(inputs[i as 0 | 1], dt));
    if (this.ticks % MOVE.every === 0) {
      const t0 = now();
      if (this.ticks % 20 === 0 && this.live) this.space.update();
      for (const t of [0, 1] as const) this.mood[t] += clamp(this.mentality[t] - 2 - this.mood[t], -dt * MOVE.every * 0.7, dt * MOVE.every * 0.7);
      this.brains[0].update(dt * MOVE.every);
      this.brains[1].update(dt * MOVE.every);
      this.aiMs += (now() - t0 - this.aiMs) * 0.03; // browsers round the clock, so average
      this.play.act();
      for (const p of this.all) if (!p.out) p.move(dt * MOVE.every);
      this.play.separate(dt * MOVE.every);
    }
    this.guards[0].update(dt);
    this.guards[1].update(dt);
    if (this.setPiece && this.restart && !this.restart.taken) this.setup.hold();
    this.world.step();
    for (const c of this.world.contacts) this.events.emit('contact', c);

    if (this.live) {
      if (this.possession !== null) this.stats[this.possession].possession += dt;
      this.play.contest(dt);
      this.referee();
      if (this.live && this.options.drill !== 'none') this.setup.watch(dt);
      return;
    }
    this.deadTime += dt;
    if (this.setPiece) return this.setup.update(dt);
    this.between(confirm);
  }

  private between(confirm: boolean): void {
    const t = this.stateTime;
    const skip = confirm && t > 0.25;
    switch (this.state) {
      case 'STADIUM_INTRO':
        if (skip) this.kickoff(this.options.first, 'FIRST_HALF_KICKOFF');
        else if (t > 3) this.enter('TEAM_PRESENTATION');
        break;
      case 'TEAM_PRESENTATION':
        if (t > 3 || skip) this.kickoff(this.options.first, 'FIRST_HALF_KICKOFF');
        break;
      case 'BALL_OUT_OF_PLAY':
        this.play.contest(PHYSICS.dt, true);
        if (t > (this.restart!.kind === 'throwIn' ? 0.7 : 1.1)) {
          // Time ran out as the ball went dead: only a penalty is still taken.
          if (this.restart!.kind !== 'penalty' && this.timeUp()) this.whistleHalf();
          else this.setup.place();
        }
        break;
      case 'GOAL_CONFIRMATION':
        if (t > 0.35) this.enter('GOAL_CELEBRATION');
        break;
      case 'GOAL_CELEBRATION':
        if (t > 3.6 || (skip && t > 0.8)) {
          if (this.options.replays && !confirm) {
            this.replayBusy = true;
            this.enter('INSTANT_REPLAY');
            if (!this.replayHandler?.()) this.replayBusy = false;
          } else this.afterGoal();
        }
        break;
      case 'INSTANT_REPLAY':
        if (skip || !this.replayBusy) this.afterGoal();
        break;
      case 'HALFTIME':
        if (t > CLOCK.halftime || skip) this.secondHalf();
        break;
      case 'FULLTIME':
        if (t > 3.2 || (skip && t > 1)) {
          this.enter('MATCH_STATISTICS');
          this.events.emit('finished', undefined);
        }
        break;
      default:
    }
  }

  private afterGoal(): void {
    if (this.options.drill !== 'none') return this.setup.drill();
    if (this.timeUp()) return this.whistleHalf();
    this.kickoff((1 - this.goals[this.goals.length - 1]!.team) as Side, 'KICKOFF');
  }

  // --- The laws ------------------------------------------------------------------------------------

  private referee(): void {
    const { world } = this;
    const p = world.ballPos;
    const r = BALL.radius;
    if (this.advantage) this.watchAdvantage();
    if (this.live) {
      const near = judgeLine(world.ballPrev, p);
      const far = judgeLine(_a.set(-world.ballPrev.x, world.ballPrev.y, PITCH.length - world.ballPrev.z), _b.set(-p.x, p.y, PITCH.length - p.z));
      if ((near === 'goal' || far === 'goal') && !world.held) this.goal(near === 'goal' ? (this.dir[0] < 0 ? 0 : 1) : this.dir[0] < 0 ? 1 : 0);
      else if (world.held) void 0;
      else if (near || far || p.z < -r || p.z > PITCH.length + r) this.overGoalLine(p.z < PITCH.length / 2);
      else if (Math.abs(p.x) > PITCH.halfWidth + r) this.stop('throwIn', other(this.lastTouch?.team ?? 0), Math.sign(p.x) * (PITCH.halfWidth + 0.05), clamp(p.z, 0.5, PITCH.length - 0.5));
    }
    if (this.live && this.timeUp()) this.whistleHalf();
  }

  /** The half has run its course, added time included. */
  private timeUp(): boolean {
    if (this.options.drill !== 'none') return false;
    const c = this.clock;
    if (c.elapsed >= c.halfSeconds && c.added === 0 && this.options.addedTime > 0) c.added = Math.min(this.options.addedTime, Math.round(this.deadTime * 0.12));
    return c.over;
  }

  private goal(team: Side): void {
    if (this.play.noGoalFrom) {
      // Straight in from a throw-in or an indirect free kick does not count.
      const z = this.goalZ(team);
      return this.stop('goalKick', other(team), 5, z + (z === 0 ? 1 : -1) * PITCH.sixDepth);
    }
    const last = this.lastTouch ?? this.teams[team][9]!;
    // A keeper or defender in the way of a shot does not own it: the goal is the shooter's unless nobody of theirs struck it.
    const shot = this.play.struck;
    const own = last.team !== team && !(shot && shot.by.team === team);
    const scorer = own ? last : last.team === team ? last : shot!.by;
    const chain = this.play.passer;
    const assist = !own && chain && chain !== scorer && chain.team === team ? chain : null;
    this.stats[team].goals++;
    if (!own) scorer.tally.goals++;
    if (assist) assist.tally.assists++;
    this.play.settleShot('goal');
    this.keeperOf(other(team)).tally.conceded++;
    const rec: GoalRecord = { team, scorer, own, assist, time: this.clock.text };
    this.goals.push(rec);
    this.scorer = own ? (this.teams[team][9]!.out ? this.active(team)[1]! : this.teams[team][9]!) : scorer;
    this.advantage = null;
    this.carrier = null;
    this.enter('GOAL_CONFIRMATION');
    this.events.emit('goal', rec);
    this.events.emit('whistle', 'long');
    for (const p of this.all) p.order = null;
    this.brains.forEach((b) => b.celebrate(team));
  }

  private overGoalLine(near: boolean): void {
    const attacking: Side = (this.dir[0] < 0) === near ? 0 : 1;
    const defending = other(attacking);
    const x = this.world.ballPos.x;
    const z = near ? 0 : PITCH.length;
    const inward = near ? 1 : -1;
    this.play.settleShot('off');
    if (this.lastTouch?.team === defending) {
      this.stats[attacking].corners++;
      this.stop('corner', attacking, Math.sign(x || 1) * (PITCH.halfWidth - 0.35), z + inward * 0.35);
    } else this.stop('goalKick', defending, Math.sign(x || 1) * 5, z + inward * PITCH.sixDepth);
  }

  /** The ball is dead; play restarts for `team`. */
  stop(kind: RestartKind, team: Side, x: number, z: number): void {
    if (!this.live) return;
    if (this.world.held) this.guards.forEach((g) => g.reset());
    this.carrier = null;
    this.advantage = null;
    this.play.offside.clear();
    this.play.pass = null;
    this.play.settleShot('off');
    this.restart = { kind, team, x, z, taker: null, yaw: 0, t: 0, taken: false };
    for (const p of this.all) p.order = null;
    this.enter('BALL_OUT_OF_PLAY');
    if (kind !== 'throwIn') this.events.emit('whistle', 'short');
  }

  offside(p: Footballer): void {
    this.stats[p.team].offsides++;
    this.events.emit('offside', { player: p });
    this.stop('indirect', other(p.team), p.x, p.z);
  }

  /** `severity` 0..1 from closing speed, direction and how much of the ball was won. */
  foul(by: Footballer, on: Footballer, severity: number): void {
    if (!this.live) return;
    const team = on.team;
    this.stats[by.team].fouls++;
    by.tally.fouls++;
    const x = clamp(on.x, -PITCH.halfWidth + 0.5, PITCH.halfWidth - 0.5);
    const z = clamp(on.z, 0.6, PITCH.length - 0.6);
    this.events.emit('foul', { by, on, x, z });
    const denied = this.ahead(team, z) > 80 && !this.active(by.team).some((q) => q !== by && !q.keeper && this.ahead(team, q.z) > this.ahead(team, z));
    const s = severity + (denied ? 0.3 : 0);
    if (s > FOUL.red) this.card(by, 'red');
    else if (s > FOUL.yellow) this.card(by, 'yellow');
    const box = this.inBox(by.team, x, z);
    // Play on when the side that was fouled still has the ball and somewhere to go.
    const promising = this.carrier && this.carrier.team === team && this.carrier !== on && !box && this.ahead(team, this.ball.z) > 45;
    if (promising && !by.out) {
      this.advantage = { team, x, z, box, until: this.time + FOUL.callback, ball: this.ahead(team, this.ball.z) };
      if (this.state === 'PLAYING') this.enter('ADVANTAGE');
      this.events.emit('advantage', team);
      return;
    }
    this.stop(box ? 'penalty' : 'direct', team, x, z);
  }

  private watchAdvantage(): void {
    const a = this.advantage!;
    if (this.time > a.until) {
      this.advantage = null;
      if (this.state === 'ADVANTAGE') this.enter('PLAYING');
    } else if (this.possession === other(a.team)) this.stop('direct', a.team, a.x, a.z);
  }

  private card(p: Footballer, colour: 'yellow' | 'red'): void {
    const s = this.stats[p.team];
    if (colour === 'yellow') {
      s.yellows++;
      p.cards++;
    }
    const off = colour === 'red' || p.cards >= 2;
    this.events.emit('card', { player: p, colour: off ? 'red' : 'yellow', second: off && colour === 'yellow' });
    if (!off) return;
    s.reds++;
    // A side always needs somebody in goal: a dismissed keeper is replaced by an outfield player.
    if (p.keeper) {
      const stand = this.active(p.team).filter((q) => !q.keeper).sort((a, b) => a.info.attributes.reactions - b.info.attributes.reactions)[0]!;
      const reserve = this.bench[p.team].find((q) => q.role === 'GK');
      if (reserve) {
        this.bench[p.team].splice(this.bench[p.team].indexOf(reserve), 1);
        this.events.emit('substitution', { off: stand.info, on: reserve, team: p.team });
        p.info = reserve;
        p.cards = 0;
      }
      this.leave(stand);
      return;
    }
    this.leave(p);
  }
  private leave(p: Footballer): void {
    p.out = true;
    if (this.carrier === p) this.carrier = null;
    this.humans.forEach((h) => h?.lost(p));
  }

  /** Change a player at a break in play. */
  substitute(team: Side, index: number, bench: number): boolean {
    const p = this.teams[team][index]!;
    const on = this.bench[team][bench];
    if (!on || p.out || this.subsLeft[team] <= 0 || (on.role === 'GK') !== p.keeper || this.live) return false;
    this.subsLeft[team]--;
    this.events.emit('substitution', { off: p.info, on, team });
    this.bench[team].splice(bench, 1);
    p.info = on;
    p.stamina = 1;
    p.cards = 0;
    return true;
  }

  setFormation(team: Side, f: FormationName): void {
    this.formations[team] = f;
    // People keep their bodies and fatigue; only their places in the shape change.
    const players = this.teams[team];
    const order = fit(players.map((p) => p.info), f);
    order.forEach((info, i) => (players.find((p) => p.info === info)!.slot = FORMATIONS[f][i]!));
  }

  private whistleHalf(): void {
    this.play.settleShot('off');
    this.advantage = null;
    this.restart = null;
    this.carrier = null;
    this.play.offside.clear();
    this.humans.forEach((h) => h?.reset());
    for (const p of this.all) p.order = null;
    if (this.clock.half === 1) {
      this.enter('HALFTIME');
      this.events.emit('whistle', 'double');
    } else {
      this.enter('FULLTIME');
      this.events.emit('whistle', 'double');
      const d = this.stats[0].goals - this.stats[1].goals;
      if (d !== 0) this.brains.forEach((b) => b.celebrate(d > 0 ? 0 : 1, true));
    }
  }

  private secondHalf(): void {
    this.dir[0] = this.dir[0] < 0 ? 1 : -1;
    this.dir[1] = this.dir[1] < 0 ? 1 : -1;
    this.deadTime = 0;
    this.clock.startHalf(2);
    for (const p of this.all) p.stamina = Math.min(1, p.stamina + STAMINA.halftime);
    this.kickoff(other(this.options.first), 'SECOND_HALF_KICKOFF');
  }

  // --- Penalties -----------------------------------------------------------------------------------

  penaltyTaker(team: Side): Footballer {
    return this.active(team).filter((p) => !p.keeper).sort((a, b) => b.info.attributes.finishing + b.info.attributes.composure - a.info.attributes.finishing - a.info.attributes.composure)[0]!;
  }

  /** Hand the scene to the shootout's penalty: same ring, run-up, keeper and physics, one kick. */
  startPenalty(team: Side): void {
    const { options, world, rigs } = this;
    this.spotTeam = team;
    this.guards.forEach((g) => g.reset());
    const taker = this.penaltyTaker(team);
    this.restart!.taker = taker;
    const home = options.players[0] ?? options.players[1] ?? 0;
    const human = this.humans.filter(Boolean).length;
    const mode = human === 2 ? 'local' : human === 1 ? (home === team ? 'shooter' : 'keeper') : 'cpu';
    const club = (t: Side, takers = options.clubs[t].takers) => ({ ...options.clubs[t], takers, keeper: penaltyProfile(this.keeperOf(t).info) });
    const teams: [Club, Club] = [club(0), club(1)];
    teams[team] = { ...teams[team], takers: Array.from({ length: 5 }, () => penaltyProfile(taker.info)) };
    const level = ({ beginner: 'beginner', amateur: 'amateur', semiPro: 'amateur', professional: 'professional', worldClass: 'worldClass', elite: 'elite' } as const)[options.level];
    this.spot = new Match({ mode, difficulty: level, home, first: team, suddenOnly: false, rounds: 1, assist: options.assist, seed: Math.floor(this.rng.next() * 1e9), replays: false, intro: false, shotTiming: options.shotTiming, teams, single: true }, world, rigs);
    this.enter('PENALTY_KICK');
    this.events.emit('penalty', this.spot);
    this.spot.begin();
  }

  private tickPenalty([a, b]: [PlayerInput, PlayerInput], confirm: boolean): void {
    const m = this.spot!;
    m.tick({ ...a, confirm: a.confirm || confirm }, b);
    const p = m.penalty;
    const r = p?.result;
    if (!p || !r) return;
    const team = this.spotTeam;
    const { world } = this;
    const taker = this.restart!.taker!;
    const keeper = this.keeperOf(other(team));
    const loose = r.outcome !== 'goal' && !p.keeper.holding && world.lineCall === null && world.ballPos.z > 0.05 && Math.abs(world.ballPos.x) < 30;
    if (!loose && p.stateTime < 1.1 && r.outcome !== 'goal') return;
    if (r.outcome === 'goal' && p.stateTime < 0.5) return;
    // Back into the match. The penalty is played at z = 0; if this side attacks the other way the scene is turned round.
    const flip = this.dir[team] > 0;
    const hips = p.shooter.rig.pos[p.shooter.rig.b.hips]!.clone();
    const kx = p.keeper.x;
    const pos = world.ballPos.clone();
    const vel = world.ballVel.clone();
    const spin = world.ballSpin.clone();
    const held = p.keeper.holding;
    world.clearKinematic();
    this.spot = null;
    const at = (x: number, z: number) => (flip ? { x: -x, z: PITCH.length - z } : { x, z });
    this.setup.around(team);
    const h = at(hips.x, Math.max(6, hips.z));
    taker.place(h.x, h.z, this.dir[team] < 0 ? Math.PI : 0);
    const k = at(kx, 0.6);
    keeper.place(k.x, k.z, this.dir[team] < 0 ? 0 : Math.PI);
    this.lastTouch = r.outcome === 'saved' ? keeper : taker;
    this.stats[team].shots++;
    taker.tally.shots++;
    if (r.outcome === 'goal' || r.outcome === 'saved') this.stats[team].onTarget++;
    else this.stats[team].offTarget++;
    if (r.outcome === 'saved') {
      this.stats[other(team)].saves++;
      keeper.tally.saves++;
    }
    if (flip) {
      pos.set(-pos.x, pos.y, PITCH.length - pos.z);
      vel.set(-vel.x, vel.y, -vel.z);
      spin.set(-spin.x, spin.y, -spin.z);
    }
    this.restart!.taken = true;
    this.events.emit('cut', undefined);
    if (r.outcome === 'goal') {
      world.resetBall(pos);
      world.launch(vel.multiplyScalar(0.3), spin);
      this.play.passer = null;
      this.lastTouch = taker;
      this.enter('PLAYING');
      this.goal(team);
      return;
    }
    world.resetBall(pos);
    if (held) {
      this.enter('PLAYING');
      this.guards[keeper.team].collect(keeper);
      return;
    }
    world.launch(vel, spin);
    keeper.start('rise', 0.7, 0, keeper.yaw);
    this.enter('PLAYING');
    // It may already be on its way out of play.
    if (!loose) {
      this.lastTouch = r.outcome === 'saved' ? keeper : taker;
      this.overGoalLine(!flip);
    }
  }

  /** The ball waits on the grass or in somebody's hands. */
  holdBall(x: number, y: number, z: number): void {
    this.world.placeBall(_v.set(x, y, z), this.resting);
  }

  nearest(t: Side, x: number, z: number, skipKeeper = true): Footballer | null {
    let best: Footballer | null = null;
    let d = Infinity;
    for (const p of this.teams[t]) {
      if (p.out || (skipKeeper && p.keeper)) continue;
      const e = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (e < d) (d = e), (best = p);
    }
    return best;
  }
  /** Distance of the closest opponent, metres. */
  pressure(p: Footballer): number {
    const q = this.nearest(other(p.team), p.x, p.z, false);
    return q ? Math.hypot(q.x - p.x, q.z - p.z) : 99;
  }
  tuning(t: Side) {
    // Team-mates of a person are always sound professionals: the level describes the opponents.
    return this.human(t) ? LEVELS.professional : LEVELS[this.options.level];
  }

  /** 1..10, from what the player actually did. */
  rating(p: Footballer): number {
    const t = p.tally;
    const passing = t.passes ? (t.completed / t.passes - 0.7) * Math.min(1, t.passes / 6) * 1.6 : 0;
    let r = 6.2 + t.goals * 1.1 + t.assists * 0.7 + t.onTarget * 0.15 + passing + (t.tackles + t.interceptions) * 0.18 + t.dribbles * 0.1 - t.lost * 0.05 - t.fouls * 0.15 - p.cards * 0.4;
    if (p.keeper) r += t.saves * 0.45 - t.conceded * 0.45;
    return clamp(Math.round(r * 10) / 10, 3, 10);
  }
}

export const other = (t: Side): Side => (1 - t) as Side;
const NEAR_ROLES: Record<string, string[]> = { GK: ['GK'], LB: ['LB', 'RB', 'CB', 'LW'], RB: ['RB', 'LB', 'CB', 'RW'], CB: ['CB', 'DM', 'LB', 'RB'], DM: ['DM', 'CM', 'CB'], CM: ['CM', 'DM', 'AM'], AM: ['AM', 'CM', 'LW', 'RW'], LW: ['LW', 'RW', 'AM', 'CF', 'LB'], RW: ['RW', 'LW', 'AM', 'CF', 'RB'], CF: ['CF', 'ST', 'AM', 'LW', 'RW'], ST: ['ST', 'CF', 'LW', 'RW'] };
/** Fill a formation: the best natural fit goes in first. */
export function fit(pool: SquadPlayer[], f: FormationName): SquadPlayer[] {
  const slots = FORMATIONS[f];
  const left = [...pool];
  const out: (SquadPlayer | undefined)[] = slots.map(() => undefined);
  for (let level = 0; level < 6; level++)
    slots.forEach((s, i) => {
      if (out[i]) return;
      const role = NEAR_ROLES[s.role]![level];
      const k = level === 5 ? 0 : left.findIndex((p) => p.role === role);
      if (k >= 0 && left[k]) out[i] = left.splice(k, 1)[0];
    });
  return out as SquadPlayer[];
}

const _v = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const now = () => globalThis.performance?.now() ?? 0;
export { angleDiff, GOAL, lerp };
