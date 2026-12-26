import {
  AmbientLight,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  type SkinnedMesh,
  type Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { BodyPose, solveBody } from '../animation/bodyPose';
import { StepPlan } from '../animation/footsteps';
import type { CharacterModel } from '../characters/characterModel';
import { lat, SIDES, type Rig } from '../characters/rig';
import { Rng } from '../utils/rng';

const COLS = 8;
const ROWS = 2;
const CELL_W = 192;
const CELL_H = 320;

/** Photographs the real character models in crowd poses into an atlas, once, at start-up. */
export function bakeCrowdAtlas(renderer: WebGLRenderer, people: { model: CharacterModel; rig: Rig }[]) {
  const make = () => new WebGLRenderTarget(COLS * CELL_W, ROWS * CELL_H, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
  const colour = make();
  const mask = make();
  const scene = new Scene();
  scene.add(new AmbientLight(0xffffff, 1.1));
  const key = new DirectionalLight(0xffffff, 2.6);
  key.position.set(1, 3, 3);
  scene.add(key);
  const cam = new OrthographicCamera(-0.66, 0.66, 2.2, 0, 0.1, 10);
  cam.position.set(0, 0.35, 4);
  cam.lookAt(0, 0, 0);
  const old = renderer.getClearColor(new Color());
  const oldA = renderer.getClearAlpha();
  const prev = renderer.getRenderTarget();
  renderer.setClearColor(0x000000, 0);
  for (const t of [colour, mask]) {
    renderer.setRenderTarget(t);
    renderer.clear();
  }
  const white = new MeshBasicMaterial({ color: 0xffffff });
  const black = new MeshBasicMaterial({ color: 0x000000 });
  const skin = new MeshStandardMaterial({ color: 0x9a6448, roughness: 0.7 });
  const pose = new BodyPose();
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const { model, rig } = people[cell % people.length]!;
    const kind = Math.floor(cell / people.length) % 4;
    const stand = new StepPlan(SIDES.map((s) => ({ side: s, x: lat(s) * 0.11, z: 0.08, yaw: lat(s) * 0.15, down: -1, up: Infinity })), 0, 0.11);
    stand.evaluate(rig, 5, pose);
    pose.look.set(((cell * 7) % 5) - 2, 1.0, 8);
    pose.lookW = 0.8;
    for (const s of SIDES) {
      const a = pose.arm[s];
      if (kind === 1) a.pos.set(0.02, -0.22, 0.52); // applauding
      if (kind === 2) a.pos.set(0.3 + 0.1 * (s === 'L' ? 1 : 0), 0.86, 0.14); // arms up
      if (kind === 3) a.pos.set(-0.05, s === 'L' ? -0.42 : -0.5, 0.36); // arms folded
      if (kind) a.elbow.set(0.9, -0.5, kind === 2 ? 0.2 : -0.2);
    }
    solveBody(rig, pose);
    model.setPose(rig.root, rig.local);
    scene.add(model.root);
    const x = (cell % COLS) * CELL_W;
    const y = Math.floor(cell / COLS) * CELL_H;
    for (const t of [colour, mask]) {
      const keep = new Map<SkinnedMesh, SkinnedMesh['material']>();
      model.root.traverse((o) => {
        const m = o as SkinnedMesh;
        if (!m.isSkinnedMesh) return;
        keep.set(m, m.material);
        const name = (m.material as MeshBasicMaterial).name;
        // Spectators wear no goalkeeper gloves.
        if (name === 'gloves') m.material = skin;
        if (t === mask) m.material = name === 'jersey' || name === 'shorts' ? white : black;
      });
      t.viewport.copy(new Vector4(x, y, CELL_W, CELL_H));
      t.scissor.copy(t.viewport);
      t.scissorTest = true;
      renderer.setRenderTarget(t);
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(scene, cam);
      renderer.autoClear = auto;
      keep.forEach((mat, m) => (m.material = mat));
    }
    model.root.removeFromParent();
  }
  renderer.setRenderTarget(prev);
  renderer.setClearColor(old, oldA);
  white.dispose();
  black.dispose();
  skin.dispose();
  return { colour: colour.texture, mask: mask.texture };
}

/** Thousands of spectators as instanced, camera-facing photographs that sway, clap and leap. */
export class Crowd {
  readonly mesh: Mesh;
  private readonly mat: ShaderMaterial;
  excitement = 0;

  constructor(seats: { x: number; y: number; z: number; side: number }[], atlas: ReturnType<typeof bakeCrowdAtlas>, density: number, tints: [string[], string[]]) {
    const rng = new Rng(31);
    const taken = seats.filter(() => rng.next() < 0.93 * density);
    const n = taken.length;
    const at = new Float32Array(n * 4);
    const tint = new Float32Array(n * 3);
    const c = new Color();
    const plain = ['#30343b', '#5b6068', '#7c2f2a', '#23415e', '#8a8478', '#1b1d22', '#3f4d3a', '#a9a49a'];
    taken.forEach((s, i) => {
      at.set([s.x + (rng.next() - 0.5) * 0.12, s.y - 0.38 * rng.next() * 0.5, s.z, rng.next()], i * 4);
      c.set(rng.next() < 0.62 ? rng.pick(tints[s.side as 0 | 1]!) : rng.pick(plain));
      c.multiplyScalar(0.75 + rng.next() * 0.5);
      tint.set([c.r, c.g, c.b], i * 3);
    });
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    g.setAttribute('aAt', new InstancedBufferAttribute(at, 4));
    g.setAttribute('aTint', new InstancedBufferAttribute(tint, 3));
    g.instanceCount = n;
    this.mat = new ShaderMaterial({
      uniforms: { uCol: { value: atlas.colour }, uMask: { value: atlas.mask }, uTime: { value: 0 }, uHype: { value: 0 }, uLight: { value: 0.34 } },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec3 aTint; uniform float uTime; uniform float uHype;
        varying vec2 vUv; varying vec3 vTint; varying float vDim;
        void main(){
          float s=aAt.w; float s2=fract(s*57.31); float s3=fract(s*191.7);
          float up=step(s2,uHype);
          float kind=up>0.5?2.:(s3<0.45?0.:(s3<0.72?3.:1.));
          float cell=kind*4.+floor(fract(s*913.3)*4.);
          vec2 grid=vec2(mod(cell,8.),floor(cell/8.));
          vUv=(grid+vec2(position.x+0.5,position.y)*0.985+0.0075)/vec2(8.,2.);
          vTint=aTint;
          float jump=up*abs(sin(uTime*(5.+2.*s3)+s*40.))*0.28;
          float sway=sin(uTime*(0.6+s2)+s*30.)*0.03;
          vec3 to=normalize(vec3(cameraPosition.x-aAt.x,0.,cameraPosition.z-aAt.z));
          vec3 right=vec3(to.z,0.,-to.x);
          float size=0.93+0.12*s3;
          vec3 p=aAt.xyz+right*(position.x*1.32*size+sway*position.y)+vec3(0.,position.y*2.2*size+jump,0.);
          vDim=(0.62+0.5*s2)*mix(1.,0.5,smoothstep(2.,24.,aAt.y));
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uCol; uniform sampler2D uMask; uniform float uLight; varying vec2 vUv; varying vec3 vTint; varying float vDim;
        void main(){
          vec4 c=texture2D(uCol,vUv); if(c.a<0.42) discard;
          float m=texture2D(uMask,vUv).r/max(c.a,0.01);
          float lum=dot(c.rgb,vec3(0.3,0.6,0.1));
          vec3 cloth=vTint*(0.35+0.65*smoothstep(0.,0.6,lum+0.18));
          gl_FragColor=vec4(mix(c.rgb/max(c.a,0.01),cloth,clamp(m,0.,1.)*0.94)*uLight*vDim,1.);
        }`,
    });
    this.mesh = new Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
  }

  update(time: number, dt: number): void {
    const u = this.mat.uniforms;
    u.uTime!.value = time;
    const h = u.uHype!;
    h.value += (this.excitement - h.value) * (1 - Math.exp(-(this.excitement > h.value ? 7 : 1.2) * dt));
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
export type SeatList = ConstructorParameters<typeof Crowd>[0];
export type { Vector3 };
