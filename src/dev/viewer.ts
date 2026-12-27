import { ACESFilmicToneMapping, AmbientLight, BoxGeometry, BoxHelper, Color, DirectionalLight, Matrix4, Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, SphereGeometry, Vector3, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CharacterModel } from '../characters/characterModel';
import { Rig, type RigData } from '../characters/rig';
import { ShooterMotion, type Reaction, type ShooterControl } from '../animation/shooterMotion';
import { KeeperMotion, type KeeperGesture, type KeeperReaction } from '../animation/keeperMotion';
import { BALL, GOAL, KEEPER, PHYSICS } from '../core/config';
import { TEAMS, type RunUpStyleId } from '../gameplay/teams';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.append(renderer.domElement);
const scene = new Scene();
scene.background = new Color(0x59636b);
scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;
scene.add(new AmbientLight(0xffffff, 0.2));
const key = new DirectionalLight(0xffffff, 2.4);
key.position.set(2.5, 5, 4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -3;
key.shadow.camera.right = key.shadow.camera.top = 3;
key.shadow.bias = -0.0004;
scene.add(key);
const floor = new Mesh(new PlaneGeometry(20, 20), new MeshStandardMaterial({ color: 0x4a6b3a, roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const cast = [
  [TEAMS[0], TEAMS[0].takers[0]!],
  [TEAMS[1], TEAMS[1].takers[0]!],
  [TEAMS[0], TEAMS[0].keeper],
  [TEAMS[1], TEAMS[1].keeper],
] as const;
const pick = q.get('who')?.split(',').map(Number) ?? [0, 1, 2, 3];
const models = await Promise.all(pick.map((i) => CharacterModel.create(cast[i]![0], cast[i]![1])));
models.forEach((m, i) => {
  m.root.position.x = (i - (models.length - 1) / 2) * 1.15;
  m.root.rotation.y = num('yaw', 0);
  scene.add(m.root);
});
const cam = new PerspectiveCamera(num('fov', 30), innerWidth / innerHeight, 0.05, 50);
const strip = q.get('strip');
if (strip) await renderStrip(strip);
else {
  models.forEach((m) => { for (let i = 0; i < 30; i++) m.updateCloth(PHYSICS.dt); });
  cam.position.set(num('x', 0), num('y', 1.1), num('z', 6));
  cam.lookAt(num('tx', num('x', 0)), num('ty', num('y', 1)), 0);
  renderer.render(scene, cam);
  renderer.render(scene, cam);
}
document.title = 'ready';

/** strip=dive&tx=3&ty=1 | strip=gesture&g=raise : the goalkeeper in front of a goal frame outline. */
function keeperStrip(kind: string, rig: Rig, model: CharacterModel, times: number[], cols: number) {
  const m = new KeeperMotion(rig);
  const box = new BoxHelper(new Mesh(new BoxGeometry(GOAL.width, GOAL.height, 0.12)), 0xffffff);
  box.position.set(0, 0, 0);
  box.applyMatrix4(new Matrix4().makeTranslation(0, GOAL.height / 2, 0));
  scene.add(box);
  key.position.set(3, 7, 5);
  key.target.position.set(0, 0, 0);
  floor.position.z = 0;
  const target = new Mesh(new SphereGeometry(BALL.radius, 24, 12), new MeshStandardMaterial({ color: 0xffffff }));
  target.position.set(num('tx', 2.8), num('ty', 1), KEEPER.z + 0.42);
  target.visible = kind === 'dive';
  scene.add(target);
  const rows = Math.ceil(times.length / cols);
  const w = innerWidth / cols;
  const h = innerHeight / rows;
  m.focus = kind === 'dive' ? 1 : num('focus', 0);
  m.move = num('move', 0);
  if (kind === 'gesture') m.gesture = q.get('g') as KeeperGesture;
  if (q.has('hold')) m.holding = false;
  let time = -0.6;
  renderer.setScissorTest(true);
  renderer.autoClear = false;
  times.forEach((t, i) => {
    while (time < t - 1e-6) {
      time += PHYSICS.dt;
      if (kind === 'dive' && time >= 0 && !m.dive) m.startDive(target.position.x, target.position.y, num('speed', 4.4));
      if (q.has('hold') && m.dive && m.diveTime > m.dive.reach) m.holding = true;
      if (q.has('r') && m.dive && m.diveTime > m.dive.reach) m.react(q.get('r') as KeeperReaction);
      m.update(PHYSICS.dt);
      if (m.holding) m.ballInHands(target.position);
      model.setPose(rig.root, rig.local);
      model.updateCloth(PHYSICS.dt);
    }
    model.setPose(rig.root, rig.local);
    const d = num('d', 6);
    const cx = q.has('cx') ? num('cx', 0) : rig.root.x;
    cam.position.set(cx + num('ox', 0), num('y', 1.2), d);
    cam.lookAt(cx, num('ty0', 1), 0);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    tile(i, cols, w, h, t);
  });
}

function tile(i: number, cols: number, w: number, h: number, t: number) {
  const x = (i % cols) * w;
  const row = Math.floor(i / cols);
  const y = innerHeight - (row + 1) * h;
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.clear();
  renderer.render(scene, cam);
  if (i === 0) renderer.render(scene, cam);
  const tag = document.createElement('div');
  tag.textContent = t.toFixed(2);
  tag.style.cssText = `position:fixed;left:${x + 4}px;top:${row * h + 2}px;color:#fff;font:12px monospace`;
  document.body.append(tag);
}

/** Tiles of one motion at successive times. strip=kick|place|react; t=a:b:n, view=side|front|back|follow */
async function renderStrip(kind: string) {
  const profile = { ...cast[pick[0]!]![1] };
  const rig = new Rig((await (await fetch(`/assets/characters/${profile.body}.rig.json`)).json()) as RigData);
  const model = models[0]!;
  model.root.position.set(0, 0, 0);
  model.root.rotation.set(0, 0, 0);
  const ball = new Mesh(new SphereGeometry(BALL.radius, 32, 16), new MeshStandardMaterial({ color: 0xffffff }));
  ball.castShadow = true;
  scene.add(ball);
  const spot = new Vector3(0, BALL.radius, 11);
  floor.position.z = 11;
  key.position.set(2.5, 6, 15);
  key.target.position.copy(spot);
  scene.add(key.target);
  key.shadow.camera.left = key.shadow.camera.bottom = -5;
  key.shadow.camera.right = key.shadow.camera.top = 5;
  key.shadow.camera.updateProjectionMatrix();
  const [a, b, n] = q.get('t')!.split(':').map(Number) as [number, number, number];
  const times = Array.from({ length: n }, (_, i) => a + ((b - a) * i) / Math.max(1, n - 1));
  const cols = num('cols', n);
  const rows = Math.ceil(n / cols);
  const w = innerWidth / cols;
  const h = innerHeight / rows;
  if (kind === 'dive' || kind === 'gesture') return keeperStrip(kind, rig, model, times, cols);
  const m = new ShooterMotion(rig, (q.get('foot') ?? profile.foot) as 'L' | 'R', (q.get('style') ?? profile.style) as RunUpStyleId, spot);
  const ctl: ShooterControl = { slow: num('slow', 0), fast: 0, azimuth: num('az', 0.15), power: num('power', 0.6), strike: (q.get('strike') ?? 'laces') as ShooterControl['strike'], tell: 0.8 };
  if (kind === 'place') m.startPlacement();
  else m.startAtMark();
  if (kind !== 'place') m.startRunUp(ctl.power, ctl.strike, ctl.azimuth);
  let time = 0;
  const now = () => (kind === 'kick' ? m.tau : time);
  if (kind === 'react') while (m.tau < 1.4) m.update(PHYSICS.dt, ctl);
  if (kind === 'react') m.react(q.get('r') as Reaction);
  renderer.setScissorTest(true);
  renderer.autoClear = false;
  times.forEach((t, i) => {
    while (now() < t) {
      m.update(PHYSICS.dt, ctl);
      time += PHYSICS.dt;
      model.setPose(rig.root, rig.local);
      model.updateCloth(PHYSICS.dt);
    }
    model.setPose(rig.root, rig.local);
    if (m.ballHeld.active) ball.position.copy(m.ballHeld.pos);
    else ball.position.copy(spot);
    if (kind !== 'place' && m.tau > 0) ball.position.z = spot.z - m.tau * 25;
    const c = q.has('fix') ? spot : rig.root;
    const v = q.get('view') ?? 'side';
    const d = num('d', 4);
    const ty = num('ty', 0.95);
    cam.position.set(c.x + (v === 'side' ? d : v === 'left' ? -d : 0), num('y', 1.1), c.z + (v === 'front' ? -d : v === 'back' ? d : 0));
    cam.lookAt(c.x, ty, c.z);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    tile(i, cols, w, h, t);
  });
}
