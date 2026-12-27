import { AmbientLight, CubeCamera, DirectionalLight, HalfFloatType, HemisphereLight, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLCubeRenderTarget, type Mesh } from 'three';
import { CharacterModel } from '../characters/characterModel';
import { Rig, type RigData } from '../characters/rig';
import { assetUrl } from '../core/assets';
import { TEAMS, type PlayerProfile, type Team } from '../gameplay/teams';
import type { GoalNet } from '../physics/net';
import { applyFrames, type Frame } from '../replay/frame';
import { bakeCrowdAtlas, Crowd } from '../stadium/crowd';
import { GoalView } from '../stadium/goalView';
import { Pitch } from '../stadium/pitch';
import { Stadium } from '../stadium/stadium';
import { createBall } from './ballView';
import { ComposureRingView } from './composureRingView';
import { Pipeline } from './pipeline';
import { QUALITY, type QualityName } from './quality';

export const RIG_NAMES = ['striker_a', 'striker_b', 'keeper_a', 'keeper_b'] as const;
export async function loadRigs(): Promise<Record<string, RigData>> {
  const out: Record<string, RigData> = {};
  await Promise.all(RIG_NAMES.map(async (n) => (out[n] = (await (await fetch(assetUrl(`${n}.rig.json`))).json()) as RigData)));
  return out;
}

/** Everything visible. Knows nothing about rules: it is handed frames and moods. */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(32, 16 / 9, 0.1, 500);
  readonly pipeline: Pipeline;
  readonly ball: Mesh;
  readonly goal: GoalView;
  readonly ring = new ComposureRingView();
  private readonly stadium: Stadium;
  private pitch: Pitch;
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
    private readonly rigs: Record<string, RigData>,
    private quality: QualityName,
  ) {
    const q = QUALITY[quality];
    this.pipeline = new Pipeline(this.scene, this.camera, q);
    host.append(this.pipeline.renderer.domElement);
    this.pitch = new Pitch(q);
    this.goal = new GoalView(net);
    this.ball = createBall();
    this.stadium = new Stadium([TEAMS[0].kit.accent, TEAMS[1].kit.accent]);
    this.scene.add(this.pitch.root, this.goal.root, this.ball, this.ring.mesh, this.stadium.root);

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
    this.crowd?.mesh.removeFromParent();
    this.crowd?.dispose();
    const [a, b] = TEAMS;
    this.crowd = new Crowd(this.stadium.seats, this.atlas, QUALITY[this.quality].crowdDensity, [
      [a.kit.secondary, a.kit.primary, a.kit.accent],
      [b.kit.accent, b.kit.primary, '#c9b9a5'],
    ]);
    this.scene.add(this.crowd.mesh);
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
    this.pitch.root.removeFromParent();
    this.pitch.dispose();
    this.pitch = new Pitch(QUALITY[name]);
    this.scene.add(this.pitch.root);
    this.applyShadows();
    this.buildCrowd();
    this.pipeline.setQuality(QUALITY[name]);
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

  show(a: Frame, b: Frame, k: number, recordedNet: Float32Array | null): void {
    if (!this.taker || !this.keeper) return;
    applyFrames(a, b, k, this.taker, this.keeper, this.ball);
    this.goal.update(recordedNet);
  }
  /** Used while a replay shows moments before the net first moved. */
  get restingNet(): Float32Array {
    return this.net.resting;
  }

  setMood(excitement: number): void {
    this.crowd.excitement = excitement;
  }

  resize(w: number, h: number): void {
    this.pipeline.resize(w, h);
    this.goal.setViewport(w, this.pipeline.pixelHeight);
  }

  render(dt: number, focusPoint: Vector3, focus: number, blur: number): void {
    this.time += dt;
    // Shadow frusta follow the action so their resolution is spent where it is seen.
    for (const l of [this.key, this.key2]) {
      const c = l.shadow.camera;
      const cx = Math.round(focusPoint.x * 0.5);
      const cz = Math.round(Math.min(12, Math.max(2, focusPoint.z * 0.8 + 1)));
      const off = l === this.key ? OFF1 : OFF2;
      l.target.position.set(cx, 0, cz);
      l.position.copy(off).add(l.target.position);
      if (c.right !== 9) {
        c.left = c.bottom = -9;
        c.right = c.top = 9;
        c.updateProjectionMatrix();
      }
    }
    this.pitch.update(this.time, focusPoint);
    this.stadium.update(this.time);
    this.crowd.update(this.time, dt);
    for (const [m, v] of [[this.taker, this.head.taker], [this.keeper, this.head.keeper]] as const) m?.bones[HEAD_CACHE(m)]?.getWorldPosition(v);
    this.pipeline.render(focus, blur);
  }

  dispose(): void {
    this.models.forEach((p) => void p.then((m) => m.dispose()));
    this.ring.dispose();
    this.pitch.dispose();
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
