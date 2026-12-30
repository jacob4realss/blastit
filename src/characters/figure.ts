import { Bone, BufferGeometry, DetachedBindMode, DoubleSide, Group, Matrix4, MeshStandardMaterial, Skeleton, SkinnedMesh, type Texture, Vector2, Vector3, Vector4 } from 'three';
import { environment } from '../rendering/environment';
import { type Family, family } from './body';
import type { Looks } from './casting';
import { details } from './materials';
import { type Outfit, paintSheet, sheetRelief } from './sheet';
import type { Rig, RigData } from './rig';

/** Bone matrices written straight from a solved Rig: no scene graph below the player. */
class RigSkeleton extends Skeleton {
  constructor(count: number) {
    super(Array.from({ length: count }, () => still), Array.from({ length: count }, () => identity));
  }
  override update(): void {
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}
const still = new Bone();
const identity = new Matrix4();

interface Uniforms {
  /** How the loose cloth hangs away from the body, metres; and its ripple: phase, height. */
  uSway: { value: Vector3 };
  uRipple: { value: Vector2 };
  /** Above 0 the share of pixels shown, below 0 the share already given to the other level. */
  uFade: { value: number };
}

/**
 * One material for skin, cloth, leather and hair: the mesh says at every vertex which it is, how rough, how
 * sheltered from the sky and how loose. `fine` adds the weave and pores that only a close camera can see.
 */
function material(map: Texture, relief: Texture, u: Uniforms, fine: boolean): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ map, normalMap: relief, normalScale: new Vector2(0.9, 0.9), roughness: 1, metalness: 0, alphaTest: 0.38, side: DoubleSide, envMapIntensity: 0.9 });
  m.alphaToCoverage = true;
  m.customProgramCacheKey = () => `figure${+fine}`;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uWet: environment.u.uWet, uKnit: { value: fine ? details().knit : null }, uPores: { value: fine ? details().pores : null } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aAux; varying vec4 vAux; varying vec3 vRest; uniform vec3 uSway; uniform vec2 uRipple;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux=aAux; vRest=position;')
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
        { float loose=aAux.g; if(loose>0.01){
          float len=length(uSway)+1e-5; float facing=dot(objectNormal,uSway/len);
          // Cloth streams off the far side and is pressed only a little way in on the near one.
          transformed+=uSway*loose*(facing>0.?0.35+0.65*facing:0.35*(1.+facing));
          float w=sin(dot(position,vec3(21.,34.,15.))+uRipple.x)*sin(dot(position,vec3(-13.,19.,27.))-uRipple.x*0.63);
          transformed+=objectNormal*max(-0.004,w*uRipple.y*loose);
        } }`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vAux; varying vec3 vRest; uniform float uFade,uWet; uniform sampler2D uKnit,uPores;\nfloat vh(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }\nfloat vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(vh(i),vh(i+vec2(1,0)),f.x),mix(vh(i+vec2(0,1)),vh(i+vec2(1,1)),f.x),f.y); }')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if(uFade<1.){ float d=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715)))); if(uFade>=0.?d>=uFade:d<-uFade) discard; }
        float isSkin=smoothstep(0.75,0.95,vAux.a), isCloth=1.-smoothstep(0.05,0.2,abs(vAux.a-0.5)), isHair=1.-smoothstep(0.05,0.2,abs(vAux.a-0.25));
        float strand=0.; if(isHair>0.5){ float turn=atan(vRest.x,vRest.z-0.01)*48.; float down=vRest.y*26.; strand=vnoise(vec2(turn+1.7*vnoise(vec2(turn*0.21,down*0.5)),down*0.35))*0.62+vnoise(vec2(turn*2.9,down*0.8))*0.38; }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb*=1.-uWet*(0.3*isCloth+0.08*isSkin); diffuseColor.rgb*=mix(1.,0.62+0.76*strand,isHair);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(vAux.b,vAux.b*(isCloth>0.5?0.62:0.55),uWet);')
      .replace(
        '#include <normal_fragment_maps>',
        fine
          ? `#ifdef USE_NORMALMAP_TANGENTSPACE
              vec3 mapN=texture2D(normalMap,vNormalMapUv).xyz*2.-1.; mapN.xy*=normalScale;
              float close=1.-smoothstep(3.,14.,length(vViewPosition));
              mapN.xy+=(texture2D(uKnit,vNormalMapUv*vec2(46.,46.)).xy*2.-1.)*0.32*isCloth*close+(texture2D(uPores,vNormalMapUv*vec2(26.)).xy*2.-1.)*0.2*isSkin*close;
              normal=normalize(tbn*mapN);
            #endif`
          : '#include <normal_fragment_maps>',
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        { float w=dot(normal,directionalLights[0].direction); float wrap=max(0.,(w+0.32)/1.32);
          float soft=max(0.,wrap*wrap-max(w,0.))+0.18*smoothstep(-0.3,0.02,w)*smoothstep(0.32,0.02,w);
          // Light carried under the skin: warm where the lit side turns to shadow.
          reflectedLight.directDiffuse+=isSkin*directionalLights[0].color*diffuseColor.rgb*vec3(0.30,0.12,0.07)*soft*0.26; }
        #endif`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
        { float ao=vAux.r; float rim=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
          reflectedLight.indirectDiffuse*=ao*(1.+isCloth*rim*0.9);
          reflectedLight.indirectSpecular*=ao*ao;
          reflectedLight.directDiffuse*=mix(0.62,1.,ao);
          reflectedLight.directSpecular*=ao*mix(1.,0.25+1.5*strand*strand,isHair); }`,
      );
  };
  return m;
}

/** Seconds two levels of detail overlap while one dissolves into the other. */
const FADE = 0.22;

/** One of the twenty-three people on the pitch: their own body and face, one texture, four levels of detail. */
export class Figure {
  readonly root = new Group();
  readonly rigData: RigData;
  readonly scale: number;
  level = -1;
  private readonly slots: { mesh: SkinnedMesh<BufferGeometry, MeshStandardMaterial>; fade: { value: number }; level: number }[] = [];
  private readonly made = new Map<number, BufferGeometry>();
  private readonly skeleton: RigSkeleton;
  private readonly sway = { uSway: { value: new Vector3() }, uRipple: { value: new Vector2() } };
  private readonly swing = new Vector3();
  private readonly was = new Vector4(0, 0, 0, 0);
  private mix = 1;

  private constructor(
    private readonly kin: Family,
    private readonly looks: Looks,
    private readonly map: Texture,
    relief: Texture,
    fine: boolean,
  ) {
    this.rigData = kin.skeleton(looks.person);
    this.scale = looks.person.height / this.rigData.height;
    this.skeleton = new RigSkeleton(this.rigData.bones.length);
    for (let i = 0; i < 2; i++) {
      const fade = { value: 1 };
      const mesh = new SkinnedMesh(EMPTY, material(map, relief, { ...this.sway, uFade: fade }, fine));
      mesh.bindMode = DetachedBindMode;
      mesh.bind(this.skeleton, identity);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.scale.setScalar(this.scale);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.visible = false;
      this.slots.push({ mesh, fade, level: -1 });
      this.root.add(mesh);
    }
    this.root.matrixAutoUpdate = false;
    this.show(2, false);
  }

  static async create(outfit: Outfit, looks: Looks, size: number, fine: boolean): Promise<Figure> {
    const kin = await family(looks.person.family);
    return new Figure(kin, looks, await paintSheet(kin, outfit, looks, size), sheetRelief(kin, outfit.team, Math.min(size, 1024)), fine);
  }

  get visible(): boolean {
    return this.root.visible;
  }
  set visible(v: boolean) {
    this.root.visible = v;
  }

  private geometry(level: number): BufferGeometry | null {
    let g = this.made.get(level);
    if (!g) {
      const n = this.kin.build(this.looks.person, level);
      if (!n) return null;
      this.made.set(level, (g = n));
    }
    return g;
  }

  /** Change the level of detail, dissolving from the old one unless the picture has just been cut. */
  show(level: number, soft = true): void {
    if (level === this.level) return;
    if (!this.kin.ready(level)) {
      this.kin.approach();
      if (level + 1 === this.level) return;
      level += 1;
      if (level === this.level) return;
    }
    const g = this.geometry(level);
    if (!g) return;
    if (this.mix < 1 && soft) return;
    this.level = level;
    const [old, next] = this.slots as [Figure['slots'][number], Figure['slots'][number]];
    this.slots.reverse();
    next.mesh.geometry = g;
    next.level = level;
    next.mesh.visible = next.mesh.castShadow = true;
    old.mesh.castShadow = false;
    this.mix = soft ? 0 : 1;
    this.dissolve(0);
  }
  private dissolve(dt: number): void {
    const [now, old] = this.slots as [Figure['slots'][number], Figure['slots'][number]];
    if (this.mix < 1) this.mix = Math.min(1, this.mix + dt / FADE);
    now.fade.value = this.mix;
    old.fade.value = -Math.max(this.mix, 1e-3);
    old.mesh.visible = this.mix < 1 && old.level >= 0;
  }

  /** Loose cloth trails the body, overshoots when it stops and ripples with speed and wind. */
  private drape(rig: Rig, dt: number): void {
    const h = rig.pos[rig.b.chest]!;
    const w = this.was;
    const s = this.sway.uSway.value;
    const step = Math.min(dt, 0.05);
    if (step > 0) {
      const jumped = Math.hypot(h.x - w.x, h.z - w.z) > 1.2;
      const k = jumped ? 0 : 1 / dt;
      _v.set((h.x - w.x) * k, (h.y - w.y) * k, (h.z - w.z) * k);
      const wind = environment.wind;
      const speed = _v.length();
      _t.set(wind.x * 0.0035 - _v.x * 0.0085, -_v.y * 0.012, wind.z * 0.0035 - _v.z * 0.0085).clampLength(0, 0.075);
      this.swing.addScaledVector(_t.sub(s), step * 190).multiplyScalar(Math.exp(-9 * step));
      s.addScaledVector(this.swing, step).clampLength(0, 0.095);
      const r = this.sway.uRipple.value;
      r.x += step * (2.5 + speed * 2.6 + wind.length());
      r.y = 0.003 + Math.min(0.011, speed * 0.0012 + wind.length() * 0.0008);
    }
    w.set(h.x, h.y, h.z, 0);
  }

  pose(rig: Rig, dt: number): void {
    this.dissolve(dt);
    this.drape(rig, dt);
    const out = this.skeleton.boneMatrices!;
    for (let i = 0; i < rig.local.length; i++) {
      const { x, y, z, w } = rig.world[i]!;
      const p = rig.pos[i]!;
      const r = rig.restPos[i]!;
      const o = i * 16;
      const m0 = 1 - 2 * (y * y + z * z);
      const m1 = 2 * (x * y + z * w);
      const m2 = 2 * (x * z - y * w);
      const m4 = 2 * (x * y - z * w);
      const m5 = 1 - 2 * (x * x + z * z);
      const m6 = 2 * (y * z + x * w);
      const m8 = 2 * (x * z + y * w);
      const m9 = 2 * (y * z - x * w);
      const m10 = 1 - 2 * (x * x + y * y);
      out[o] = m0;
      out[o + 1] = m1;
      out[o + 2] = m2;
      out[o + 3] = 0;
      out[o + 4] = m4;
      out[o + 5] = m5;
      out[o + 6] = m6;
      out[o + 7] = 0;
      out[o + 8] = m8;
      out[o + 9] = m9;
      out[o + 10] = m10;
      out[o + 11] = 0;
      out[o + 12] = p.x - (m0 * r.x + m4 * r.y + m8 * r.z);
      out[o + 13] = p.y - (m1 * r.x + m5 * r.y + m9 * r.z);
      out[o + 14] = p.z - (m2 * r.x + m6 * r.y + m10 * r.z);
      out[o + 15] = 1;
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.slots.forEach((s) => s.mesh.material.dispose());
    // Shared attributes belong to the family; only this body's own positions and normals go.
    this.made.forEach((g) => {
      for (const k of ['uv', 'skinIndex', 'skinWeight', 'aAux']) g.deleteAttribute(k);
      g.setIndex(null);
      g.dispose();
    });
    this.made.clear();
    this.map.dispose();
    this.skeleton.dispose();
  }
}
const EMPTY = new BufferGeometry();
const _v = new Vector3();
const _t = new Vector3();
