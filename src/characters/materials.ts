import { CanvasTexture, Color, DoubleSide, type Material, MeshPhysicalMaterial, NoColorSpace, RepeatWrapping, type Texture, Vector2, type WebGLProgramParametersWithUniforms } from 'three';
import { environment } from '../rendering/environment';
import { canvas, fbm, field, normalTexture } from '../rendering/textures';
import { type Cloth, clothGlsl } from './cloth';

/** Height drawn on a canvas (red channel) to a normal map for textures that are not flipped. */
export function reliefMap(source: HTMLCanvasElement, w: number, h: number, strength: number): Texture {
  const src = canvas(w, h, (g) => g.drawImage(source, 0, 0, w, h)).getContext('2d')!.getImageData(0, 0, w, h).data;
  const at = (x: number, y: number) => src[(Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4]! / 255;
  const out = canvas(w, h, (g) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
        const ny = (at(x, y - 1) - at(x, y + 1)) * strength;
        const l = 1 / Math.hypot(nx, ny, 1);
        const i = (y * w + x) * 4;
        img.data[i] = (nx * l * 0.5 + 0.5) * 255;
        img.data[i + 1] = (ny * l * 0.5 + 0.5) * 255;
        img.data[i + 2] = (l * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
  });
  const t = new CanvasTexture(out);
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

let shared: Record<'knit' | 'rib' | 'pores' | 'grain' | 'latex', Texture> | null = null;
/** Small tiling surface detail, one set for everybody. */
export function details() {
  if (shared) return shared;
  const n = fbm(256, 16, 3, 5);
  const S = 256;
  // Interlocked loops: alternate columns lean left and right, every other row half a stitch lower.
  const knit = field(S, (x, y) => {
    const c = x / 16;
    const col = Math.floor(c);
    const fx = c - col - 0.5;
    const r = y / 16 + (col % 2 ? 0.5 : 0) + Math.abs(fx) * 0.9;
    const fy = r - Math.floor(r) - 0.5;
    return Math.max(0, 1 - fx * fx * 3.6) * (0.5 + 0.5 * Math.cos(fy * Math.PI * 2)) * 0.8 + n[y * S + x]! * 0.25;
  });
  const rib = field(S, (x, y) => 0.5 + 0.5 * Math.cos((x / 32) * Math.PI * 2) + 0.12 * Math.cos((y / 8) * Math.PI * 2) + n[y * S + x]! * 0.2);
  const cells = (count: number, seed: number) => {
    const p = Array.from({ length: count }, (_, i) => [hash(i * 2 + seed) * S, hash(i * 2 + 1 + seed) * S] as const);
    return field(S, (x, y) => {
      let a = 1e9;
      let b = 1e9;
      for (const [px, py] of p) {
        const dx = Math.abs(px - x);
        const dy = Math.abs(py - y);
        const d = Math.min(dx, S - dx) ** 2 + Math.min(dy, S - dy) ** 2;
        if (d < a) (b = a), (a = d);
        else if (d < b) b = d;
      }
      return Math.min(1, (Math.sqrt(b) - Math.sqrt(a)) / 5);
    });
  };
  const fine = fbm(S, 48, 2, 9);
  const skin = cells(420, 3).map((v, i) => v * 0.7 + fine[i]! * 0.6);
  shared = {
    knit: normalTexture(S, knit, 1.3),
    rib: normalTexture(S, rib, 1.5),
    pores: normalTexture(S, skin, 0.7),
    grain: normalTexture(S, cells(260, 71), 0.8),
    latex: normalTexture(S, fbm(S, 40, 3, 21), 2.2),
  };
  return shared;
}
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

export type Surface = 'skin' | 'cloth' | 'sock' | 'boot' | 'glove' | 'ball' | 'post';

const NOISE = /* glsl */ `
float h3(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }
float n3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }`;

/** Light carried under the skin: a warm rim where the lit side turns to shadow. */
const SCATTER = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{ float w=dot(normal,directionalLights[0].direction);
  float wrap=max(0.,(w+0.32)/1.32); float soft=max(0.,wrap*wrap-max(w,0.))+0.5*smoothstep(-0.3,0.02,w)*smoothstep(0.32,0.02,w)*0.35;
  reflectedLight.directDiffuse+=directionalLights[0].color*diffuseColor.rgb*vec3(0.30,0.12,0.07)*soft*0.26; }
#endif`;

const COLOUR: Record<Surface, string> = {
  // Blood nearer the surface on hands, knees and face; a wet sheen that beads rather than coats.
  skin: `float blotch=n3(vRest*26.)*0.6+n3(vRest*90.)*0.4;
    diffuseColor.rgb*=mix(vec3(0.94,0.9,0.88),vec3(1.05,0.98,0.95),blotch);
    diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.05,0.95,0.92),smoothstep(0.5,0.75,n3(vRest*9.))*0.5);`,
  cloth: `diffuseColor.rgb*=1.-0.38*uWet*(0.8+0.2*n3(vRest*30.)); float damp=smoothstep(0.52,0.7,n3(vRest*7.))*uSweat*(1.-uWet); diffuseColor.rgb*=1.-0.16*damp;`,
  // Nothing of the sock below the boot's collar.
  sock: 'if(vRest.y<0.075||(vRest.z>0.075&&vRest.y<0.13)) discard; diffuseColor.rgb*=1.-0.35*uWet;',
  boot: 'bool plate=vMapUv.y<0.285&&vMapUv.x>0.23; bool collar=!plate&&vMapUv.y<0.485&&vMapUv.x>0.2&&vMapUv.x<0.785; float dirt=smoothstep(0.55,0.8,n3(vRest*60.))*smoothstep(0.05,0.0,vRest.y); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.07,0.055,0.03),dirt*0.55);',
  glove: `float palm=vPart.x; float strap=vPart.y; vec3 base=diffuseColor.rgb;
    diffuseColor.rgb=mix(base,mix(base,vec3(0.93,0.92,0.88),0.85),palm);
    float rib=smoothstep(0.35,0.5,abs(fract(vPart.z*7.)-0.5)); diffuseColor.rgb*=mix(1.,mix(0.72,1.,rib),(1.-palm)*(1.-strap));
    diffuseColor.rgb=mix(diffuseColor.rgb,uAccent,strap); diffuseColor.rgb*=1.-0.18*uWet;`,
  ball: 'float scuff=smoothstep(0.62,0.8,n3(vRest*70.)*0.6+n3(vRest*22.)*0.4); diffuseColor.rgb*=1.-0.1*scuff;',
  post: `float chip=smoothstep(0.83,0.86,n3(vRest*vec3(60.,60.,60.))*0.55+n3(vRest*5.)*0.45); float grime=smoothstep(0.35,0.,vWorldY)*(0.4+0.6*n3(vRest*30.));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.42,0.44,0.45),chip); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.16,0.17,0.1),grime*0.45);`,
};
const ROUGH: Record<Surface, string> = {
  skin: 'float bead=smoothstep(0.55,0.72,n3(vRest*140.)); roughnessFactor=mix(0.56+0.12*blotch,0.3,clamp(uSweat*(0.25+0.5*bead)+uWet*(0.45+0.4*bead),0.,1.));',
  cloth: 'roughnessFactor=mix(roughnessFactor,0.5,uWet*0.7);',
  sock: 'roughnessFactor=mix(0.95,0.6,uWet*0.6);',
  boot: 'roughnessFactor=plate?0.62:collar?0.92:mix(0.4,0.55,n3(vRest*40.)); roughnessFactor=mix(max(roughnessFactor,dirt*0.95),0.16,uWet*(collar?0.3:0.8));',
  glove: 'roughnessFactor=mix(mix(0.8,0.93,palm),0.5,strap); roughnessFactor=mix(roughnessFactor,0.4,uWet*0.7);',
  ball: 'roughnessFactor=mix(0.4+0.18*n3(vRest*30.)+0.2*scuff,0.12,uWet*0.85);',
  post: 'roughnessFactor=mix(0.3+0.12*n3(vRest*9.),0.6,max(chip,grime)); roughnessFactor=mix(roughnessFactor,0.08,uWet*0.8);',
};

export interface SurfaceOptions {
  surface: Surface;
  detail?: Texture;
  /** Tiles across the UV square, and depth. */
  repeat?: [number, number];
  depth?: number;
  cloth?: Cloth;
  accent?: Color;
  sweat?: { value: number };
}

const NO_SWEAT = { value: 0 };

/** Adds the behaviour of a real surface to a standard material: fine relief, wear, wetness, soft cloth. */
export function dress<T extends Material>(m: T, o: SurfaceOptions): T {
  const zero = { value: null as Texture | null };
  zero.value = o.detail ?? details().grain;
  m.customProgramCacheKey = () => `dress-${o.surface}-${o.cloth?.size ?? 0}-${!!o.detail}`;
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, { uWet: environment.u.uWet, uSweat: o.sweat ?? NO_SWEAT, uDetail: zero, uRepeat: { value: new Vector2(...(o.repeat ?? [1, 1])) }, uDepth: { value: o.depth ?? 0.3 }, uAccent: { value: o.accent ?? new Color(1, 1, 1) } });
    if (o.cloth) s.uniforms.uCloth = o.cloth.uniform;
    const glove = o.surface === 'glove';
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRest; varying float vWorldY;\n${glove ? 'attribute vec3 aPart; varying vec3 vPart;' : ''}\n${o.cloth ? clothGlsl(o.cloth.size) : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRest=position; vWorldY=(modelMatrix*vec4(position,1.)).y;${glove ? 'vPart=aPart;' : ''}${o.surface === 'sock' ? 'transformed+=normal*0.0045*smoothstep(0.2,0.12,position.y);' : ''}`);
    if (o.cloth)
      s.vertexShader = s.vertexShader
        // The tilt of the grid turns the surface normal, so moving folds catch the light.
        .replace(
          '#include <skinnormal_vertex>',
          `#include <skinnormal_vertex>
          vec3 clothD=vec3(0.); vFold=0.;
          if(aCloth.w>0.&&aClothN.x>0.){
            clothD=clothAt(aCloth.y,aCloth.z)*min(1.,aCloth.w*1.6);
            vec3 around=clothAt(aCloth.y+0.6,aCloth.z)-clothAt(aCloth.y-0.6,aCloth.z);
            vec3 upward=clothAt(aCloth.y,aCloth.z+0.6)-clothAt(aCloth.y,aCloth.z-0.6);
            vec3 T=normalize(cross(vec3(0.,1.,0.),objectNormal)+1e-4); vec3 B=cross(objectNormal,T);
            objectNormal=normalize(objectNormal-aCloth.w*(T*dot(around,objectNormal)+B*dot(upward,objectNormal))*9.);
            vFold=length(around)*7.+length(upward)*5.;
          }`,
        )
        .replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed+=clothD;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRest; varying float vWorldY; uniform float uWet,uSweat,uDepth; uniform sampler2D uDetail; uniform vec2 uRepeat; uniform vec3 uAccent;\n${glove ? 'varying vec3 vPart;' : ''}\n${o.cloth ? 'varying float vFold;' : ''}\n${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOUR[o.surface]}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${ROUGH[o.surface]}`);
    if (o.detail)
      s.fragmentShader = s.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec3 mapN=texture2D(normalMap,vNormalMapUv).xyz*2.-1.; mapN.xy*=normalScale${o.cloth ? '*(0.8+min(1.6,vFold))' : ''};
          vec3 fineN=texture2D(uDetail,vNormalMapUv*uRepeat).xyz*2.-1.;
          float close=1.-smoothstep(4.,16.,length(vViewPosition));
          ${o.surface === 'boot' ? 'if(plate) close*=0.3;' : ''}${glove ? 'close*=mix(1.4,0.5,palm);' : ''}
          mapN.xy+=fineN.xy*uDepth*close*(1.-0.4*uWet);
          normal=normalize(tbn*mapN);
        #endif`,
      );
    if (o.surface === 'skin') s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${SCATTER}`);
  };
  return m;
}

/** Woven polyester: matt, with the soft edge light of fine fibres and slightly glossier print. */
export function fabric(map: Texture, relief: Texture, rough: Texture | null): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({ map, normalMap: relief, normalScale: new Vector2(1, 1), roughness: rough ? 1 : 0.84, roughnessMap: rough, sheen: 0.45, sheenRoughness: 0.55, sheenColor: new Color(0.22, 0.23, 0.26), side: DoubleSide });
}

/** Roughness from a relief drawing: anything printed on (lighter than the cloth) is smoother. */
export function printMap(source: HTMLCanvasElement, w: number, h: number): Texture {
  const c = canvas(w, h, (g) => {
    g.drawImage(source, 0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const ink = Math.min(1, Math.max(0, (img.data[i]! - 150) / 40));
      img.data[i] = img.data[i + 2] = 0;
      img.data[i + 1] = 255 * (0.86 - 0.36 * ink);
    }
    g.putImageData(img, 0, 0);
  });
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  t.flipY = false;
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}
