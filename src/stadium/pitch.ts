import {

  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Texture,
  Vector2,
  type Vector3,
} from 'three';
import { fbm, grayTexture, normalTexture } from '../rendering/textures';
import type { Quality } from '../rendering/quality';
import { Rng } from '../utils/rng';

/** Markings and turf colour as a function of world position, shared by the ground and the grass blades. */
const PITCH_GLSL = /* glsl */ `
uniform sampler2D uNoise;
float sdSeg(vec2 p, vec2 a, vec2 b){ vec2 q=abs(p-(a+b)*0.5)-abs(b-a)*0.5; return max(q.x,q.y); }
float pitchLines(vec2 p){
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
  return d;
}
float pitchPaint(vec2 p){
  float d=pitchLines(p);
  float w=max(fwidthSafe(p),0.006);
  float ragged=(texture2D(uNoise,p*1.7).r-0.5)*0.018;
  return smoothstep(w,-w,d+ragged)*(0.86+0.14*texture2D(uNoise,p*2.3).r);
}
vec3 turf(vec2 p){
  float band=sin(p.y*3.14159265/5.5);
  float stripe=smoothstep(-0.06,0.06,band);
  float big=texture2D(uNoise,p*0.021).r;
  float mid=texture2D(uNoise,p*0.13+0.37).r;
  float fine=texture2D(uNoise,p*1.9).r;
  vec3 a=vec3(0.026,0.092,0.012);
  vec3 b=vec3(0.046,0.142,0.020);
  vec3 c=mix(a,b,stripe);
  c*=0.72+0.36*big+0.22*mid;
  c*=0.66+0.66*texture2D(uNoise,p*6.3).r*(0.6+0.8*fine);
  // Worn turf where goalkeepers and takers stand.
  float wear=exp(-dot(p*vec2(0.34,1.5)-vec2(0.,0.9),p*vec2(0.34,1.5)-vec2(0.,0.9)))*0.65+exp(-dot(p-vec2(0.,11.3),p-vec2(0.,11.3))*1.6)*0.5;
  wear*=smoothstep(0.42,0.68,mid*0.5+fine*0.55);
  c=mix(c,vec3(0.105,0.098,0.045)*(0.7+0.6*fine),clamp(wear,0.,0.8));
  return c;
}
`;

export class Pitch {
  readonly root = new Group();
  private readonly noise: Texture;
  private readonly focus = { value: new Vector2(0, 11) };
  private readonly time = { value: 0 };

  constructor(quality: Quality) {
    const n = fbm(512, 8, 6, 77);
    this.noise = grayTexture(512, n.map((v) => (v - 0.5) * 1.9 + 0.5));
    this.noise.anisotropy = 8;
    const normal = normalTexture(512, fbm(512, 64, 3, 12), 2.4);
    const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0, normalMap: normal, normalScale: new Vector2(0.4, 0.4), envMapIntensity: 0.35 });
    material.onBeforeCompile = (s) => {
      s.uniforms.uNoise = { value: this.noise };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround=(modelMatrix*vec4(position,1.)).xz;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vGround;\nfloat fwidthSafe(vec2 p){ return length(fwidth(p))*0.7; }\n${PITCH_GLSL}`)
        .replace('#include <map_fragment>', 'float paint=pitchPaint(vGround);\ndiffuseColor.rgb=mix(turf(vGround),vec3(0.72,0.75,0.70),paint);')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness-0.1*texture2D(uNoise,vGround*0.05).r,0.75,paint);');
    };
    const geo = new PlaneGeometry(110, 150, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv!;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 110 * 0.9, uv.getY(i) * 150 * 0.9);
    const ground = new Mesh(geo, material);
    ground.position.z = 45;
    ground.receiveShadow = true;
    this.root.add(ground);
    if (quality.grassBlades > 0) this.root.add(this.makeBlades(quality));
  }

  /** Individual blades in a disc that travels with the point of interest, matching the turf beneath them. */
  private makeBlades(q: Quality): Mesh {
    const g = new InstancedBufferGeometry();
    // Two leaning blades per instance, three segments each.
    const pos: number[] = [];
    const idx: number[] = [];
    for (let b = 0; b < 2; b++) {
      const o = pos.length / 3;
      const s = b ? 1 : -1;
      for (const [y, w] of [[0, 1], [0.55, 0.75], [1, 0.05]] as const) pos.push(-w + s * 1.2, y, s * y * 0.35, w + s * 1.2, y, s * y * 0.35);
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4);
    }
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(idx);
    const rng = new Rng(5);
    const size = q.grassRadius * 2;
    const data = new Float32Array(q.grassBlades * 4);
    for (let i = 0; i < q.grassBlades; i++) data.set([rng.next() * size, rng.next() * size, rng.next() * Math.PI * 2, rng.next()], i * 4);
    g.setAttribute('aBlade', new InstancedBufferAttribute(data, 4));
    g.instanceCount = q.grassBlades;
    const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, side: DoubleSide, envMapIntensity: 0.7 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uNoise: { value: this.noise }, uFocus: this.focus, uTime: this.time, uSize: { value: size } });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aBlade;\nuniform vec2 uFocus;\nuniform float uTime;\nuniform float uSize;\nvarying vec2 vGround;\nvarying float vTip;')
        .replace(
          '#include <begin_vertex>',
          `vec2 cell=mod(aBlade.xy-uFocus,uSize)-uSize*0.5;
           vec2 at=uFocus+cell;
           float edge=1.-smoothstep(uSize*0.36,uSize*0.5,length(cell));
           float c=cos(aBlade.z), sn=sin(aBlade.z);
           float tall=mix(0.014,0.028,aBlade.w)*edge;
           vec3 q=vec3(position.x*0.0021,position.y*tall,position.z*tall);
           q.xz=mat2(c,-sn,sn,c)*q.xz;
           q.x+=sin(uTime*1.7+at.x*1.3+at.y*0.7)*0.0016*position.y*position.y;
           vec3 transformed=vec3(at.x+q.x,q.y,at.y+q.z);
           vGround=at; vTip=position.y;`,
        );
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vGround;\nvarying float vTip;\nfloat fwidthSafe(vec2 p){ return 0.004; }\n${PITCH_GLSL}`)
        .replace('#include <map_fragment>', 'diffuseColor.rgb=mix(turf(vGround)*mix(0.75,1.65,vTip),vec3(0.74,0.77,0.72),pitchPaint(vGround));')
        // Blades are shaded as part of the lawn, not as tiny cards.
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz+normal*0.25);');
    };
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }

  update(time: number, focus: Vector3): void {
    this.time.value = time;
    this.focus.value.set(focus.x, focus.z);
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
  }
}
