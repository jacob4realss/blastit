import { AmbientLight, CubeCamera, DirectionalLight, HalfFloatType, HemisphereLight, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLCubeRenderTarget, type Mesh } from 'three';
import { CharacterModel } from '../characters/characterModel';
import { Rig, type RigData } from '../characters/rig';
import { assetUrl, motionUrl } from '../core/assets';
import { useClips } from '../animation/library';
import { BALL } from '../core/config';
import { TEAMS, type PlayerProfile, type Team } from '../gameplay/teams';
import type { GoalNet } from '../physics/net';
import { applyFrames, type Frame } from '../replay/frame';
import { bakeCrowdAtlas, Crowd } from '../stadium/crowd';
import { GoalView } from '../stadium/goalView';
import type { FootballMatch } from '../football/match';
import { Squad } from './squad';
import { Pitch } from '../stadium/pitch';
import { Stadium } from '../stadium/stadium';
import type { GroundContact } from '../gameplay/penalty';
import type { CrowdMood } from '../stadium/crowd';
import { TurfMap } from '../stadium/turfMap';
import { Beams } from './air';
import { createBall } from './ballView';
import { ComposureRingView } from './composureRingView';
import { type BallContact, Effects } from './effects';
import { environment, type WeatherName } from './environment';
import { Pipeline } from './pipeline';
import { PlanarReflection } from './planarReflection';
import { QUALITY, type QualityName } from './quality';
import { Weather } from './weather';

export const RIG_NAMES = ['striker_a', 'striker_b', 'keeper_a', 'keeper_b'] as const;
/** Skeletons and the recorded movement that drives them. */
export async function loadRigs(): Promise<Record<string, RigData>> {
  const out: Record<string, RigData> = {};
  await Promise.all(RIG_NAMES.map(async (n) => (out[n] = (await (await fetch(assetUrl(`${n}.rig.json`))).json()) as RigData)));
  useClips(await (await fetch(motionUrl())).arrayBuffer());
  return out;
}

/** Everything visible. Knows nothing about rules: it is handed frames and moods. */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(32, 16 / 9, 0.1, 500);
  readonly pipeline: Pipeline;
  readonly ball: Mesh;
  readonly goal: GoalView;
  /** The goal at the other end, turned to face it. */
  readonly farGoal: GoalView;
  readonly squad: Squad;
  private football = false;
  shortSide = 720;
  private supporters: readonly [Team, Team] = TEAMS;
  readonly ring = new ComposureRingView();
  private readonly stadium: Stadium;
  private pitch!: Pitch;
  private turf!: TurfMap;
  private mirror: PlanarReflection | null = null;
  private beams: Beams | null = null;
  weather!: Weather;
  effects!: Effects;
  /** Set by the game: a penalty is at the point where nothing may flash. */
  critical = false;
  private shownAt = -1;
  private step = 0;
  private crowd!: Crowd;
  private atlas!: ReturnType<typeof bakeCrowdAtlas>;
  private readonly key = new DirectionalLight(0xfff8ee, 3.1);
  private readonly key2 = new DirectionalLight(0xeaf0ff, 1.7);
  private readonly models = new Map<string, Promise<CharacterModel>>();
  taker: CharacterModel | null = null;
  keeper: CharacterModel | null = null;
  readonly head = { taker: new Vector3(0, 1.7, 12), keeper: new Vector3(0, 1.7, 0) };
  private time = 0;

  constructor(
    host: HTMLElement,
    private readonly net: GoalNet,
    farNet: GoalNet,
    private readonly rigs: Record<string, RigData>,
    private quality: QualityName,
  ) {
    const q = QUALITY[quality];
    this.pipeline = new Pipeline(this.scene, this.camera, q);
    host.append(this.pipeline.renderer.domElement);
    this.goal = new GoalView(net);
    this.farGoal = new GoalView(farNet);
    this.farGoal.root.rotation.y = Math.PI;
    this.farGoal.root.position.z = 105;
    this.squad = new Squad();
    this.ball = createBall();
    this.stadium = new Stadium([TEAMS[0].kit.accent, TEAMS[1].kit.accent]);
    this.buildGround();
    this.scene.add(this.goal.root, this.farGoal.root, this.squad.root, this.ball, this.ring.mesh, this.stadium.root);

    // Four corner rigs: two cast shadows, the rest arrive through the baked reflection probe and fills.
    this.key.position.set(-16, 30, 26);
    this.key2.position.set(22, 27, 20);
    for (const l of [this.key, this.key2]) {
      l.castShadow = true;
      l.shadow.bias = -0.00025;
      l.shadow.normalBias = 0.018;
      l.shadow.radius = 2.5;
      const c = l.shadow.camera;
      c.near = 5;
      c.far = 70;
      this.scene.add(l, l.target);
    }
    const f1 = new DirectionalLight(0xcfdcff, 1.1);
    f1.position.set(-18, 24, -18);
    const f2 = new DirectionalLight(0xcfdcff, 1.1);
    f2.position.set(18, 24, -16);
    this.scene.add(f1, f2, new HemisphereLight(0x93a7c9, 0x24381c, 0.3), new AmbientLight(0xffffff, 0.03));
    this.applyShadows();
  }

  async load(progress: (k: number, label: string) => void): Promise<void> {
    progress(0.1, 'Players');
    const people = [
      [TEAMS[0], TEAMS[0].takers[0]!],
      [TEAMS[1], TEAMS[1].takers[0]!],
      [TEAMS[0], TEAMS[0].keeper],
      [TEAMS[1], TEAMS[1].keeper],
    ] as const;
    const loaded = await Promise.all(people.map(([t, p]) => this.model(t, p)));
    progress(0.6, 'Stadium');
    const r = this.pipeline.renderer;
    this.atlas = bakeCrowdAtlas(r, loaded.map((model, i) => ({ model, rig: new Rig(this.rigs[people[i]![1].body]!) })));
    this.buildCrowd();
    progress(0.8, 'Lights');
    // Reflections and soft light come from the stadium itself, photographed once from the pitch.
    const cube = new WebGLCubeRenderTarget(256, { type: HalfFloatType });
    const probe = new CubeCamera(0.5, 400, cube);
    probe.position.set(0, 1.4, 9);
    this.ball.visible = false;
    probe.update(r, this.scene);
    this.ball.visible = true;
    const pm = new PMREMGenerator(r);
    this.scene.environment = pm.fromCubemap(cube.texture).texture;
    this.scene.environmentIntensity = 0.6;
    pm.dispose();
    cube.dispose();
    progress(1, 'Ready');
  }

  private buildCrowd(): void {
    this.crowd?.dispose();
    const [a, b] = this.supporters;
    this.crowd = new Crowd(this.stadium.seats, this.atlas, QUALITY[this.quality].crowdDensity, [
      [a.kit.secondary, a.kit.primary, a.kit.accent],
      [b.kit.accent, b.kit.primary, '#c9b9a5'],
    ]);
    this.scene.add(this.crowd.root);
    this.stadium.setEmpty(QUALITY[this.quality].seats ? this.crowd.empty : []);
  }

  /** Turf, its damage, loose pieces, rain and the mirrored picture: all sized by the quality setting. */
  private buildGround(): void {
    const q = QUALITY[this.quality];
    const old = [this.pitch, this.turf, this.mirror, this.beams, this.weather, this.effects];
    this.pitch?.root.removeFromParent();
    const storm = this.weather?.storm;
    const thunder = this.weather?.onThunder ?? null;
    old.forEach((o) => o?.dispose());
    this.turf = new TurfMap(this.pipeline.renderer, q.turfMap);
    this.turf.reset();
    this.mirror = q.reflection > 0 ? new PlanarReflection(q.reflection) : null;
    this.pitch = new Pitch(q, this.turf, this.mirror);
    this.effects = new Effects(q, this.turf, (x, z, s) => this.pitch.ripple(x, z, s));
    this.weather = new Weather(q.rain);
    this.weather.onThunder = thunder;
    if (storm) this.weather.storm.reduced = storm.reduced;
    this.beams = q.airSteps > 0 ? null : new Beams();
    this.scene.add(this.pitch.root, this.effects.particles.mesh, this.effects.shards.root, this.weather.root);
    if (this.beams) this.scene.add(this.beams.root);
  }

  /** Sweat shows on skin and shirt as the shootout goes on; both have played a match already. */
  setEffort(round: number): void {
    for (const m of [this.taker, this.keeper]) if (m) m.sweat.value = Math.min(1, 0.3 + 0.07 * round);
  }

  setWeather(name: WeatherName, reduced: boolean): void {
    environment.set(name);
    this.weather.storm.reduced = reduced;
  }

  /** Something touched the turf. `t` is the time within the penalty. */
  onGround(c: GroundContact, t: number): void {
    this.effects.ground(c, t);
  }
  onBall(c: BallContact, t: number): void {
    this.effects.ball(c, t);
  }
  get raining(): number {
    return environment.u.uRain.value;
  }
  react(side: 0 | 1, mood: CrowdMood): void {
    this.crowd.react(side, mood, this.ball.position);
  }

  private applyShadows(): void {
    const q = QUALITY[this.quality];
    this.key2.castShadow = q.secondShadow;
    for (const l of [this.key, this.key2]) {
      l.shadow.mapSize.set(q.shadowMap, q.shadowMap);
      l.shadow.map?.dispose();
      l.shadow.map = null;
    }
  }

  setQuality(name: QualityName): void {
    if (name === this.quality) return;
    this.quality = name;
    this.buildGround();
    this.applyShadows();
    this.buildCrowd();
    this.pipeline.setQuality(QUALITY[name]);
    this.squad.setQuality(name);
  }

  /** Load (once) the body, kit, name and number of one player. */
  model(team: Team, p: PlayerProfile): Promise<CharacterModel> {
    let m = this.models.get(p.name);
    if (!m) this.models.set(p.name, (m = CharacterModel.create(team, p)));
    return m;
  }

  async cast(team: Team, taker: PlayerProfile, keeperTeam: Team): Promise<void> {
    const [t, k] = await Promise.all([this.model(team, taker), this.model(keeperTeam, keeperTeam.keeper)]);
    this.taker?.root.removeFromParent();
    this.keeper?.root.removeFromParent();
    this.taker = t;
    this.keeper = k;
    this.scene.add(t.root, k.root);
  }

  show(a: Frame, b: Frame, k: number, recordedNet: Float32Array | null, replaying = false): void {
    if (!this.taker || !this.keeper) return;
    applyFrames(a, b, k, this.taker, this.keeper, this.ball);
    this.goal.update(recordedNet);
    // Cloth and debris live in the time being shown, so slow motion slows them too.
    const t = a.t + (b.t - a.t) * k;
    const d = t - this.shownAt;
    this.shownAt = t;
    this.step = d >= 0 && d < 0.3 ? d : 0;
    for (const m of [this.taker, this.keeper]) m.updateCloth(d >= 0 && d < 0.3 ? d : -1);
    this.effects.update(this.step, t, replaying);
    let i = 0;
    const push = this.pitch.push.value;
    const p = this.ball.position;
    push[i++]!.set(p.x, p.y - BALL.radius, p.z, 0.09);
    for (const m of [this.taker, this.keeper])
      for (const toe of toes(m)) {
        _v.setFromMatrixPosition(m.bones[toe]!.matrixWorld);
        push[i++]!.set(_v.x, _v.y - 0.03, _v.z - 0.03, 0.1);
      }
  }
  /** Players, referee and a crowd in the colours of the two clubs. */
  async dressSquad(m: FootballMatch, progress: (k: number) => void): Promise<void> {
    this.supporters = m.options.clubs;
    this.buildCrowd();
    await this.squad.setMatch(m, this.quality, progress);
  }
  /** Boots and ball flatten the grass nearest the ball. */
  fieldPush(ball: Vector3): void {
    const push = this.pitch.push.value;
    push[0]!.set(ball.x, ball.y - BALL.radius, ball.z, 0.09);
    for (let i = 1; i < 5; i++) push[i]!.y = -9;
  }

  /** Everybody on the pitch instead of a taker and a goalkeeper. */
  setFootball(on: boolean): void {
    if (!on && this.football && this.supporters !== TEAMS && !this.squad.busy) {
      this.supporters = TEAMS;
      this.buildCrowd();
    }
    this.football = on;
    this.squad.root.visible = on;
    if (on) {
      this.taker?.root.removeFromParent();
      this.keeper?.root.removeFromParent();
      this.ring.mesh.visible = false;
    } else if (this.taker && this.keeper) this.scene.add(this.taker.root, this.keeper.root);
  }
  /** The nets as they are, or as they were filmed. */
  showNets(near: Float32Array | null, far: Float32Array | null): void {
    this.goal.update(near);
    this.farGoal.update(far);
  }

  /** Used while a replay shows moments before the net first moved. */
  get restingNet(): Float32Array {
    return this.net.resting;
  }

  setMood(excitement: number, tension: number): void {
    this.crowd.excitement = excitement;
    this.crowd.tension = tension;
  }

  resize(w: number, h: number): void {
    this.shortSide = Math.min(w, h);
    this.pipeline.resize(w, h);
    this.goal.setViewport(w, this.pipeline.pixelHeight);
    this.farGoal.setViewport(w, this.pipeline.pixelHeight);
  }

  render(dt: number, focusPoint: Vector3, focus: number, blur: number): void {
    this.time += dt;
    // Shadow frusta follow the action so their resolution is spent where it is seen.
    const reach = this.football ? 27 : 9;
    for (const l of [this.key, this.key2]) {
      const c = l.shadow.camera;
      const cx = Math.round(this.football ? focusPoint.x - 3 : focusPoint.x * 0.5);
      const cz = Math.round(this.football ? focusPoint.z : Math.min(12, Math.max(2, focusPoint.z * 0.8 + 1)));
      const off = l === this.key ? OFF1 : OFF2;
      l.target.position.set(cx, 0, cz);
      l.position.copy(off).add(l.target.position);
      if (c.right !== reach) {
        c.left = c.bottom = -reach;
        c.right = c.top = reach;
        c.far = this.football ? 110 : 70;
        l.shadow.bias = this.football ? -0.0006 : -0.00025;
        l.shadow.normalBias = this.football ? 0.05 : 0.018;
        c.updateProjectionMatrix();
      }
    }
    environment.update(this.time, dt);
    this.effects.shards.root.visible = this.camera.position.distanceTo(focusPoint) < 20;
    this.pitch.update(focusPoint, this.ball.position, this.camera);
    this.turf.update(dt);
    this.stadium.update(this.time, dt);
    this.crowd.update(dt);
    this.weather.update(dt, this.critical, this.camera, focusPoint);
    const flash = environment.u.uFlash.value;
    const wet = environment.u.uWet.value;
    // Heavy cloud takes a little off the ambient light; a flash fills it for a moment.
    this.scene.environmentIntensity = 0.6 * (1 - 0.18 * environment.u.uCloud.value) + 0.35 * flash;
    if (!this.football) for (const [m, v] of [[this.taker, this.head.taker], [this.keeper, this.head.keeper]] as const) m?.bones[HEAD_CACHE(m)]?.getWorldPosition(v);
    if (this.mirror && wet > 0.01) this.mirror.render(this.pipeline.renderer, this.scene, this.camera, [this.pitch.root, this.ring.mesh, this.effects.particles.mesh, ...this.weather.hidden]);
    this.pipeline.render(focus, blur);
  }

  dispose(): void {
    this.models.forEach((p) => void p.then((m) => m.dispose()));
    this.ring.dispose();
    this.squad.dispose();
    for (const o of [this.pitch, this.turf, this.mirror, this.beams, this.weather, this.effects]) o?.dispose();
    this.stadium.dispose();
    this.crowd.dispose();
    this.pipeline.dispose();
  }
}
const OFF1 = new Vector3(-13, 26, 15);
const OFF2 = new Vector3(17, 24, 11);
const heads = new WeakMap<CharacterModel, number>();
const HEAD_CACHE = (m: CharacterModel): number => {
  let i = heads.get(m);
  if (i === undefined) heads.set(m, (i = m.bones.findIndex((b) => b.name === 'head')));
  return i;
};

const _v = new Vector3();
const feet = new WeakMap<CharacterModel, number[]>();
const toes = (m: CharacterModel): number[] => {
  let t = feet.get(m);
  if (!t) feet.set(m, (t = m.bones.flatMap((b, i) => (b.name.startsWith('toe') ? [i] : []))));
  return t;
};
