import { Vector3 } from 'three';
import { KeeperMotion } from './animation/keeperMotion';
import { ShooterMotion } from './animation/shooterMotion';
import { Audio } from './audio/audio';
import { Director, type Shot, type Subjects } from './cameras/director';
import { Rig, type RigData } from './characters/rig';
import { keyGlyph, PAD_GLYPH, type Action } from './controls/bindings';
import { Devices } from './controls/devices';
import { PHYSICS } from './core/config';
import { FixedLoop } from './core/fixedLoop';
import { loadSettings, saveSettings, type Settings } from './core/settings';
import { targetToStick } from './gameplay/aim';
import { VIEW_LABEL, VIEWS } from './cameras/broadcast';
import { idleFootball } from './football/human';
import type { FootballMatch, FootballOptions } from './football/match';
import type { Side } from './football/footballer';
import { KickOff } from './kickoff';
import { football } from './ui/football';
import { MatchHud } from './ui/matchHud';
import { idleInput, Match, type MatchOptions, type MatchState } from './gameplay/match';
import { penaltyProfile } from './football/squads';
import { SPOT, type Penalty } from './gameplay/penalty';
import { TEAMS } from './gameplay/teams';
import { initPhysics, PhysicsWorld } from './physics/world';
import { guessQuality, lower, thisMachine } from './rendering/detect';
import type { QualityName } from './rendering/quality';
import { Stage, loadRigs } from './rendering/stage';
import { capture, frameSize, type Filmed, type Frame } from './replay/frame';
import { Recorder, ReplayPlayer } from './replay/recorder';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { Diagnostics } from './ui/diagnostics';
import { isTouch, Touch, type TouchMode } from './ui/touch';
import { Landscape } from './ui/landscape';
import { screens } from './ui/screens';

const LOADING = 'loading';

/** Wires simulation, picture, sound and interface together. Owns the clock and nothing else. */
export class Game {
  readonly settings: Settings = loadSettings();
  readonly devices = new Devices(this.settings.controls);
  readonly audio = new Audio(this.settings.volumes);
  readonly menu = new Menu();
  readonly hud = new Hud();
  readonly diagnostics = new Diagnostics();
  readonly landscape = new Landscape(() => this.endFootball());
  readonly touch = new Touch(this.devices, this.settings.field.touch, { pause: () => this.togglePause(), angle: () => this.replayKey('angle'), skip: () => this.kick?.skip() });
  readonly matchHud = new MatchHud();
  /** Eleven a side, when that is being played. `match` is then only set during a penalty in it. */
  kick: KickOff | null = null;
  private curtain: HTMLElement | null = null;
  match: Match | null = null;
  stage!: Stage;
  world!: PhysicsWorld;
  rigs!: Record<string, RigData>;
  private director!: Director;
  private readonly loop = new FixedLoop(() => this.tick());
  private readonly recorder = new Recorder();
  readonly replay = new ReplayPlayer(this.recorder);
  /** Two people standing on a pitch, for the menu and between penalties. */
  private idle!: Filmed & { shooter: ShooterMotion; keeper: KeeperMotion };
  private prev!: Frame;
  private cur!: Frame;
  private tickTime = 0;
  private last = 0;
  private clock = 0;
  private hype = 0;
  private casting: string | null = null;
  paused = false;
  private guess: QualityName | null = null;
  private reticle = true;
  private simMs = 0;
  private focusPoint = new Vector3(0, 0, 9);
  private wasPressed = new Set<number>();
  private repeat = { dir: 0, at: 0 };
  readonly errors: string[] = [];

  constructor(
    private readonly view: HTMLElement,
    private readonly ui: HTMLElement,
  ) {}

  async start(): Promise<void> {
    this.ui.append(this.touch.root, this.matchHud.root, this.hud.root, this.menu.root, this.landscape.root, this.diagnostics.root);
    if (isTouch()) this.devices.lastDevice = 'touch';
    this.landscape.onChange = (b) => {
      this.devices.releaseAll();
      this.audio.suspend(b || this.paused);
    };
    const progress = (k: number, label: string) => this.loading(k, label);
    progress(0.03, 'Physics');
    [, this.rigs] = await Promise.all([initPhysics(), loadRigs()]);
    this.world = new PhysicsWorld();
    this.stage = new Stage(this.view, this.world.net, this.world.farNet, this.rigs, this.quality);
    this.stage.pipeline.dynamic = this.settings.dynamicResolution;
    this.stage.setWeather(this.settings.weather, this.settings.reducedFlashing);
    this.stage.weather.onThunder = (s) => this.audio.thunder(s.delay, s.distance);
    this.director = new Director(this.stage.camera);
    this.resize();
    await this.stage.load((k, l) => progress(0.05 + k * 0.95, l));
    await this.setIdle(0, 0);
    this.menu.onSound = (k) => this.audio.ui(k);
    this.listen();
    this.loading(null);
    screens.main(this);
    this.last = performance.now();
    this.stage.pipeline.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Cover the screen while something is prepared; null takes the cover away. */
  loading(k: number | null, label = ''): void {
    if (k === null) {
      this.curtain?.remove();
      this.curtain = null;
      return;
    }
    if (!this.curtain) {
      this.curtain = document.createElement('div');
      this.curtain.className = LOADING;
      this.curtain.innerHTML = '<h1>ELEVEN</h1><div><i></i></div><p></p>';
      this.ui.append(this.curtain);
    }
    this.curtain.querySelector('i')!.style.transform = `scaleX(${k})`;
    this.curtain.querySelector('p')!.textContent = label;
  }

  // --- Eleven a side -------------------------------------------------------------------------------

  async startFootball(o: FootballOptions): Promise<void> {
    this.menu.close();
    this.leave();
    this.loading(0, 'Teams are getting changed');
    this.devices.releaseAll();
    this.devices.twoPlayers = o.players[0] !== null && o.players[1] !== null;
    this.devices.assign();
    this.casting = 'football';
    this.hud.root.hidden = true;
    this.landscape.want(true, isTouch());
    const k = (this.kick = new KickOff(this, o));
    await k.start();
    if (this.kick !== k) return;
    this.casting = null;
    this.loading(null);
  }
  /** Put away whatever is being played. */
  private leave(): void {
    this.kick?.dispose();
    this.kick = null;
    this.match = null;
    this.replay.stop();
    this.hud.clear();
    this.hud.root.classList.remove('single');
    this.hud.root.hidden = false;
    this.paused = false;
    this.audio.suspend(false);
  }
  endFootball(): void {
    this.leave();
    this.landscape.want(false);
    this.hype = 0.1;
    void this.setIdle(0, 0);
    screens.main(this);
  }
  /** Level at full time: the same two clubs go to the spot. */
  shootoutFrom(m: FootballMatch): void {
    const { players, clubs, level } = m.options;
    const people = players.filter((p) => p !== null).length;
    const difficulty = level === 'semiPro' ? 'amateur' : level;
    this.leave();
    this.landscape.want(false);
    this.startMatch({ mode: people === 2 ? 'local' : people ? 'versus' : 'cpu', difficulty, home: players[0] ?? 0, first: m.options.first, suddenOnly: false, rounds: 5, assist: this.settings.assist, seed: m.options.seed + 1, replays: this.settings.replays, intro: true, shotTiming: this.settings.shotTiming, teams: clubs });
  }

  /** Fetch the detailed bodies while the players walk to the spot. */
  async preparePenalty(m: FootballMatch, team: Side): Promise<void> {
    const taker = m.penaltyTaker(team);
    const { clubs } = m.options;
    await Promise.all([this.stage.model(clubs[team], penaltyProfile(taker.info)), this.stage.model(clubs[1 - team]!, penaltyProfile(m.keeperOf((1 - team) as Side).info))]);
  }
  /** A penalty in the match is shown and played exactly like one in a shootout. */
  beginSpot(spot: Match, m: FootballMatch): void {
    this.stage.setFootball(false);
    this.stage.ball.scale.setScalar(1);
    this.devices.releaseAll();
    this.reticle = spot.options.mode !== 'local';
    this.match = spot;
    this.attach(spot);
    this.hud.root.hidden = false;
    this.hud.root.classList.add('single');
    this.matchHud.film('spot');
    this.casting = 'penalty';
    const team = m.restart!.team;
    void this.stage.cast(spot.teams[team], spot.teams[team].takers[0]!, spot.teams[1 - team]!).then(() => this.casting === 'penalty' && (this.casting = null));
  }
  private endSpot(): void {
    this.match = null;
    this.hud.clear();
    this.hud.root.classList.remove('single');
    this.hud.root.hidden = true;
    this.devices.releaseAll();
    this.stage.setFootball(true);
    this.stage.squad.cut();
  }

  // --- Setup ---------------------------------------------------------------------------------------

  /** Put a taker and the opposing keeper on the pitch with nothing at stake. */
  private async setIdle(team: 0 | 1, taker: number): Promise<void> {
    const teams = this.match?.teams ?? TEAMS;
    const t = teams[team];
    const k = teams[1 - team]!;
    const p = t.takers[taker]!;
    const key = `${p.name}`;
    this.casting = key;
    await this.stage.cast(t, p, k);
    const shooter = new ShooterMotion(new Rig(this.rigs[p.body]!), p.foot, p.style, SPOT.clone());
    shooter.lookAt.set(0.6, 1.5, 2);
    shooter.startAtMark();
    const keeper = new KeeperMotion(new Rig(this.rigs[k.keeper.body]!));
    this.idle = { shooter, keeper, setup: { world: this.world }, time: 0 };
    if (!this.match || this.match.state === 'PLAYER_SELECTION' || this.match.state === 'MATCH_INTRO') {
      this.world.clearKinematic();
      this.world.resetBall(SPOT);
    }
    this.newFrames(this.idle);
    if (this.casting === key) this.casting = null;
  }

  private newFrames(f: Filmed): void {
    const make = (): Frame => ({ t: 0, data: new Float32Array(frameSize(f.shooter.rig.local.length, f.keeper.rig.local.length)), net: null });
    this.cur = capture(f, make(), false);
    this.prev = capture(f, make(), false);
  }

  startMatch(o: MatchOptions): void {
    this.menu.close();
    this.leave();
    this.devices.releaseAll();
    this.devices.twoPlayers = o.mode === 'local';
    this.devices.assign();
    // Sharing a screen, a visible reticle would tell the goalkeeper everything.
    this.reticle = o.mode !== 'local';
    const m = (this.match = new Match(o, this.world, this.rigs));
    this.stage.effects.newMatch();
    this.attach(m);
    m.begin();
  }

  /** Listen to a shootout, or to a single penalty of a full match. */
  private attach(m: Match): void {
    this.hud.setMatch(m);
    m.replayHandler = () => {
      const last = m.history[m.history.length - 1]!;
      return this.replay.start(last.outcome !== 'missed' || m.shootout.pressure() > 0.7);
    };
    m.events.on('state', (s) => this.onState(m, s));
    m.events.on('taker', () => {
      this.hud.showTaker(m, m.controller('shooter') !== 'cpu' ? this.touch.used ? '' : `${this.glyph('nextTaker')} changes taker, ${this.glyph('confirm')} confirms` : null);
      void this.setIdle(m.kickingTeam, m.takerIndex);
    });
    m.events.on('penalty', (p) => this.onPenalty(m, p));
    m.events.on('result', (r) => {
      this.hud.result(r);
      this.hud.refreshScore(m, r.outcome);
      const good = r.outcome === 'goal';
      this.hype = good ? 1 : r.outcome === 'saved' ? 0.75 : 0.25;
      const ours = m.kickingTeam;
      const theirs = (1 - ours) as 0 | 1;
      this.stage.react(good ? ours : theirs, 'celebrate');
      this.stage.react(good ? theirs : ours, 'despair');
      if (!good) this.audio.groan();
      this.devices.rumble(0, good ? 0.6 : 0.3, 0.8, good ? 420 : 200);
    });
    m.events.on('finished', () => screens.results(this));
  }

  private onPenalty(m: Match, p: Penalty): void {
    this.newFrames(p);
    this.stage.effects.newPenalty();
    this.stage.setEffort(this.match?.shootout.round ?? 0);
    this.recorder.start();
    this.hype = 0;
    const at = this.world.ballPos;
    p.events.on('whistle', () => this.audio.whistle());
    p.events.on('footstep', (f) => this.audio.step(_v.set(f.x, 0, f.z), f.strength));
    p.events.on('timing', (t) => {
      if (m.controller('shooter') === 'cpu') return;
      if (this.settings.hud.timing) this.hud.timing(t.grade, t.error);
      this.audio.timing(t.grade);
      if (t.grade === 'excellent') this.devices.rumble(0, 0.1, 0.7, 60);
    });
    p.events.on('composure', (c) => {
      const who = m.controller('shooter');
      if (who === 'cpu') return;
      if (this.settings.hud.timing) this.hud.composure(c);
      this.audio.composure(c.grade);
      const [strong, weak, ms] = c.grade === 'perfect' ? [0, 0.8, 45] : c.grade === 'poor' || c.grade === 'loose' ? [0.4, 0.2, 90] : [0, 0.35, 35];
      this.devices.rumble(who === 'p2' ? 1 : 0, strong!, weak!, ms!);
    });
    p.events.on('strike', (s) => {
      this.audio.kick(at, Math.min(1, s.speed / 34));
      this.stage.effects.strike(at, s.speed, p.time);
      this.devices.rumble(0, 0.4 + p.power * 0.6, 0.4, 110);
    });
    p.events.on('ground', (c) => {
      this.stage.onGround(c, p.time);
      if (c.kind === 'land') this.audio.bodyFall(p.keeper.rig.root);
    });
    p.events.on('contact', (c) => {
      this.stage.onBall(c, p.time);
      if (c.kind === 'net') this.audio.net(c.position, c.strength);
      else if (c.kind === 'ground') this.audio.bounce(c.position, c.strength);
      else if (c.kind === 'keeper') {
        this.audio.glove(c.position, c.strength);
        const k = m.controller('keeper');
        if (k !== 'cpu') this.devices.rumble(k === 'p1' ? 0 : 1, 0.9, 0.6, 160);
      } else {
        this.audio.post(c.position, c.strength);
        this.hype = Math.max(this.hype, 0.5);
        this.stage.react(0, 'gasp');
        this.stage.react(1, 'gasp');
      }
    });
  }

  private onState(m: Match, s: MatchState): void {
    switch (s) {
      case 'MATCH_INTRO':
        this.hud.announce(`${m.teams[0].name} v ${m.teams[1].name}`, m.options.suddenOnly ? 'Sudden death from the first kick' : `Best of ${m.shootout.rounds}`, 'intro');
        void this.setIdle(m.shootout.first, 0);
        break;
      case 'PLAYER_SELECTION':
        this.hud.quiet();
        this.hud.refreshScore(m);
        this.hud.showReplay(null);
        this.hype = 0.12;
        break;
      case 'BALL_PLACEMENT':
        this.stage.react(m.kickingTeam, 'applaud');
        this.hud.hideTaker();
        if (m.options.mode === 'practice') m.penalty!.skipPreparation();
        else {
          const k = m.shootout.stakes();
          const name = m.teams[m.kickingTeam].name;
          if (k.winsIfScored) this.hud.announce('To win it', `${name} score and it is over`, 'stake');
          else if (k.losesIfMissed) this.hud.announce('Must score', `${name} are out if this misses`, 'stake');
        }
        break;
      case 'READY':
        if (!m.penalty?.result) this.hud.quiet();
        break;
      case 'REPLAY':
        this.hud.quiet();
        break;
      case 'SCOREBOARD_UPDATE':
        this.replay.stop();
        this.hud.showReplay(null);
        this.hud.refreshScore(m);
        break;
      case 'SUDDEN_DEATH':
        this.hud.announce('Sudden death', 'Level after equal kicks. Next miss can end it.', 'stake');
        break;
      case 'MATCH_FINISHED':
        this.hype = 1;
        break;
    }
  }

  endMatch(): void {
    this.match = null;
    this.replay.stop();
    this.hud.clear();
    this.paused = false;
    this.hype = 0.1;
    this.audio.suspend(false);
    void this.setIdle(0, 0);
    screens.main(this);
  }

  // --- Clock ---------------------------------------------------------------------------------------

  /** Advance one frame. `now` is the performance clock; tests can call this directly. */
  frame(now: number): void {
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.clock += dt;
    // Count every pass of the frame, not only the last one.
    this.stage.pipeline.renderer.info.autoReset = false;
    this.stage.pipeline.renderer.info.reset();
    this.devices.poll(now);
    this.pollMenuPad(now);
    this.stage.pipeline.adapt(dt * 1000);
    this.relieve();

    const t0 = performance.now();
    if (!this.paused && !this.casting && !this.landscape.blocked) {
      // Simulated ticks are laid out so the newest one ends at `now`: input is matched to the right one.
      this.tickTime = now - Math.min(dt, PHYSICS.maxCatchUp) * 1000 - this.loop.alpha * PHYSICS.dt * 1000;
      this.loop.advance(dt);
      this.replay.update(dt);
    }
    this.simMs = performance.now() - t0;
    if (this.match && this.replay.active === false && this.match.state === 'REPLAY') this.match.replayBusy = false;
    this.interface();
    if (this.landscape.blocked) return;
    this.draw(dt);
    this.diagnostics.update(dt, this, this.simMs);
  }

  /** Touch buttons, or the bare picture with controller prompts: what the settings say, or whatever was used last. */
  private interface(): void {
    if (this.touch.field.arranging) {
      this.touch.used = true;
      return this.touch.show('field');
    }
    const want = this.settings.field.interface;
    const pads = this.devices.pads.length > 0;
    // Without a controller a phone would have nothing left to play with.
    this.touch.used = want === 'touch' || (want === 'pad' ? !pads && isTouch() : this.devices.lastDevice === 'touch');
    const c = document.body.classList;
    c.toggle('touching', this.touch.used);
    c.toggle('bigscreen', !this.touch.used && (want === 'pad' || this.devices.lastDevice === 'pad'));
  }

  private tick(): void {
    this.tickTime += PHYSICS.dt * 1000;
    const m = this.match;
    if (this.casting) return;
    if (this.kick && !m) return this.kick.tick(this.tickTime);
    const swap = this.prev;
    this.prev = this.cur;
    this.cur = swap;
    if (!m || m.state === 'PLAYER_SELECTION' || m.state === 'MATCH_INTRO') {
      this.idle.shooter.update(PHYSICS.dt, REST);
      this.idle.keeper.update(PHYSICS.dt);
      this.idle.time += PHYSICS.dt;
      if (m) m.tick(this.input(0), this.input(1));
      if (!m || m.state === 'PLAYER_SELECTION' || m.state === 'MATCH_INTRO') capture(this.idle, this.cur, false);
      return;
    }
    if (this.kick) {
      this.kick.match.tick([idleFootball(), idleFootball()], [this.input(0), this.input(1)]);
      if (!this.kick.match.spot) return this.endSpot();
    } else m.tick(this.input(0), this.input(1));
    const p = m.penalty!;
    if (m.state === p.state) {
      capture(p, this.cur, false);
      this.recorder.record(p);
    } else this.cur.data.set(this.prev.data);
  }

  private input(slot: 0 | 1) {
    if (this.menu.isOpen) return idleInput();
    const i = this.devices.sample(slot, this.tickTime, PHYSICS.dt, Director.mirrored(this.shot()));
    // While a replay runs its buttons belong to the replay, except skip.
    if (this.match?.state === 'REPLAY') return { ...idleInput(), confirm: i.confirm };
    return i;
  }

  // --- Picture -------------------------------------------------------------------------------------

  private role(): 'shooter' | 'keeper' | 'watch' {
    const m = this.match;
    if (!m) return 'watch';
    if (m.controller('shooter') !== 'cpu') return 'shooter';
    return m.controller('keeper') !== 'cpu' ? 'keeper' : 'watch';
  }

  private shot(): Shot {
    const m = this.match;
    if (!m) return { kind: 'menu', t: this.clock };
    if (this.replay.active && m.state === 'REPLAY') return { kind: 'replay', angle: this.replay.angle };
    switch (m.state) {
      case 'MATCH_INTRO':
        return { kind: 'intro', t: m.stateTime };
      case 'PLAYER_SELECTION':
        return { kind: 'takerFace' };
      case 'BALL_PLACEMENT':
      case 'PLAYER_POSITIONING':
        return { kind: 'takerWalk' };
      case 'PLAYER_REACTION':
        return m.penalty!.result!.outcome === 'saved' ? { kind: 'reactKeeper' } : { kind: 'reactTaker' };
      case 'REPLAY':
      case 'SCOREBOARD_UPDATE':
      case 'NEXT_PENALTY':
      case 'SUDDEN_DEATH':
      case 'MATCH_FINISHED':
        return { kind: 'broadcast' };
      default:
        if (this.role() === 'keeper') return { kind: 'keeper' };
        return { kind: this.settings.camera };
    }
  }

  private drawField(k: KickOff, dt: number): void {
    k.draw(this.paused ? 0 : dt, this.loop.alpha);
    const m = k.match;
    const playing = !this.menu.isOpen && k.ready;
    this.touch.show(!playing || !m.humans[0] ? (playing && !m.live ? 'fieldSkip' : playing ? 'field' : 'none') : m.live || m.setPiece ? 'field' : 'fieldSkip');
    if (m.humans[0]) this.touch.field.doing(m.humans[0].duty), this.touch.field.power(m.humans[0].power);
  }

  private draw(dt: number): void {
    // While bodies are being fetched the last picture stays.
    if (this.kick && this.casting) return;
    if (this.kick && !this.match) return this.drawField(this.kick, dt);
    const m = this.match;
    const st = this.stage;
    const p = m?.penalty ?? null;
    if (this.replay.active && m?.state === 'REPLAY') {
      const [a, b, k] = this.recorder.at(this.replay.t);
      st.show(a, b, k, this.netAt(a, b, k), true);
      const r = this.replay;
      this.hud.showReplay(`${r.paused ? 'Paused' : `${r.speed.toFixed(2)}x`}`);
    } else st.show(this.prev, this.cur, this.loop.alpha, null);

    const gone = this.cur.data;
    const s: Subjects = _s;
    s.ball.copy(st.ball.position);
    const src = this.replay.active ? st.taker!.bones[0]!.position : _v.set(gone[0]!, gone[1]!, gone[2]!);
    s.taker.copy(src);
    s.keeper.copy(st.keeper!.bones[0]!.position);
    s.takerHead.copy(st.head.taker);
    s.keeperHead.copy(st.head.keeper);
    s.foot = m && m.taker.foot === 'L' ? -1 : 1;
    s.tension = p && !p.result ? (p.shooter.phase === 'runup' ? 1 : p.power) : 0;
    s.struck = !!p && p.sinceStrike >= 0;
    const shot = this.shot();
    this.director.update(shot, s, this.paused ? 0 : dt);
    // Only a person at the spot sees the ring; a goalkeeper never sees the opponent's.
    const live = p && m!.state === p.state && this.role() === 'shooter' && this.settings.hud.timing;
    st.ring.update(live ? p.ring : null, this.loop.alpha * PHYSICS.dt);
    this.focusPoint.set(s.ball.x * 0.6 + s.taker.x * 0.2, 0, s.ball.z * 0.5 + s.taker.z * 0.4);

    this.hype *= Math.exp(-dt * (this.hype > 0.4 ? 0.12 : 0.02));
    const quietening = p && !p.result && m && ['READY', 'AIMING', 'POWER_CHARGING', 'RUN_UP', 'FOOT_PLANT', 'BALL_FLIGHT', 'KICK_CONTACT'].includes(m.state) ? 1 : 0;
    st.setMood(Math.max(0.05, this.hype), quietening * (0.55 + 0.45 * (p?.setup.pressure ?? 0)));
    st.critical = quietening === 1;
    this.audio.rain(st.raining);
    this.audio.mood(quietening * (0.5 + 0.5 * (p?.setup.pressure ?? 0)), this.hype);
    this.audio.heartbeat(dt, p?.setup.pressure ?? 0, quietening === 1 && this.role() !== 'watch');
    this.audio.listen(st.camera);
    st.render(this.paused ? 0 : dt, this.focusPoint, this.director.focus, this.director.blur);

    const held = this.devices.slots[m?.controller('shooter') === 'p2' ? 1 : 0].held;
    this.hud.update(dt, m && m.state === p?.state ? p : null, { role: this.role(), toggles: this.settings.hud, reticle: this.reticle, finesse: held.has('finesse'), chip: held.has('chip') }, st.camera, this.view.clientWidth, this.view.clientHeight);
    this.touch.show(this.touchMode());
    this.hud.setHints(this.touch.used ? '' : this.hintText());
    this.updatePointer();
  }

  private blended: Float32Array | null = null;
  private netAt(a: Frame, b: Frame, k: number): Float32Array {
    const rest = this.stage.restingNet;
    if (!a.net && !b.net) {
      // Before the first movement: the untouched net. After it has settled: how it was left.
      let i = this.recorder.frames.indexOf(a);
      while (i >= 0 && !this.recorder.frames[i]!.net) i--;
      return i >= 0 ? this.recorder.frames[i]!.net! : rest;
    }
    const x = a.net ?? rest;
    const y = b.net ?? x;
    const out = (this.blended ??= new Float32Array(x.length));
    for (let i = 0; i < out.length; i++) out[i] = x[i]! + (y[i]! - x[i]!) * k;
    return out;
  }

  glyph(a: Action): string {
    return this.devices.lastDevice === 'pad' ? PAD_GLYPH[this.settings.controls.pad[a]]! : keyGlyph(this.settings.controls.keys[0][a]).replaceAll(' ', '_');
  }

  private touchMode(): TouchMode {
    const m = this.match;
    if (!m || this.menu.isOpen || m.state === 'MATCH_FINISHED') return 'none';
    if (m.state === 'REPLAY') return 'replay';
    const role = this.role();
    if (m.state === 'PLAYER_SELECTION') return role === 'shooter' ? 'taker' : 'skip';
    if (m.state !== m.penalty?.state || m.penalty.result || m.state === 'BALL_PLACEMENT' || m.state === 'PLAYER_POSITIONING') return 'skip';
    return role === 'shooter' ? 'shoot' : role === 'keeper' ? 'keep' : 'skip';
  }

  private hintText(): string {
    const m = this.match;
    if (!m || this.menu.isOpen) return '';
    const g = (a: Action) => this.glyph(a);
    const pad = this.devices.lastDevice === 'pad';
    if (m.state === 'REPLAY') return pad ? '□ slower|△ faster|○ angle|← step_back|→ step|✕ skip' : 'V angle|, slower|. faster|← step back|→ step|Enter skip';
    if (['MATCH_INTRO', 'BALL_PLACEMENT', 'PLAYER_POSITIONING', 'PLAYER_REACTION', 'SCOREBOARD_UPDATE'].includes(m.state)) return `${g('confirm')} skip`;
    const role = this.role();
    const ring = !!m.penalty?.ring;
    if (role === 'shooter') {
      if (m.state === 'READY' || m.state === 'AIMING') return `${pad ? 'L_stick' : this.settings.controls.mouse ? 'WASD_/_mouse' : 'WASD'} aim|${g('kick')} ${ring ? 'press on green, hold for power' : 'hold for power'}|${g('finesse')} finesse|${g('chip')} panenka|${pad ? 'R_stick' : 'Z_X'} start position`;
      if (m.state === 'POWER_CHARGING') return `${g('kick')} release to run up`;
      if (m.state === 'RUN_UP') return `${ring ? '' : `${g('kick')} timed finish|`}${g('slow')} slow|${g('fast')} quicken`;
    }
    if (role === 'keeper' && !m.penalty?.result && m.state !== 'PLAYER_SELECTION') return pad ? `L_stick move|R_stick dive|${g('raise')} raise arms|${g('point')} point|${g('distract')} distract` : `A_D move|WASD_+_${g('kick')} dive|1_2_3_4 gestures`;
    return '';
  }

  private readonly pointerAt = { x: 0, y: 0, moved: 0 };
  private updatePointer(): void {
    const q = this.pointerAt;
    if (performance.now() - q.moved > 6000 || !this.match || this.menu.isOpen) {
      this.devices.pointer = null;
      return;
    }
    // Where the mouse ray meets the goal plane becomes an ordinary stick deflection.
    const cam = this.stage.camera;
    _v.set((q.x / this.view.clientWidth) * 2 - 1, 1 - (q.y / this.view.clientHeight) * 2, 0.5).unproject(cam).sub(cam.position);
    const k = -cam.position.z / _v.z;
    if (k <= 0 || !Number.isFinite(k)) return;
    const mirrored = Director.mirrored(this.shot());
    this.devices.pointer = targetToStick((mirrored ? -1 : 1) * (cam.position.x + _v.x * k), cam.position.y + _v.y * k);
  }

  // --- Interface -----------------------------------------------------------------------------------

  togglePause(): void {
    if (this.kick ? !this.kick.ready || this.kick.match.state === 'MATCH_STATISTICS' : !this.match || this.match.state === 'MATCH_FINISHED') return;
    if (this.paused) this.resume();
    else {
      this.paused = true;
      this.audio.suspend(true);
      if (this.kick) football.pause(this, this.kick);
      else screens.pause(this);
    }
  }
  resume(): void {
    this.paused = false;
    this.audio.suspend(false);
    this.devices.releaseAll();
    this.menu.close();
  }

  /** Move the match controls about over whatever is on the screen, then back to the page it was opened from. */
  arrangeTouch(back: () => void): void {
    this.menu.close();
    this.touch.field.arrange(() => {
      this.applySettings();
      this.touch.show('none');
      back();
    });
  }

  /** The level in use: the one chosen, or what automatic has found to suit this device. */
  get quality(): QualityName {
    const s = this.settings;
    if (s.quality !== 'auto') return s.quality;
    return s.tuned || (this.guess ??= guessQuality(thisMachine()));
  }
  /** Automatic goes down a level when even the lowest resolution is too slow, at a moment when nobody is playing. */
  private relieve(): void {
    const s = this.settings;
    const p = this.stage.pipeline;
    if (!p.exhausted || (this.kick?.match.live && !this.paused) || this.stage.critical) return;
    p.exhausted = false;
    if (s.quality !== 'auto' || this.quality === 'low') return;
    s.tuned = lower(this.quality);
    this.applySettings();
    this.kick && this.stage.squad.refresh(this.quality);
  }

  applySettings(): void {
    const s = this.settings;
    saveSettings(s);
    this.audio.setVolumes(s.volumes);
    this.stage.pipeline.dynamic = s.dynamicResolution;
    this.stage.setQuality(this.quality);
    this.stage.setWeather(s.weather, s.reducedFlashing);
    this.touch.field.apply(s.field.touch);
    this.resize();
  }

  /** Step through the match cameras. */
  nextView(): void {
    const f = this.settings.field;
    f.view = VIEWS[(VIEWS.indexOf(f.view) + 1) % VIEWS.length]!;
    this.applySettings();
    this.diagnostics.notice(`${VIEW_LABEL[f.view]} camera`);
  }

  private replayKey(k: string): boolean {
    const r = this.replay;
    if (!r.active || this.match?.state !== 'REPLAY') return false;
    const speeds = [0.25, 0.5, 1];
    const i = speeds.reduce((b, v, j) => (Math.abs(v - r.speed) < Math.abs(speeds[b]! - r.speed) ? j : b), 0);
    if (k === 'slower') r.setSpeed(speeds[Math.max(0, i - 1)]!);
    else if (k === 'faster') r.setSpeed(speeds[Math.min(2, i + 1)]!);
    else if (k === 'back') r.step(-1);
    else if (k === 'step') r.step(1);
    else if (k === 'angle') r.nextAngle();
    else if (k === 'restart') r.restart();
    else return false;
    return true;
  }

  private pollMenuPad(now: number): void {
    const index = this.devices.assigned[0];
    const p = index === null ? null : navigator.getGamepads()[index];
    if (!p) return;
    const down = new Set<number>();
    p.buttons.forEach((b, i) => b.pressed && down.add(i));
    const hit = (i: number) => down.has(i) && !this.wasPressed.has(i);
    if (down.size) void this.audio.unlock();
    if (this.devices.captured) {
      this.wasPressed = down;
      return;
    }
    if (hit(this.settings.controls.pad.pause)) this.togglePause();
    else if (this.kick && !this.match && !this.menu.isOpen) {
      // The touchpad too, unless it is what takes over the goalkeeper.
      if (hit(8) || (hit(17) && !Object.values(this.settings.controls.footballPad).includes(17))) this.nextView();
    }
    else if (this.menu.isOpen) {
      const y = down.has(12) || (p.axes[1] ?? 0) < -0.6 ? -1 : down.has(13) || (p.axes[1] ?? 0) > 0.6 ? 1 : 0;
      const x = down.has(14) || (p.axes[0] ?? 0) < -0.6 ? -1 : down.has(15) || (p.axes[0] ?? 0) > 0.6 ? 1 : 0;
      const dir = y ? y : x * 2;
      if (dir !== this.repeat.dir || now > this.repeat.at) {
        if (dir) {
          this.repeat.at = now + (dir === this.repeat.dir ? 130 : 420);
          if (y) this.menu.move(y);
          else this.menu.adjust(x);
        }
        this.repeat.dir = dir;
      }
      if (hit(0) && !this.devices.capture) this.menu.activate();
      if (hit(1)) this.menu.back();
      if (hit(0) || hit(1)) this.devices.releaseAll();
    } else if (this.match?.state === 'REPLAY') {
      if (hit(2)) this.replayKey('slower');
      if (hit(3)) this.replayKey('faster');
      if (hit(1)) this.replayKey('angle');
      if (hit(14)) this.replayKey('back');
      if (hit(15)) this.replayKey('step');
    } else if (hit(this.settings.controls.pad.reticle)) this.reticle = !this.reticle;
    this.wasPressed = down;
  }

  private listen(): void {
    addEventListener('resize', () => this.resize());
    addEventListener('keydown', (e) => {
      void this.audio.unlock();
      if (e.code === 'F3') {
        e.preventDefault();
        this.diagnostics.toggle();
        return;
      }
      if (this.menu.isOpen) return this.menu.key(e);
      if (e.repeat && !this.replay.active) return;
      const map: Record<string, string> = { Comma: 'slower', Period: 'faster', ArrowLeft: 'back', ArrowRight: 'step', KeyV: 'angle', KeyB: 'restart' };
      if (this.kick && !this.match && e.code === 'KeyV') return this.nextView();
      if (map[e.code] && this.replayKey(map[e.code]!)) return;
      if (e.code === this.settings.controls.keys[0].pause) this.togglePause();
      else if (e.code === this.settings.controls.keys[0].reticle) this.reticle = !this.reticle;
    });
    // The last thing touched decides which controls are on screen. iOS only allows sound from a finished tap.
    addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch') this.devices.lastDevice = 'touch';
        else if (this.devices.lastDevice === 'touch') this.devices.lastDevice = 'keyboard';
      },
      true,
    );
    addEventListener('click', () => void this.audio.unlock(), true);
    addEventListener('pointerup', () => void this.audio.unlock(), true);
    this.view.addEventListener('pointermove', (e) => e.pointerType !== 'touch' && Object.assign(this.pointerAt, { x: e.clientX, y: e.clientY, moved: performance.now() }));
    this.view.addEventListener('pointerdown', (e) => {
      void this.audio.unlock();
      if (e.pointerType === 'touch') return;
      Object.assign(this.pointerAt, { x: e.clientX, y: e.clientY, moved: performance.now() });
      if (this.match && !this.menu.isOpen && e.button === 0) this.devices.pointerButton(true, e.timeStamp);
    });
    addEventListener('pointerup', (e) => this.devices.pointerButton(false, e.timeStamp));
    this.ui.addEventListener('pointerdown', () => void this.audio.unlock());
    document.addEventListener('visibilitychange', () => document.hidden && (this.match || this.kick) && !this.paused && this.togglePause());
    this.devices.onPadChange = () => {
      const pad = this.devices.pads[0];
      const n = this.devices.pads.length;
      const fewer = n < this.hadPads;
      if (n !== this.hadPads) this.diagnostics.notice(fewer ? 'Controller disconnected' : `${pad?.isSony ? 'PlayStation controller' : 'Controller'} connected`);
      this.hadPads = n;
      if (fewer && (!pad || this.devices.twoPlayers) && (this.match || this.kick) && !this.paused && !this.menu.isOpen) this.togglePause();
      if (this.menu.screen?.id === 'controller') this.menu.refresh();
    };
  }

  private hadPads = 0;

  private resize(): void {
    this.stage.resize(this.view.clientWidth || innerWidth, this.view.clientHeight || innerHeight);
  }
}

const REST = { slow: 0, fast: 0, azimuth: 0, power: 0, strike: 'laces', tell: 1 } as const;
const _v = new Vector3();
const _s: Subjects = { ball: new Vector3(), taker: new Vector3(), takerHead: new Vector3(), keeper: new Vector3(), keeperHead: new Vector3(), foot: 1, tension: 0, struck: false };
