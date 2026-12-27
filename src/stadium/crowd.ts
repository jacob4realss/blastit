import {
  AmbientLight,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  type SkinnedMesh,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { BodyPose, solveBody } from '../animation/bodyPose';
import { StepPlan } from '../animation/footsteps';
import type { CharacterModel } from '../characters/characterModel';
import { lat, SIDES, type Rig } from '../characters/rig';
import { environment } from '../rendering/environment';
import { Rng } from '../utils/rng';

const COLS = 8;
const ROWS = 4;
/** What a spectator can be photographed doing, four people each. */
enum Act {
  Wait,
  Nervous,
  ClapOpen,
  ClapShut,
  ArmsUp,
  Punch,
  Dejected,
  Scarf,
}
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
  const skinMask = new MeshBasicMaterial({ color: 0x00ff00 });
  const pose = new BodyPose();
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const { model, rig } = people[cell % people.length]!;
    const kind = Math.floor(cell / people.length) as Act;
    const who = cell % people.length;
    const stand = new StepPlan(SIDES.map((s) => ({ side: s, x: lat(s) * 0.11, z: 0.08, yaw: lat(s) * 0.15, down: -1, up: Infinity })), 0, 0.11);
    stand.evaluate(rig, 5, pose);
    pose.look.set(((cell * 7) % 5) - 2, 1.0, 8);
    pose.lookW = 0.8;
    if (kind === Act.Dejected) {
      pose.look.set(0, 0.2, 1.6);
      pose.spine.x += 0.22;
    }
    if (kind === Act.ArmsUp || kind === Act.Punch) pose.spine.x -= 0.1;
    for (const s of SIDES) {
      const a = pose.arm[s];
      const left = s === 'L';
      if (kind === Act.Wait && who % 2) a.pos.set(-0.05, left ? -0.42 : -0.5, 0.36); // arms folded
      if (kind === Act.Nervous) a.pos.set(who % 2 ? 0.02 : -0.08, who % 2 ? 0.12 : -0.05, who % 2 ? 0.3 : 0.4); // hands to the mouth, or clasped
      if (kind === Act.ClapOpen) a.pos.set(0.2, -0.18, 0.5);
      if (kind === Act.ClapShut) a.pos.set(-0.1, -0.16, 0.52);
      if (kind === Act.ArmsUp) a.pos.set(0.3 + 0.1 * (left ? 1 : 0), 0.86, 0.14);
      if (kind === Act.Punch) a.pos.set(left === who % 2 > 0 ? 0.12 : 0.15, left === who % 2 > 0 ? 0.9 : -0.25, left === who % 2 > 0 ? 0.2 : 0.35);
      if (kind === Act.Dejected) a.pos.set(-0.02, 0.36, 0.12); // hands on the head
      if (kind === Act.Scarf) a.pos.set(0.42, 0.62, 0.2);
      if (kind !== Act.Wait || who % 2) a.elbow.set(0.9, -0.5, kind === Act.ArmsUp || kind === Act.Dejected ? 0.2 : -0.2);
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
        if (t === mask) m.material = name === 'jersey' || name === 'shorts' ? white : name === 'skin' || name === 'gloves' ? skinMask : black;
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
  skinMask.dispose();
  return { colour: colour.texture, mask: mask.texture };
}

export type CrowdMood = 'celebrate' | 'despair' | 'applaud' | 'gasp';
const MOOD: Record<CrowdMood, [id: number, lasts: number]> = { celebrate: [1, 9], despair: [2, 6], applaud: [3, 4], gasp: [4, 1.6] };
interface Seat {
  x: number;
  y: number;
  z: number;
  side: number;
}

/** Shared by people and their flags: who has been reached by the last event, and how many still react. */
const REACT = /* glsl */ `
uniform float uTime; uniform vec4 uEvent[2]; uniform vec3 uFrom;
/** x: event id, y: 0..1 how much of it is left for this seat. News runs along the stands. */
vec2 reaction(vec3 at, float side, float s){
  vec4 e=side<0.5?uEvent[0]:uEvent[1];
  float t=uTime-e.y-distance(at,uFrom)/46.-s*0.55;
  if(t<0.) return vec2(0.);
  return vec2(e.x,exp(-t/e.z*1.4));
}`;

/** Thousands of spectators as instanced, camera-facing photographs, each with their own nerves and timing. */
export class Crowd {
  readonly root = new Group();
  /** Seats nobody took. */
  readonly empty: Seat[] = [];
  readonly count: number;
  private readonly mat: ShaderMaterial;
  private readonly flagMat: ShaderMaterial;
  private readonly events = [new Vector4(0, -99, 1, 0), new Vector4(0, -99, 1, 0)];
  /** 0..1 how tense and how loud the ground is. */
  tension = 0;
  excitement = 0;

  constructor(seats: Seat[], atlas: ReturnType<typeof bakeCrowdAtlas>, density: number, tints: [string[], string[]]) {
    const rng = new Rng(31);
    const taken: Seat[] = [];
    for (const s of seats) (rng.next() < 0.93 * density ? taken : this.empty).push(s);
    const n = (this.count = taken.length);
    const at = new Float32Array(n * 4);
    const tint = new Float32Array(n * 4);
    const c = new Color();
    const plain = ['#30343b', '#5b6068', '#7c2f2a', '#23415e', '#8a8478', '#1b1d22', '#3f4d3a', '#a9a49a'];
    taken.forEach((s, i) => {
      at.set([s.x + (rng.next() - 0.5) * 0.12, s.y - 0.38 * rng.next() * 0.5, s.z, rng.next()], i * 4);
      c.set(rng.next() < 0.62 ? rng.pick(tints[s.side as 0 | 1]!) : rng.pick(plain));
      c.multiplyScalar(0.75 + rng.next() * 0.5);
      tint.set([c.r, c.g, c.b, s.side], i * 4);
    });
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    g.setAttribute('aAt', new InstancedBufferAttribute(at, 4));
    g.setAttribute('aTint', new InstancedBufferAttribute(tint, 4));
    g.instanceCount = n;
    const shared = { uTime: { value: 0 }, uEvent: { value: this.events }, uFrom: { value: new Vector3(0, 1, 0) }, uHype: { value: 0 }, uTense: { value: 0 }, uFlash: environment.u.uFlash };
    this.mat = new ShaderMaterial({
      uniforms: { ...shared, uCol: { value: atlas.colour }, uMask: { value: atlas.mask }, uLight: { value: 0.34 } },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec4 aTint; uniform float uHype,uTense; ${REACT}
        varying vec2 vUv; varying vec3 vTint; varying float vDim; varying float vSkin;
        void main(){
          float s=aAt.w; float s2=fract(s*57.31); float s3=fract(s*191.7); float s4=fract(s*733.1);
          vec2 e=reaction(aAt.xyz,aTint.w,s); float beat=uTime*(2.3+1.4*s3)+s*9.; float act=0.; float jump=0.; float lean=0.;
          bool on=e.y>0.08+0.8*s2;
          if(e.x>0.5&&e.x<1.5&&on){ act=s3<0.62?4.:(s3<0.85?5.:7.); jump=abs(sin(uTime*(5.+2.*s3)+s*40.))*0.3*e.y; }
          else if(e.x>1.5&&e.x<2.5&&on&&s3<0.85) act=s3<0.45?6.:1.;
          else if(e.x>2.5&&e.x<3.5&&on) act=fract(beat*1.3)<0.5?2.:3.;
          else if(e.x>3.5&&on) act=s3<0.4?6.:4.;
          else if(s4<uTense*0.42) act=1.;
          else if(s4>1.-uHype*0.7) act=fract(beat)<0.5?2.:3.;
          else if(s4>0.985) act=7.;
          float cell=act*4.+floor(fract(s*913.3)*4.);
          vec2 grid=vec2(mod(cell,8.),floor(cell/8.));
          vUv=(grid+vec2(position.x+0.5,position.y)*0.985+0.0075)/vec2(8.,4.);
          vTint=aTint.rgb; vSkin=s2;
          float sway=sin(uTime*(0.6+s2)+s*30.)*0.03*(1.-0.7*uTense);
          vec3 to=normalize(vec3(cameraPosition.x-aAt.x,0.,cameraPosition.z-aAt.z));
          vec3 right=vec3(to.z,0.,-to.x);
          float size=0.93+0.12*s3; float wide=0.92+0.2*s4;
          // Tense people sit forward; elated ones are on their feet.
          float tall=act>3.5&&act<5.5?1.06:1.-0.05*uTense*s2;
          vec3 p=aAt.xyz+right*(position.x*1.32*size*wide+sway*position.y)+vec3(0.,position.y*2.2*size*tall+jump,0.);
          vDim=(0.62+0.5*s2)*mix(1.,0.5,smoothstep(2.,24.,aAt.y));
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uCol; uniform sampler2D uMask; uniform float uLight,uFlash; varying vec2 vUv; varying vec3 vTint; varying float vDim; varying float vSkin;
        void main(){
          vec4 c=texture2D(uCol,vUv); if(c.a<0.42) discard;
          vec2 m=texture2D(uMask,vUv).rg/max(c.a,0.01); vec3 col=c.rgb/max(c.a,0.01);
          float lum=dot(c.rgb,vec3(0.3,0.6,0.1));
          vec3 cloth=vTint*(0.35+0.65*smoothstep(0.,0.6,lum+0.18));
          col=mix(col,col*mix(vec3(1.05,1.,0.97),vec3(0.36,0.26,0.21),smoothstep(0.45,1.,vSkin)),clamp(m.y,0.,1.));
          gl_FragColor=vec4(mix(col,cloth,clamp(m.x,0.,1.)*0.94)*(uLight*vDim+uFlash*0.05),1.);
        }`,
    });
    const mesh = new Mesh(g, this.mat);
    mesh.frustumCulled = false;

    // One in a couple of hundred has brought a flag.
    const bearers = taken.map((s, i) => [s, i] as const).filter(([, i]) => at[i * 4 + 3]! * 230 < 1);
    const fg = new InstancedBufferGeometry();
    const plane = new PlaneGeometry(1, 1, 8, 4);
    fg.setIndex(plane.index);
    fg.setAttribute('position', plane.attributes.position!);
    fg.setAttribute('aAt', new InstancedBufferAttribute(new Float32Array(bearers.flatMap(([, i]) => [...at.slice(i * 4, i * 4 + 3), rng.next()])), 4));
    const col = (side: number, k: number) => c.set(tints[side as 0 | 1]![k]!).toArray();
    fg.setAttribute('aA', new InstancedBufferAttribute(new Float32Array(bearers.flatMap(([s]) => [...col(s.side, 1), s.side])), 4));
    fg.setAttribute('aB', new InstancedBufferAttribute(new Float32Array(bearers.flatMap(([s]) => col(s.side, 2))), 3));
    fg.instanceCount = bearers.length;
    this.flagMat = new ShaderMaterial({
      uniforms: { ...shared, uWind: environment.u.uWind },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec4 aA; attribute vec3 aB; uniform vec2 uWind; ${REACT}
        varying vec2 vP; varying vec3 vA; varying vec3 vB; varying float vS;
        void main(){
          vec2 e=reaction(aAt.xyz,aA.w,aAt.w); float up=e.x>0.5&&e.x<1.5?e.y:0.; float w=length(uWind);
          vec3 to=normalize(vec3(cameraPosition.x-aAt.x,0.,cameraPosition.z-aAt.z)); vec3 right=vec3(to.z,0.,-to.x);
          float u=position.x+0.5; float swing=sin(uTime*(1.1+2.6*up+0.4*aAt.w)+aAt.w*20.)*(0.16+0.5*up);
          float ripple=sin(u*7.-uTime*(4.+w*1.2+4.*up)+aAt.w*30.+position.y*1.5)*u*(0.07+0.03*w);
          vec2 q=vec2(u*1.25,position.y*0.8+0.4-u*u*0.12/(0.6+0.3*w+up)); float c=cos(swing), s=sin(swing); q=mat2(c,-s,s,c)*(q+vec2(0.,1.1));
          vS=ripple/(u+0.05)*4.; vP=vec2(u,position.y); vA=aA.rgb; vB=aB;
          gl_Position=projectionMatrix*viewMatrix*vec4(aAt.xyz+right*q.x+to*(ripple+0.35)+vec3(0.,1.25+q.y+up*0.35,0.),1.);
        }`,
      fragmentShader: 'varying vec2 vP; varying vec3 vA; varying vec3 vB; varying float vS; void main(){ vec3 c=abs(vP.y)<0.17||abs(vP.x-0.33)<0.09?vB:vA; gl_FragColor=vec4(c*(0.24+0.12*clamp(vS,-1.,1.)),1.); }',
      side: DoubleSide,
    });
    const flags = new Mesh(fg, this.flagMat);
    flags.frustumCulled = false;
    this.root.add(mesh, flags);
  }

  /** Something happened at `from`; one side of the ground takes it this way. */
  react(side: 0 | 1, mood: CrowdMood, from: Vector3): void {
    const [id, lasts] = MOOD[mood];
    this.events[side]!.set(id, this.mat.uniforms.uTime!.value, lasts, 0);
    (this.mat.uniforms.uFrom!.value as Vector3).copy(from);
  }

  update(dt: number): void {
    const u = this.mat.uniforms;
    u.uTime!.value += dt;
    const ease = (v: { value: number }, to: number, rise: number, fall: number) => (v.value += (to - v.value) * (1 - Math.exp(-(to > v.value ? rise : fall) * dt)));
    ease(u.uHype as { value: number }, Math.min(0.5, this.excitement), 3, 1.2);
    ease(u.uTense as { value: number }, this.tension, 1.4, 2.5);
  }
  dispose(): void {
    for (const m of this.root.children as Mesh[]) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
    this.root.removeFromParent();
  }
}
export type SeatList = Seat[];
