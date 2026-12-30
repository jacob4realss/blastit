import type { RigData } from '../characters/rig';
import { KEEPER, PACING, PHYSICS, RULES, type Difficulty, type ShotTiming } from '../core/config';
import { KeeperBrain, KeeperMemory } from '../goalkeeper/keeperBrain';
import type { PhysicsWorld } from '../physics/world';
import { Emitter } from '../utils/emitter';
import { Rng } from '../utils/rng';
import { idleKeeper, idleShooter, type KeeperCommand, type ShooterCommand } from './commands';
import { Penalty, type PenaltyResult, type PenaltyState } from './penalty';
import { ShooterBrain } from './shooterBrain';
import { Shootout, type KickOutcome } from './shootout';
import { TEAMS, type PlayerProfile, type Team } from './teams';

/** 'cpu' has nobody playing: used for penalties in a watched match. */
export type Mode = 'versus' | 'shooter' | 'keeper' | 'local' | 'practice' | 'cpu';
export type Controller = 'p1' | 'p2' | 'cpu';
export type MatchState = 'MATCH_INTRO' | 'PLAYER_SELECTION' | PenaltyState | 'REPLAY' | 'SCOREBOARD_UPDATE' | 'NEXT_PENALTY' | 'SUDDEN_DEATH' | 'MATCH_FINISHED';

export interface MatchOptions {
  mode: Mode;
  difficulty: Difficulty;
  /** Player one's team. */
  home: 0 | 1;
  first: 0 | 1;
  suddenOnly: boolean;
  rounds: number;
  assist: number;
  seed: number;
  replays: boolean;
  /** Read as each penalty begins, so a change in the pause menu applies from the next kick. */
  shotTiming: ShotTiming;
  intro: boolean;
  /** Clubs other than the shootout's own two. */
  teams?: [Team, Team];
  /** One penalty inside a longer match: no scoreboard, no next kick. */
  single?: boolean;
}

/** One player's device state for one tick, already translated into game terms. */
export interface PlayerInput {
  shoot: ShooterCommand;
  keep: KeeperCommand;
  confirm: boolean;
  /** Edge-triggered: change penalty taker. */
  nextTaker: boolean;
}
export const idleInput = (): PlayerInput => ({ shoot: idleShooter(), keep: idleKeeper(), confirm: false, nextTaker: false });

export interface TeamStats {
  shots: number;
  goals: number;
  onTarget: number;
  saves: number;
  topKmh: number;
  timed: number;
  excellent: number;
}

export interface MatchEvents {
  state: MatchState;
  /** A new penalty exists: views attach here. */
  penalty: Penalty;
  result: PenaltyResult;
  taker: PlayerProfile;
  finished: { winner: 0 | 1 };
}

const SKILL: Record<Difficulty, number> = { beginner: 0.3, amateur: 0.45, professional: 0.62, worldClass: 0.78, elite: 0.92 };

/** A whole shootout. Headless: the renderer, menus and sound only listen. */
export class Match {
  state: MatchState = 'MATCH_INTRO';
  stateTime = 0;
  readonly events = new Emitter<MatchEvents>();
  readonly teams: [Team, Team];
  readonly shootout: Shootout;
  readonly stats: [TeamStats, TeamStats];
  readonly history: PenaltyResult[] = [];
  penalty: Penalty | null = null;
  takerIndex = 0;
  /** Set by the replay player while it has something to show. */
  replayBusy = false;
  private readonly used: [Set<number>, Set<number>] = [new Set(), new Set()];
  private readonly memory: [KeeperMemory, KeeperMemory] = [new KeeperMemory(), new KeeperMemory()];
  private readonly rng: Rng;
  private readonly shooterAI: ShooterBrain;
  private keeperAI: KeeperBrain;
  private announcedSudden = false;

  constructor(
    readonly options: MatchOptions,
    private readonly world: PhysicsWorld,
    private readonly rigs: Record<string, RigData>,
  ) {
    this.teams = options.teams ?? TEAMS;
    this.rng = new Rng(options.seed);
    this.shootout = new Shootout(options.mode === 'practice' ? options.home : options.first, options.rounds || RULES.rounds, options.suddenOnly);
    const blank = (): TeamStats => ({ shots: 0, goals: 0, onTarget: 0, saves: 0, topKmh: 0, timed: 0, excellent: 0 });
    this.stats = [blank(), blank()];
    this.shooterAI = new ShooterBrain(this.rng, SKILL[options.difficulty]);
    this.keeperAI = new KeeperBrain(this.tuning(), this.rng, this.memory[0]);
    this.announcedSudden = options.suddenOnly;
  }

  begin(): void {
    if (this.options.single) this.startPenalty();
    else if (this.options.intro && this.options.mode !== 'practice') this.enter('MATCH_INTRO');
    else this.select();
  }

  get kickingTeam(): 0 | 1 {
    return this.options.mode === 'practice' ? this.options.home : this.shootout.next;
  }
  get taker(): PlayerProfile {
    return this.teams[this.kickingTeam].takers[this.takerIndex]!;
  }
  get keeperProfile(): PlayerProfile {
    return this.teams[1 - this.kickingTeam]!.keeper;
  }

  controller(role: 'shooter' | 'keeper'): Controller {
    const { mode, home } = this.options;
    const team = role === 'shooter' ? this.kickingTeam : 1 - this.kickingTeam;
    const mine = team === home;
    switch (mode) {
      case 'local':
        return mine ? 'p1' : 'p2';
      case 'versus':
        return mine ? 'p1' : 'cpu';
      case 'shooter':
      case 'practice':
        return mine && role === 'shooter' ? 'p1' : 'cpu';
      case 'keeper':
        return mine && role === 'keeper' ? 'p1' : 'cpu';
      case 'cpu':
        return 'cpu';
    }
  }

  private tuning() {
    const base = KEEPER.levels[this.options.difficulty];
    // A person in goal gets a neutral body: the level only describes the computer.
    return this.controller('keeper') === 'cpu' ? base : { ...KEEPER.levels.worldClass, catchSkill: 0.55 };
  }

  private enter(s: MatchState): void {
    this.state = s;
    this.stateTime = 0;
    this.events.emit('state', s);
  }

  private select(): void {
    const used = this.used[this.kickingTeam];
    if (used.size >= 5) used.clear();
    this.takerIndex = [0, 1, 2, 3, 4].find((i) => !used.has(i))!;
    this.enter('PLAYER_SELECTION');
    this.events.emit('taker', this.taker);
  }

  private cycleTaker(): void {
    const used = this.options.mode === 'practice' ? new Set<number>() : this.used[this.kickingTeam];
    for (let i = 1; i <= 5; i++) {
      const k = (this.takerIndex + i) % 5;
      if (!used.has(k)) {
        this.takerIndex = k;
        this.events.emit('taker', this.taker);
        return;
      }
    }
  }

  private startPenalty(): void {
    const team = this.kickingTeam;
    this.used[team].add(this.takerIndex);
    const pressure = this.options.mode === 'practice' ? 0.1 : this.shootout.pressure();
    const p = new Penalty({
      world: this.world,
      takerRig: this.rigs[this.taker.body]!,
      keeperRig: this.rigs[this.keeperProfile.body]!,
      taker: this.taker,
      keeperTuning: this.tuning(),
      rng: this.rng,
      pressure,
      fatigue: Math.min(0.6, Math.max(0, this.shootout.round - 5) * 0.08),
      assist: this.controller('shooter') === 'cpu' ? 0 : this.options.assist,
      shotTiming: this.options.shotTiming,
      moment: this.options.mode === 'practice' ? 'normal' : this.shootout.moment(),
    });
    this.penalty = p;
    this.keeperAI = new KeeperBrain(this.tuning(), this.rng, this.memory[1 - team]!);
    this.keeperAI.newKick();
    this.shooterAI.newKick(this.taker, pressure, p.ring !== null);
    this.state = p.state;
    this.stateTime = 0;
    p.events.on('state', (s) => {
      this.state = s;
      this.stateTime = 0;
      this.events.emit('state', s);
    });
    p.events.on('resolved', (r) => this.score(r));
    this.events.emit('penalty', p);
    this.events.emit('state', p.state);
  }

  private score(r: PenaltyResult): void {
    const team = this.kickingTeam;
    const s = this.stats[team];
    s.shots++;
    if (r.outcome === 'goal') s.goals++;
    if (r.outcome === 'goal' || r.outcome === 'saved') s.onTarget++;
    if (r.outcome === 'saved') this.stats[1 - team]!.saves++;
    s.topKmh = Math.max(s.topKmh, r.kmh);
    if (r.timing !== 'none' || r.composure) s.timed++;
    if (r.timing === 'excellent' || r.composure?.grade === 'perfect') s.excellent++;
    this.memory[1 - team]!.record(this.taker.name, r.end.x);
    this.history.push(r);
    this.pending = r.outcome;
    this.events.emit('result', r);
  }
  private pending: KickOutcome | null = null;

  tick(p1: PlayerInput, p2: PlayerInput): void {
    this.stateTime += PHYSICS.dt;
    const of = (c: Controller) => (c === 'p1' ? p1 : c === 'p2' ? p2 : null);
    const shooter = of(this.controller('shooter'));
    const keeper = of(this.controller('keeper'));
    const confirm = p1.confirm || p2.confirm;

    switch (this.state) {
      case 'MATCH_INTRO':
        if (confirm || this.stateTime > PACING.intro) this.select();
        return;
      case 'PLAYER_SELECTION':
        if (shooter?.nextTaker) this.cycleTaker();
        if (confirm || (this.stateTime > (shooter ? 12 : PACING.selection))) this.startPenalty();
        return;
      case 'REPLAY':
        if (confirm || !this.replayBusy) this.afterReplay();
        return;
      case 'SCOREBOARD_UPDATE':
        if ((confirm && this.stateTime > 0.3) || this.stateTime > PACING.scoreboard) this.enter('NEXT_PENALTY');
        return;
      case 'NEXT_PENALTY':
        this.advance();
        return;
      case 'SUDDEN_DEATH':
        if ((confirm && this.stateTime > 0.3) || this.stateTime > 2.4) this.select();
        return;
      case 'MATCH_FINISHED':
        return;
    }

    const p = this.penalty!;
    if (confirm) {
      if (this.state === 'BALL_PLACEMENT' || this.state === 'PLAYER_POSITIONING') p.skipPreparation();
      else if (this.state === 'PLAYER_REACTION' && p.stateTime > 0.3) return this.afterReaction();
    }
    p.tick(shooter?.shoot ?? this.cpuShoot(p), keeper?.keep ?? this.cpuKeep(p));
    if (p.state === 'PLAYER_REACTION' && p.stateTime > PACING.reaction) this.afterReaction();
  }

  private cpuShoot(p: Penalty): ShooterCommand {
    if (!(p.canShoot || p.state === 'POWER_CHARGING' || p.state === 'RUN_UP' || p.state === 'FOOT_PLANT')) return idleShooter();
    return this.shooterAI.update(PHYSICS.dt, {
      phase: p.canShoot ? 'waiting' : p.state === 'POWER_CHARGING' ? 'charging' : 'runup',
      power: p.power,
      toContact: p.shooter.timeToContact,
      ring: p.ring && !p.ring.captured ? p.ring.toSmallest : null,
      keeperX: p.keeper.x,
      keeperDive: p.keeper.dive?.dir ?? 0,
    });
  }
  private cpuKeep(p: Penalty): KeeperCommand {
    if (p.state === 'BALL_PLACEMENT' || p.state === 'PLAYER_POSITIONING' || p.result) return idleKeeper();
    return this.keeperAI.update(PHYSICS.dt, p.view(), this.taker.name, p.keeper.x);
  }

  private afterReaction(): void {
    if (this.options.single) return;
    if (this.options.replays) {
      this.replayBusy = true;
      this.enter('REPLAY');
      // With nobody listening the flag must not strand the match.
      if (!this.replayHandler?.()) this.replayBusy = false;
    } else this.afterReplay();
  }
  /** Installed by the view. Returns false when there is nothing to show. */
  replayHandler: (() => boolean) | null = null;

  private afterReplay(): void {
    if (this.options.mode === 'practice') {
      this.pending = null;
      this.used[this.kickingTeam].clear();
      const keep = this.takerIndex;
      this.select();
      this.takerIndex = keep;
      this.startPenalty();
      return;
    }
    if (this.pending) this.shootout.record(this.takerIndex, this.pending);
    this.pending = null;
    this.enter('SCOREBOARD_UPDATE');
  }

  private advance(): void {
    const w = this.shootout.winner;
    if (w !== null) {
      this.enter('MATCH_FINISHED');
      this.events.emit('finished', { winner: w });
    } else if (this.shootout.suddenDeath && !this.announcedSudden) {
      this.announcedSudden = true;
      this.enter('SUDDEN_DEATH');
    } else this.select();
  }
}
