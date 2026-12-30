import { Quaternion, Vector3 } from 'three';
import { Broadcast, type Scene } from './cameras/broadcast';
import { keyGlyph, PAD_GLYPH, type FootballButton } from './controls/bindings';
import { PHYSICS } from './core/config';
import type { Side } from './football/footballer';
import { idleFootball } from './football/human';
import { FootballMatch, other, type FootballOptions, type FootballState } from './football/match';
import type { Game } from './game';
import { idleInput } from './gameplay/match';
import { Tape } from './replay/tape';
import { football as pages } from './ui/football';
import { goalList, statsTable } from './ui/matchHud';
import { el } from './ui/dom';

interface Clip {
  from: number;
  to: number;
  speed: number;
  view: 'main' | 'behind' | 'low';
}

/** Joins the eleven-a-side simulation to picture, sound, controls and interface. It listens and draws; the match decides. */
export class KickOff {
  readonly match: FootballMatch;
  readonly cam: Broadcast;
  private readonly tape: Tape;
  private readonly prev = new Vector3();
  private readonly shown = new Vector3();
  private readonly turn = new Quaternion();
  private clips: Clip[] = [];
  private clipT = 0;
  private goalAt = -1;
  private shotAt = -1;
  hype = 0.1;
  ready = false;
  /** Substitutions wait for the next stoppage. */
  readonly pending: { team: Side; index: number; bench: number }[] = [];
  private confirm = false;
  /** The picture of a corner is held while the ball is on its way in. */
  private delivery: { x: number; z: number; goal: number; until: number } | null = null;
  private angle: number | null = null;
  private closed = false;
  drawMs = 0;

  constructor(
    private readonly g: Game,
    options: FootballOptions,
  ) {
    this.match = new FootballMatch(options, g.world, g.rigs);
    this.cam = new Broadcast(g.stage.camera);
    this.tape = new Tape(g.rigs.striker_a!.bones.length);
    this.listen();
  }

  async start(): Promise<void> {
    const { g, match } = this;
    g.stage.setFootball(true);
    await g.stage.dressSquad(match, (k) => g.loading(k, 'Teams are getting changed'));
    if (this.closed) return;
    g.matchHud.setMatch(match);
    match.replayHandler = () => this.beginReplay();
    match.begin();
    this.prev.copy(match.ball);
    this.shown.copy(match.ball);
    this.ready = true;
  }

  private listen(): void {
    const { g, match: m } = this;
    const { audio, devices } = g;
    const hud = g.matchHud;
    const club = (t: Side) => m.options.clubs[t].name;
    const rumble = (team: Side | null, strong: number, weak: number, ms: number) => m.humans.forEach((h, i) => h && (team === null || h.team === team) && devices.rumble(i as 0 | 1, strong, weak, ms));
    m.events.on('state', (s) => this.onState(s));
    m.events.on('whistle', (w) => {
      audio.whistle();
      if (w === 'double') setTimeout(() => audio.whistle(), 650);
    });
    m.events.on('kick', (k) => {
      _v.set(k.x, k.y, k.z);
      if (m.state === 'CORNER_KICK') this.delivery = { x: k.x, z: k.z, goal: m.goalZ(k.by.team), until: m.time + 1.5 };
      if (k.speed > 2) audio.kick(_v, Math.min(1, k.speed / 32));
      if (k.type === 'shot') {
        this.shotAt = m.time;
        this.hype = Math.max(this.hype, 0.45);
        rumble(k.by.team, 0.5, 0.3, 90);
      }
    });
    m.events.on('contact', (c) => {
      if (c.kind === 'net') audio.net(c.position, c.strength);
      else if (c.kind === 'ground') audio.bounce(c.position, c.strength);
      else if (c.kind !== 'keeper') {
        audio.post(c.position, c.strength);
        this.gasp();
        rumble(null, 0.8, 0.5, 140);
      }
    });
    m.events.on('save', (s) => {
      audio.glove(_v.set(s.x, s.y, s.z), Math.min(10, s.speed / 3));
      if (s.speed > 12) {
        this.gasp();
        hud.say('Save', s.keeper.info.name, 1.6);
      }
      rumble(s.keeper.team, 0.7, 0.5, 130);
    });
    m.events.on('goal', (r) => {
      this.goalAt = m.time;
      this.hype = 1;
      g.stage.react(r.team, 'celebrate');
      g.stage.react(other(r.team), 'despair');
      hud.say('Goal', `${r.scorer.info.name}${r.own ? ' (own goal)' : ''} ${r.time}${r.assist ? `, assist ${r.assist.info.name}` : ''}`, 4.4, 'big');
      rumble(null, 0.8, 0.8, 420);
      g.stage.squad.signal('point', m.dir[r.team] < 0 ? 0 : Math.PI);
    });
    m.events.on('foul', (f) => {
      hud.say('Foul', f.by.info.name, 1.8);
      rumble(f.on.team, 0.7, 0.3, 160);
      g.stage.squad.signal('point', m.dir[f.on.team] < 0 ? Math.PI : 0);
      audio.groan();
    });
    m.events.on('card', (c) => {
      hud.say(c.colour === 'red' ? 'Red card' : 'Yellow card', `${c.player.info.name}${c.second ? ', second yellow' : ''}`, 3, c.colour);
      g.stage.squad.signal('card', Math.atan2(c.player.x - g.stage.squad.referee.x, c.player.z - g.stage.squad.referee.z));
    });
    m.events.on('offside', (o) => {
      hud.say('Offside', o.player.info.name, 2);
      g.stage.squad.signal('up', 0);
    });
    m.events.on('lock', (l) => hud.say(l.on ? 'Player lock' : 'Lock off', l.player.info.name, 1.4));
    m.events.on('advantage', (t) => {
      hud.say('Advantage', club(t), 1.6);
      g.stage.squad.signal('advantage', m.dir[t] < 0 ? Math.PI : 0);
    });
    m.events.on('tackle', (t) => {
      audio.step(_v.set(t.by.x, 0, t.by.z), t.slide ? 1 : 0.6);
      if (t.won) rumble(t.by.team, 0.5, 0.2, 80);
    });
    m.events.on('bump', (b) => b.strength > 0.5 && audio.step(_v.set(b.x, 1, b.z), Math.min(1, b.strength)));
    m.events.on('cut', () => {
      g.stage.squad.cut();
      this.tape.cut();
      this.prev.copy(m.ball);
      this.cam.cut();
    });
    m.events.on('substitution', (s) => {
      hud.say('Substitution', `${s.on.name} for ${s.off.name}`, 2.6);
      g.stage.squad.refresh(g.quality);
    });
    m.events.on('tactic', (t) => hud.say(pages.tacticName(m, t.team), club(t.team), 1.5));
    m.events.on('penalty', (spot) => g.beginSpot(spot, m));
    m.events.on('finished', () => pages.results(g, this));
  }

  private gasp(): void {
    this.hype = Math.max(this.hype, 0.6);
    this.g.stage.react(0, 'gasp');
    this.g.stage.react(1, 'gasp');
  }

  private onState(s: FootballState): void {
    const { g, match: m } = this;
    const hud = g.matchHud;
    const [a, b] = m.options.clubs;
    if (s !== 'HALFTIME') hud.sheet(null);
    if (!m.live) {
      for (const p of this.pending.splice(0)) m.substitute(p.team, p.index, p.bench);
    }
    const r = m.restart;
    const who = r ? m.options.clubs[r.team].name : '';
    switch (s) {
      case 'STADIUM_INTRO':
        hud.say(`${a.name} v ${b.name}`, 'Two halves of ninety seconds', 5.6, 'big');
        break;
      case 'FIRST_HALF_KICKOFF':
        hud.say('Kick-off', who, 1.4);
        this.hype = 0.5;
        break;
      case 'SECOND_HALF_KICKOFF':
        hud.say('Second half', 'The sides have changed ends', 1.8);
        break;
      case 'CORNER_KICK':
        hud.say('Corner', who, 1.6);
        this.hype = Math.max(this.hype, 0.4);
        break;
      case 'DIRECT_FREE_KICK':
        hud.say('Free kick', who, 1.5);
        break;
      case 'INDIRECT_FREE_KICK':
        hud.say('Indirect free kick', who, 1.5);
        break;
      case 'BALL_OUT_OF_PLAY':
        if (r?.kind === 'penalty') {
          hud.say('Penalty', who, 2.4, 'big');
          this.hype = 0.9;
          void g.preparePenalty(m, r.team);
        }
        break;
      case 'HALFTIME':
        hud.sheet(el('div', {}, el('h2', {}, `Half-time: ${m.stats[0].goals} – ${m.stats[1].goals}`), goalList(m), statsTable(m, true), el('p.note', {}, g.touch.used ? 'Tap Skip to go on. Pause opens tactics and substitutions.' : `${this.glyph('cross')} goes on. ${g.devices.lastDevice === 'pad' ? 'Options' : 'Esc'} opens tactics and substitutions.`)));
        this.benchChanges();
        break;
      case 'FULLTIME': {
        const d = m.stats[0].goals - m.stats[1].goals;
        hud.say('Full time', d === 0 ? 'A draw' : `${club(d > 0 ? a : b)} win`, 3.4, 'big');
        this.hype = 1;
        break;
      }
      default:
    }
    function club(c: { name: string }): string {
      return c.name;
    }
  }

  /** The computer rests its most tired players at half-time. */
  private benchChanges(): void {
    const { match: m } = this;
    for (const t of [0, 1] as Side[]) {
      if (m.human(t)) continue;
      const tired = m.active(t).filter((p) => !p.keeper).sort((x, y) => x.stamina - y.stamina).slice(0, 2);
      for (const p of tired) {
        if (p.stamina > 0.55) continue;
        const i = m.bench[t].findIndex((q) => q.role !== 'GK' && (q.role === p.info.role || q.role[1] === p.info.role[1]));
        if (i >= 0) m.substitute(t, m.teams[t].indexOf(p), i);
      }
    }
  }

  // --- Clock -----------------------------------------------------------------------------------------

  tick(time: number): void {
    const { g, match: m } = this;
    if (!this.ready) return;
    this.prev.copy(m.ball);
    const read = (s: 0 | 1) => {
      const i = g.devices.sampleField(s, time, PHYSICS.dt, this.cam.right, this.cam.up);
      if (i.edges.some((e) => e.down && e.button === 'cross')) this.confirm = true;
      return this.clips.length ? idleFootball() : i;
    };
    const inputs: [ReturnType<typeof read>, ReturnType<typeof read>] = [read(0), read(1)];
    const waiting = !m.live && !m.setPiece;
    if (this.clips.length && this.confirm) this.endReplay();
    m.tick(inputs, [idleInput(), idleInput()], waiting && this.confirm);
    this.confirm = false;
  }
  /** On-screen skip button. */
  skip(): void {
    this.confirm = true;
  }

  // --- Replay ----------------------------------------------------------------------------------------

  private beginReplay(): boolean {
    const start = this.tape.start;
    const end = this.tape.end;
    if (this.goalAt < 0 || end - start < 2) return false;
    const at = this.goalAt;
    const clip = (from: number, to: number, speed: number, view: Clip['view']): Clip => ({ from: Math.max(start, from), to: Math.min(end, to), speed, view });
    const shot = this.shotAt > at - 4 ? this.shotAt : at - 1.2;
    this.clips = [clip(at - 4.6, at + 1, 1, 'main'), clip(shot - 0.5, at + 0.7, 0.42, 'behind'), clip(shot - 0.7, shot + 0.7, 0.35, 'low')];
    this.clipT = this.clips[0]!.from;
    this.cam.cut();
    return true;
  }
  private endReplay(): void {
    this.clips = [];
    this.match.replayBusy = false;
    this.g.stage.squad.cut();
    this.cam.cut();
  }
  get replaying(): boolean {
    return this.clips.length > 0;
  }

  // --- Picture ---------------------------------------------------------------------------------------

  private scene(): Scene {
    const m = this.match;
    const view = this.g.settings.field.view;
    const { squad } = this.g.stage;
    if (this.delivery && (m.time > this.delivery.until || (!m.live && m.state !== 'CORNER_KICK'))) this.delivery = null;
    if (m.state !== 'GOAL_CELEBRATION') this.angle = null;
    switch (m.state) {
      case 'STADIUM_INTRO':
        return { kind: 'intro', t: m.stateTime };
      case 'TEAM_PRESENTATION':
        return { kind: 'teams', t: m.stateTime };
      case 'GOAL_CELEBRATION': {
        const p = m.scorer!;
        if (m.stateTime < 0.5) return { kind: 'play', view };
        // From wherever nobody stands in the way, in front of the scorer if possible.
        this.angle ??= [0.25, -0.35, 0.9, -1, 1.6, -1.7, 2.6].map((a) => {
          let clear = 3;
          for (const q of m.all) {
            if (q === p || q.out) continue;
            for (const d of [1.5, 3, 4.6]) clear = Math.min(clear, Math.hypot(q.x - p.x - Math.sin(p.yaw + a) * d, q.z - p.z - Math.cos(p.yaw + a) * d));
          }
          return { a, v: Math.min(clear, 1.8) - Math.abs(a) * 0.2 };
        }).reduce((a, b) => (b.v > a.v ? b : a)).a + p.yaw;
        return { kind: 'person', head: squad.heads[m.all.indexOf(p)]!, yaw: this.angle };
      }
      default:
    }
    const r = m.restart;
    if (m.setPiece && r) {
      const human = r.taker && m.controlled(r.taker);
      const reach = Math.hypot(r.x, m.goalZ(r.team) - r.z);
      return { kind: 'setPiece', view, x: r.x, z: r.z, yaw: r.yaw, low: !!human && r.kind === 'direct' && reach < 36, ...(r.kind === 'corner' ? { box: m.goalZ(r.team) } : {}) };
    }
    const d = this.delivery;
    if (d) return { kind: 'setPiece', view, x: d.x, z: d.z, yaw: 0, low: false, box: d.goal };
    const h = m.humans[0];
    if (h?.goalie && h.player.keeper && !m.humans[1] && m.live && this.g.settings.field.keeperView) return { kind: 'keeper', x: h.player.x, z: h.player.z, out: -Math.sign(m.zAt(h.team, 0) - 52.5) };
    return { kind: 'play', view };
  }

  draw(dt: number, alpha: number): void {
    const { g, match: m } = this;
    const st = g.stage;
    const { squad } = st;
    const t0 = performance.now();
    if (!this.ready) return;
    const f = g.settings.field;
    // On a small screen the camera comes closer.
    this.cam.zoom = f.zoom * (st.shortSide < 500 ? 0.9 : 1);
    this.cam.height = f.height;
    const ball = this.shown;
    if (this.clips.length) {
      const c = this.clips[0]!;
      this.clipT += dt * c.speed;
      if (this.clipT >= c.to) {
        this.clips.shift();
        this.cam.cut();
        if (this.clips.length) this.clipT = this.clips[0]!.from;
        else this.endReplay();
      }
    }
    if (this.clips.length) {
      const c = this.clips[0]!;
      const bodies = squad.bodies;
      const [near, far] = this.tape.show(this.clipT, bodies.map((b) => b!.motion.rig), ball, this.turn, (i, on) => (bodies[i]!.figure.visible = on));
      st.showNets(near ?? st.restingNet, far ?? st.restingNet);
      const goal = m.goals[m.goals.length - 1]!;
      this.cam.update(dt, { kind: 'replay', view: c.view, goalZ: m.goalZ(goal.team), head: squad.heads[m.all.indexOf(goal.scorer)]! }, { ball, velocity: _zero, attack: 0, own: 0, player: null });
      if (this.cam.jumped) squad.cutPicture();
      squad.posed(dt, st.camera, st.pipeline.pixelHeight);
      squad.mark(false, st.camera);
    } else {
      ball.lerpVectors(this.prev, m.ball, this.prev.distanceToSquared(m.ball) > 4 ? 1 : alpha);
      this.turn.copy(m.world.ballQuat);
      st.showNets(null, null);
      const h = m.humans[0] ?? m.humans[1];
      const own = h ? m.dir[h.team] : m.possession !== null ? m.dir[m.possession] : m.dir[0];
      this.cam.update(dt, this.scene(), { ball, velocity: m.live ? m.world.ballVel : _zero, attack: m.live && m.possession !== null ? m.dir[m.possession] : 0, own, player: m.humans[1] ? null : h?.player ?? null });
      if (this.cam.jumped) squad.cutPicture();
      squad.update(dt, ball, st.camera, st.pipeline.pixelHeight);
      const playing = m.live || m.setPiece;
      squad.mark(playing, st.camera, f.nextMarker);
      if (dt > 0) this.tape.record(m.time, squad.bodies.map((b, i) => (b && !(i < 22 && m.all[i]!.out) ? b.motion.rig : null)), ball, this.turn, [m.world.net, m.world.farNet]);
    }
    st.ball.position.copy(ball);
    st.ball.quaternion.copy(this.turn);
    // Drawn a third larger from the gantry, as a ball is hard to pick out at forty metres. The simulated ball keeps its size.
    st.ball.scale.setScalar(1 + 0.35 * Math.min(1, Math.max(0, (st.camera.position.distanceTo(ball) - 10) / 14)));
    this.drawMs = performance.now() - t0;

    // The crowd rises with the ball near a goal and settles in midfield.
    this.hype *= Math.exp(-dt * (this.hype > 0.4 ? 0.22 : 0.05));
    const threat = m.live ? Math.max(0, 1 - Math.min(ball.z, 105 - ball.z) / 30) * 0.3 : 0;
    const level = Math.max(0.1, this.hype, threat);
    st.setMood(level, 0);
    st.critical = false;
    g.audio.rain(st.raining);
    g.audio.mood(0, level);
    g.audio.listen(st.camera);
    st.fieldPush(ball);
    st.render(dt, ball, this.cam.focus, 0);
    g.matchHud.film(this.clips.length > 0 ? 'replay' : !m.live && !m.setPiece && m.state !== 'BALL_OUT_OF_PLAY' ? 'film' : '');
    g.matchHud.update(dt, m, f, st.camera);
    g.matchHud.setHints(g.touch.used || !g.settings.hud.hints ? '' : this.hints());
  }

  glyph(b: FootballButton): string {
    const c = this.g.settings.controls;
    return this.g.devices.lastDevice === 'pad' ? PAD_GLYPH[c.footballPad[b]] ?? String(c.footballPad[b]) : keyGlyph(c.footballKeys[0][b]).replaceAll(' ', '_');
  }
  private hints(): string {
    const { match: m } = this;
    const k = (b: FootballButton) => this.glyph(b);
    if (this.clips.length || ['STADIUM_INTRO', 'TEAM_PRESENTATION', 'GOAL_CELEBRATION', 'HALFTIME'].includes(m.state)) return `${k('cross')} skip`;
    const h = m.humans[0];
    if (!h) return '';
    if (m.setPiece) {
      if (m.restart?.taker !== h.player) return m.restart?.team === h.team ? '' : `${k('l1')} switch player`;
      if (m.restart?.kind === 'throwIn') return `${k('cross')} short throw|${k('square')} long throw`;
      return `${k('cross')} short|${k('square')} cross or lob|${k('circle')} shoot`;
    }
    if (h.duty === 'goalie') return `${this.g.devices.lastDevice === 'pad' ? 'RS' : (['skillLeft', 'skillRight'] as const).map((a) => keyGlyph(this.g.settings.controls.footballKeys[0][a]).replaceAll(' ', '_')).join('_')} dive|${k('triangle')} rush|${k('circle')} reach|${k('square')} grab|${k('l1')} player`;
    if (h.duty === 'hands') return `${k('cross')} throw|${k('circle')} kick|${k('triangle')} put down`;
    if (h.locked) return `${k('cross')} ask|${k('triangle')} in behind|${k('l3')}_+_${k('r3')} unlock`;
    if (m.clock.elapsed > 22 || m.clock.half > 1) return '';
    return h.attacking() ? `${k('cross')} pass|${k('triangle')} through|${k('square')} lob|${k('circle')} shoot|${k('r2')} sprint` : `${k('l1')} switch|${k('cross')} contain|${k('circle')} tackle|${k('square')} slide|${k('triangle')} goalkeeper out|${k('pad')} be the goalkeeper`;
  }

  dispose(): void {
    this.closed = true;
    this.clips = [];
    this.g.matchHud.hide();
    this.g.stage.squad.clear();
    this.g.stage.setFootball(false);
    this.g.stage.ball.scale.setScalar(1);
    this.g.world.clearKinematic();
  }
}
const _v = new Vector3();
const _zero = new Vector3();
