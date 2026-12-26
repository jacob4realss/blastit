import { ACESFilmicToneMapping, AmbientLight, Color, DirectionalLight, Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CharacterModel } from '../characters/characterModel';
import { TEAMS } from '../gameplay/teams';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => Number(q.get(k) ?? d);
const renderer = new WebGLRenderer({ antialias: true });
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
cam.position.set(num('x', 0), num('y', 1.1), num('z', 6));
cam.lookAt(num('tx', num('x', 0)), num('ty', num('y', 1)), 0);
renderer.render(scene, cam);
renderer.render(scene, cam);
document.title = 'ready';
