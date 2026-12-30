import {
  CanvasTexture,
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RedFormat,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  type PerspectiveCamera,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  PlaneGeometry,
  RepeatWrapping,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import { canvas, fbm, grayTexture, normalTexture } from '../rendering/textures';
import type { Quality } from '../rendering/quality';
import { environment } from '../rendering/environment';
import type { PlanarReflection } from '../rendering/planarReflection';
import { groundHeight } from '../physics/ground';
import { Rng } from '../utils/rng';
import { REGION, ringSlots, TURF_MAP_GLSL, type TurfMap } from './turfMap';

/** Markings and turf colour as a function of world position, shared by the ground and the grass blades. */
const PITCH_GLSL = /* glsl */ `
uniform sampler2D uNoise; uniform float uWet;
${TURF_MAP_GLSL}
float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 q=abs(p-(a+b)*0.5)-abs(b-a)*0.5; return max(q.x,q.y); }
float pitchLines(vec2 w){
  // Both halves are marked alike.
  vec2 p=vec2(w.x,52.5-abs(w.y-52.5));
  float x=abs(p.x);
  const float h=0.06;
  float d=sdSeg(vec2(x,p.y),vec2(0.,h),vec2(34.,h))-h;
  d=min(d,sdSeg(vec2(x,p.y),vec2(20.1,h),vec2(20.1,16.44))-h);
  d=min(d,sdSeg(vec2(x,p.y),vec2(0.,16.44),vec2(20.1,16.44))-h);
  d=min(d,sdSeg(vec2(x,p.y),vec2(9.1,h),vec2(9.1,5.44))-h);
  d=min(d,sdSeg(vec2(x,p.y),vec2(0.,5.44),vec2(9.1,5.44))-h);
  d=min(d,sdSeg(vec2(x,p.y),vec2(34.,h),vec2(34.,105.))-h);
  d=min(d,sdSeg(vec2(x,p.y),vec2(0.,52.5),vec2(34.,52.5))-h);
  d=min(d,length(p-vec2(0.,11.))-0.115);
  float arc=abs(length(p-vec2(0.,11.))-9.09)-h;
  d=min(d,max(arc,16.5-p.y));
  d=min(d,abs(length(p-vec2(0.,52.5))-9.09)-h);
  d=min(d,length(p-vec2(0.,52.5))-0.115);
  d=min(d,max(abs(length(vec2(x-34.,p.y))-0.94)-h,max(x-34.,-p.y)));
  d=min(d,sdSeg(vec2(x,p.y),vec2(24.85,-0.75),vec2(24.85,-0.35))-h);
  // Technical areas in front of the dugouts, dashed.
  if(w.x<-34.5&&w.x>-38.){ vec2 q=vec2(w.x,abs(w.y-52.5)-12.); float e=max(max(abs(q.y)-5.5,-35.2-q.x),-1.); float box=min(abs(q.x+35.2),max(abs(abs(q.y)-5.5),q.x+35.2)); box=max(box,abs(q.y)-5.56); d=min(d,max(box-0.04,0.3-abs(fract((w.x+w.y)*0.7)-0.5)*1.4)+e*0.); }
  return d;
}
float pitchPaint(vec2 p){
  float d=pitchLines(p);
  float w=max(fwidthSafe(p),0.006);
  float ragged=(texture2D(uNoise,p*1.7).r-0.5)*0.018;
  return smoothstep(w,-w,d+ragged)*(0.86+0.14*texture2D(uNoise,p*2.3).r);
}
/** "to" points from the turf to the eye, on the ground plane: mown grass is pale leaning away, dark leaning toward. */
vec3 turf(vec2 p, vec2 to){
  float band=sin(p.y*3.14159265/5.5);
  float soft=0.02+fwidthSafe(p)*0.6;
  float lean=smoothstep(-soft,soft,band+(texture2D(uNoise,p*0.9).r-0.5)*0.05)*2.-1.;
  float big=texture2D(uNoise,p*0.021).r;
  float mid=texture2D(uNoise,p*0.13+0.37).r;
  // The stripes are the same grass lying two ways: they show from every side and most along the mower's path.
  float sheen=lean*(0.30-to.y*0.34);
  vec3 press=turfPress(p);
  sheen=mix(sheen,-dot(press.xy,to)*0.75-0.12,clamp(press.z,0.,1.)*0.85);
  vec3 c=mix(vec3(0.040,0.098,0.018),vec3(0.072,0.156,0.029),clamp(0.45+sheen,0.,1.3));
  // Slightly uneven growth, never blotches.
  c*=0.86+0.16*big+0.12*mid;
  // Tufts, seen from the stands as a fine grain running with the mower.
  c*=0.80+0.40*texture2D(uNoise,p*vec2(0.62,0.34)).r;
  c=mix(c,c*vec3(1.22,1.06,0.80),smoothstep(0.54,0.80,texture2D(uNoise,p*0.047+0.71).r)*0.4);
  c=mix(c,c*vec3(0.84,0.94,0.92),smoothstep(0.55,0.78,texture2D(uNoise,p*0.083+0.11).r)*0.35);
  // Straw showing where boots go most: goalmouth, spot, the way between.
  vec2 e2=vec2(p.x,52.5-abs(p.y-52.5));
  float fine=texture2D(uNoise,p*1.9).r;
  float traffic=exp(-dot(e2*vec2(0.34,1.1)-vec2(0.,0.7),e2*vec2(0.34,1.1)-vec2(0.,0.7)))*0.6+exp(-dot(e2-vec2(0.,11.6),e2-vec2(0.,11.6))*0.35)*0.42;
  c=mix(c,vec3(0.138,0.136,0.056)*(0.6+0.7*fine),clamp(traffic*smoothstep(0.4,0.68,mid*0.5+fine*0.55),0.,0.6));
  return c;
}
vec3 soil(vec2 p){ float f=texture2D(uNoise,p*3.1).r, g=texture2D(uNoise,p*11.).r; return vec3(0.088,0.058,0.032)*(0.5+0.7*f+0.45*g); }
vec3 surface(vec2 p, vec2 to, out float bare, out float paint){
  vec3 wear=turfWear(p); float grit=texture2D(uNoise,p*8.7).r;
  bare=clamp(smoothstep(0.18+0.5*grit,0.5+0.55*grit,wear.r)+wear.g*0.9,0.,1.);
  vec3 c=turf(p,to); c=mix(c,c*vec3(1.35,1.12,0.72),clamp(wear.b*0.5,0.,0.6));
  paint=pitchPaint(p)*(1.-clamp(bare*0.95+wear.b*0.25,0.,1.));
  c=mix(c,soil(p),bare);
  c=mix(c,vec3(0.70,0.73,0.68),paint);
  return c*(1.-uWet*mix(0.34,0.5,bare));
}
`;

/** Standing water, and the rings that rain, boots and the ball send across it. */
const WATER_GLSL = /* glsl */ `
uniform sampler2D uMirror; uniform mat4 uMirrorM; uniform float uMirrorOn,uTime,uRain; uniform vec4 uRings[8];
float puddle(vec2 p){ float n=texture2D(uNoise,p*0.045+0.2).r*0.62+texture2D(uNoise,p*0.16).r*0.38; float w=turfWear(p).r; return smoothstep(0.31,0.15,n-w*0.14)*smoothstep(0.55,1.,uWet); }
vec2 h2(vec2 p){ return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453); }
vec2 ripples(vec2 p){
  vec2 g=vec2(0.);
  for(int k=0;k<2;k++){ vec2 q=p*(5.+float(k)*2.3)+float(k)*7.7; vec2 i=floor(q); vec2 r=h2(i); float t=fract(uTime*0.9+r.x*7.+r.y*3.); vec2 d=fract(q)-0.3-0.4*r; float l=length(d); float w=sin((l-t*0.45)*48.)*smoothstep(0.09,0.,abs(l-t*0.45))*(1.-t); g+=d/(l+1e-3)*w*uRain; }
  for(int k=0;k<8;k++){ vec4 r=uRings[k]; float t=uTime-r.z; if(t<0.||t>1.6) continue; vec2 d=p-r.xy; float l=length(d); float f=t*1.5; g+=d/(l+1e-3)*sin((l-f)*40.)*smoothstep(0.16,0.,abs(l-f))*exp(-t*2.6)*r.w*2.2; }
  return g;
}`;

export interface TurfActors {
  /** World xyz of ball and four boots, w = radius of influence. */
  push: { value: Vector4[] };
}

/** Lawn: a gently uneven mesh, blades of grass, the marks of play and, when it rains, water. */
export class Pitch {
  readonly root = new Group();
  /** Hidden while the reflection is drawn. */
  readonly ground: Mesh;
  readonly push = { value: Array.from({ length: 5 }, () => new Vector4(0, -9, 0, 0)) };
  private readonly rings = { value: ringSlots() };
  private ring = 0;
  private readonly noise: Texture;
  private readonly height: DataTexture;
  private readonly blades: { map: Texture; normal: Texture };
  private readonly focus = { value: new Vector2(0, 11) };
  private readonly near = { value: new Vector2(0, 11) };
  private readonly grass: Mesh[] = [];
  private readonly mirrorOn = { value: 0 };

  constructor(
    quality: Quality,
    readonly map: TurfMap,
    private readonly mirror: PlanarReflection | null,
  ) {
    const n = fbm(512, 8, 6, 77);
    this.noise = grayTexture(512, n.map((v) => (v - 0.5) * 1.9 + 0.5));
    this.noise.anisotropy = 8;
    this.height = bakeHeight();
    this.blades = bladeTile(quality.turfMap >= 1024 ? 1024 : 512);
    const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0, normalMap: this.blades.normal, normalScale: new Vector2(0.55, 0.55), envMapIntensity: 0.35 });
    material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.shared(), { uBlades: { value: this.blades.map }, uMirror: { value: mirror?.target.texture ?? null }, uMirrorM: mirror?.matrix ?? { value: new Matrix4() }, uMirrorOn: this.mirrorOn, uRings: this.rings, uRain: environment.u.uRain });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround=(modelMatrix*vec4(position,1.)).xz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vGround;\n#define GRAIN ${GRAIN.toFixed(3)}\nuniform sampler2D uBlades;\nfloat fwidthSafe(vec2 p){ return length(fwidth(p))*0.7; }\n${PITCH_GLSL}\n${WATER_GLSL}`)
        .replace('#include <map_fragment>', `float bare,paint; vec2 toEye=normalize(cameraPosition.xz-vGround+1e-4);
diffuseColor.rgb=surface(vGround,toEye,bare,paint);
          { // The blades themselves: how light, how yellow, how deep down.
            vec3 g1=texture2D(uBlades,vGround*GRAIN).rgb, g2=texture2D(uBlades,mat2(0.31,0.95,-0.95,0.31)*vGround*GRAIN*0.43+0.37).rgb;
            float light=g1.r*0.62+g2.r*0.38; vec3 tint=mix(vec3(0.90,0.98,0.80),vec3(1.16,1.03,1.10),g1.g);
            vec3 blades=tint*(0.36+1.28*light);
            diffuseColor.rgb*=mix(blades,vec3(0.86+0.28*light),max(bare,paint));
          }
          float pool=puddle(vGround); diffuseColor.rgb*=1.-0.45*pool;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness-0.1*texture2D(uNoise,vGround*0.05).r,0.75,paint); roughnessFactor=mix(roughnessFactor,0.55,uWet*0.7); roughnessFactor=mix(roughnessFactor,0.06,pool);')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          normal=normalize(mix(normal,normalize(vNormal),smoothstep(6.,26.,length(vViewPosition))));
          { // Holes and scrapes: slope of the recorded damage.
            float e=${(REGION.size / quality.turfMap).toFixed(4)}; vec3 w0=turfWear(vGround), wx=turfWear(vGround+vec2(e,0.)), wz=turfWear(vGround+vec2(0.,e));
            vec2 slope=vec2(wx.g-w0.g,wz.g-w0.g)*1.6+vec2(wx.r-w0.r,wz.r-w0.r)*0.5;
            float grain=bare*0.5; slope+=(vec2(texture2D(uNoise,vGround*7.+0.013).r,texture2D(uNoise,vGround*7.+0.5).r)-0.5)*grain;
            normal=normalize(normal+(viewMatrix*vec4(slope.x,0.,slope.y,0.)).xyz);
            vec2 rip=pool>0.01?ripples(vGround):vec2(0.);
            normal=normalize(mix(normal,normalize((viewMatrix*vec4(rip.x*0.10,1.,rip.y*0.10,0.)).xyz),pool));
          }`,
        )
        .replace(
          '#include <opaque_fragment>',
          `if(uMirrorOn>0.5&&uWet>0.01){
            vec2 rip=pool>0.01?ripples(vGround):vec2(0.);
            vec4 q=uMirrorM*vec4(vGround.x,0.,vGround.y,1.); vec2 uv=q.xy/q.w;
            vec3 v=normalize(cameraPosition-vec3(vGround.x,0.,vGround.y));
            float fres=0.02+0.98*pow(1.-clamp(v.y,0.,1.),5.);
            float blur=mix(4.6,0.6,pool);
            vec2 rough=(vec2(texture2D(uNoise,vGround*5.).r,texture2D(uNoise,vGround*5.+0.4).r)-0.5)*mix(0.05,0.0,pool)+rip*0.02;
            vec3 m=textureLod(uMirror,clamp(uv+rough,0.001,0.999),blur).rgb;
            outgoingLight+=min(m,vec3(3.))*fres*mix(0.10*uWet*(1.-0.6*paint),0.85,pool);
          }
          #include <opaque_fragment>`,
        );
    };
    this.ground = new Mesh(turfGeometry(quality.turfMesh), material);
    this.ground.receiveShadow = true;
    this.root.add(this.ground);
    if (quality.grassBlades > 0) this.grass.push(this.makeBlades(quality.grassBlades, quality.grassRadius * 2, this.focus, 5));
    if (quality.grassNear > 0) this.grass.push(this.makeBlades(quality.grassNear, 4.4, this.near, 6));
    for (const b of this.grass) this.root.add(b);
  }

  private shared() {
    return { uNoise: { value: this.noise }, uWear: { value: this.map.wear.texture }, uPress: { value: this.map.press.texture }, uTime: environment.u.uTime, uWet: environment.u.uWet };
  }

  /** Curved, tapering blades in a square that travels with the point of interest, no two quite alike. */
  private makeBlades(count: number, size: number, focus: { value: Vector2 }, seed: number): Mesh {
    const g = new InstancedBufferGeometry();
    const pos: number[] = [];
    const idx: number[] = [];
    for (const [y, w] of [[0, 1], [0.4, 0.85], [0.75, 0.55]] as const) pos.push(-w, y, 0, w, y, 0);
    pos.push(0, 1, 0);
    idx.push(0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6);
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(idx);
    const rng = new Rng(seed);
    const data = new Float32Array(count * 4);
    // Blades grow in tufts: each picks a spot near one of many roots.
    const tufts = Math.ceil(count / 7);
    const roots = Float32Array.from({ length: tufts * 2 }, () => rng.next() * size);
    for (let i = 0; i < count; i++) {
      const t = Math.floor(rng.next() * tufts) * 2;
      const r = 0.05 * rng.next();
      const a = rng.next() * Math.PI * 2;
      data.set([roots[t]! + Math.cos(a) * r, roots[t + 1]! + Math.sin(a) * r, a + (rng.next() - 0.5) * 1.2, rng.next()], i * 4);
    }
    g.setAttribute('aBlade', new InstancedBufferAttribute(data, 4));
    g.instanceCount = count;
    const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, side: DoubleSide, envMapIntensity: 0.6 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.shared(), { uFocus: focus, uSize: { value: size }, uPush: this.push, uWind: environment.u.uWind, uHeight: { value: this.height } });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\nattribute vec4 aBlade;\nuniform vec2 uFocus,uWind;\nuniform float uTime,uSize;\nuniform vec4 uPush[5];\nuniform sampler2D uHeight,uNoise;\nvarying vec2 vGround;\nvarying vec2 vBlade;\n${TURF_MAP_GLSL}`)
        .replace(
          '#include <begin_vertex>',
          `vec2 cell=mod(aBlade.xy-uFocus,uSize)-uSize*0.5;
           vec2 at=uFocus+cell;
           float edge=(1.-smoothstep(uSize*0.34,uSize*0.5,max(abs(cell.x),abs(cell.y))))*(1.-smoothstep(9.,17.,distance(cameraPosition.xz,at)+cameraPosition.y*0.6));
           vec3 wear=turfWear(at); vec3 press=turfPress(at);
           float dense=texture2D(uNoise,at*0.13+0.37).r;
           float s1=aBlade.w, s2=fract(s1*57.3), s3=fract(s1*191.7);
           float alive=edge*step(clamp(wear.r*1.15+wear.g*1.6,0.,1.),0.25+0.75*s2)*step(0.42-dense*1.0,s3);
           float tall=mix(0.013,0.031,s1*s1*0.6+0.4*s2)*(0.8+0.4*dense)*alive;
           float t=position.y;
           // Own curl, the mower's lean, wind in gusts that cross the pitch, then whatever is treading on it.
           float a=aBlade.z; vec2 face=vec2(cos(a),sin(a));
           float mow=sign(sin(at.y*3.14159265/5.5));
           float gust=texture2D(uNoise,at*0.03-uWind*uTime*0.03).r;
           vec2 bend=face*(0.25+0.55*s3)+vec2(0.,mow*0.35)+uWind*(0.03+0.10*gust)*(1.+0.6*sin(uTime*(5.+4.*s2)+s1*40.));
           float flat_=clamp(press.z,0.,1.)*(0.75+0.25*s2)+wear.b*0.25;
           bend+=press.xy*2.2*press.z;
           for(int i=0;i<5;i++){ vec4 q=uPush[i]; vec2 d=at-q.xz; float r=q.w; float k=smoothstep(r,r*0.35,length(d))*smoothstep(0.05,0.0,q.y); bend+=normalize(d+1e-5)*k*1.8; flat_=max(flat_,k*0.85); }
           float up=1.-0.86*clamp(flat_,0.,1.);
           vec2 side=vec2(-face.y,face.x)*position.x*mix(0.0014,0.0026,s2);
           vec3 transformed=vec3(at.x+side.x+bend.x*tall*t*t,0.,at.y+side.y+bend.y*tall*t*t);
           transformed.y=texture2D(uHeight,turfUv(at)).r*inRegion(turfUv(at))+tall*t*up/(1.+0.35*dot(bend,bend)*t);
           vGround=at; vBlade=vec2(t,s1);`,
        );
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vGround;\nvarying vec2 vBlade;\nfloat fwidthSafe(vec2 p){ return 0.004; }\n${PITCH_GLSL}`)
        .replace('#include <map_fragment>', `float bare,paint; vec2 toEye=normalize(cameraPosition.xz-vGround+1e-4); vec3 base=surface(vGround,toEye,bare,paint);
          float hue=fract(vBlade.y*7.31); vec3 own=mix(vec3(0.86,0.95,0.7),vec3(1.22,1.08,0.8),hue); own=mix(own,vec3(1.9,1.35,0.7),step(0.94,hue)*0.7);
          diffuseColor.rgb=base*mix(own*mix(0.72,1.75,vBlade.x),vec3(1.),paint);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,0.28,uWet*0.8);')
        // Blades are shaded as part of the lawn, not as tiny cards.
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz+normal*0.25);');
    };
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.userData.reach = size;
    mesh.receiveShadow = true;
    return mesh;
  }

  /** A ring spreading across standing water. */
  ripple(x: number, z: number, strength: number): void {
    this.rings.value[this.ring++ % 8]!.set(x, z, environment.u.uTime.value, strength);
  }

  update(focus: Vector3, ball: Vector3, camera: PerspectiveCamera): void {
    this.focus.value.set(focus.x, focus.z);
    // From the stands single blades are smaller than a pixel: the drawn turf takes over and nothing is wasted on them.
    const far = Math.hypot(camera.position.x - focus.x, camera.position.z - focus.z) + camera.position.y * 0.6;
    for (const b of this.grass) b.visible = far < 17 + b.userData.reach;
    // The densest grass goes where a low camera is looking, and otherwise round the ball.
    const at = camera.position;
    camera.getWorldDirection(_d);
    if (at.y < 1.6 && _d.y < 0.05) {
      const t = Math.min(2.6, _d.y < -0.02 ? -at.y / _d.y : 2.6) / Math.hypot(_d.x, _d.z);
      this.near.value.set(at.x + _d.x * t, at.z + _d.z * t);
    } else this.near.value.set(ball.x, Math.max(-0.5, Math.min(20, ball.z)));
    this.mirrorOn.value = this.mirror && environment.u.uWet.value > 0.01 ? 1 : 0;
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (m.material as MeshStandardMaterial).normalMap?.dispose();
      (m.material as MeshStandardMaterial).dispose();
    });
    this.noise.dispose();
    this.blades.map.dispose();
    this.height.dispose();
  }
}

const _d = new Vector3();
/** Tiles of drawn grass per metre. */
const GRAIN = 0.8;

/** Thousands of blades drawn from above, overlapping, the upper ones lighter. Red: light, green: hue, blue: height. */
function bladeTile(size: number): { map: Texture; normal: Texture } {
  const rng = new Rng(311);
  const k = size / 1024;
  const n = Math.round(30000 * Math.sqrt(k));
  const c = canvas(size, size, (g) => {
    g.fillStyle = 'rgb(66,120,20)';
    g.fillRect(0, 0, size, size);
    g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const up = i / n;
      const x = rng.next() * size;
      const y = rng.next() * size;
      // Mostly along the mower's path, some across.
      const a = Math.PI / 2 + (rng.next() + rng.next() - 1) * 1.9;
      const l = (10 + 22 * rng.next()) * k;
      const dx = Math.cos(a) * l;
      const dy = Math.sin(a) * l;
      const bend = (rng.next() - 0.5) * l * 0.6;
      const v = 62 + up * 92 + rng.next() * 62;
      g.strokeStyle = `rgb(${v | 0},${(rng.next() * 255) | 0},${(30 + up * 200) | 0})`;
      g.lineWidth = Math.max(0.8, (1.6 + 1.7 * rng.next()) * k);
      for (const ox of x + Math.abs(dx) + 8 > size ? [0, -size] : x - Math.abs(dx) - 8 < 0 ? [0, size] : [0])
        for (const oy of y + Math.abs(dy) + 8 > size ? [0, -size] : y - Math.abs(dy) - 8 < 0 ? [0, size] : [0]) {
          g.beginPath();
          g.moveTo(x + ox, y + oy);
          g.quadraticCurveTo(x + ox + dx / 2 - (dy / l) * bend, y + oy + dy / 2 + (dx / l) * bend, x + ox + dx, y + oy + dy);
          g.stroke();
        }
    }
  });
  const px = c.getContext('2d')!.getImageData(0, 0, size, size).data;
  const h = new Float32Array(size * size);
  let mean = 0;
  for (let i = 0; i < h.length; i++) (h[i] = px[i * 4 + 2]! / 255), (mean += px[i * 4]!);
  // Averages to one half, so the lawn keeps its colour where single blades can no longer be seen.
  mean /= h.length;
  const g = c.getContext('2d')!;
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) img.data[i] = Math.min(255, (img.data[i]! * 127.5) / mean);
  g.putImageData(img, 0, 0);
  const map = new CanvasTexture(c);
  map.colorSpace = NoColorSpace;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.anisotropy = 16;
  const normal = normalTexture(size, h, 1.1);
  normal.anisotropy = 8;
  return { map, normal };
}

/** Fine squares where the play is, coarse ones beyond, raised to the same ground the feet are placed on. */
function turfGeometry(n: number): PlaneGeometry {
  const geo = new PlaneGeometry(1, 1, n, n);
  const p = geo.attributes.position!;
  const uv = geo.attributes.uv!;
  // Four fifths of the lines fall within the marked region.
  const spread = (t: number, c: number, min: number, max: number) => {
    const half = REGION.size / 2;
    if (t < 0.1) return min + (c - half - min) * (t / 0.1);
    if (t > 0.9) return c + half + (max - c - half) * ((t - 0.9) / 0.1);
    return c - half + ((t - 0.1) / 0.8) * REGION.size;
  };
  for (let i = 0; i < p.count; i++) {
    const x = spread(p.getX(i) + 0.5, REGION.x, -55, 55);
    const z = spread(0.5 - p.getY(i), REGION.z, -30, 120);
    const inside = Math.min(REGION.size / 2 - Math.abs(x - REGION.x), REGION.size / 2 - Math.abs(z - REGION.z));
    p.setXYZ(i, x, groundHeight(x, z) * Math.min(1, Math.max(0, inside / 0.22)), z);
    uv.setXY(i, x * GRAIN, -z * GRAIN);
  }
  geo.computeVertexNormals();
  return geo;
}

function bakeHeight(): DataTexture {
  const n = 256;
  const d = new Uint16Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = DataUtils.toHalfFloat(groundHeight(REGION.x + ((i + 0.5) / n - 0.5) * REGION.size, REGION.z + ((j + 0.5) / n - 0.5) * REGION.size));
  const t = new DataTexture(d, n, n, RedFormat, HalfFloatType);
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}
