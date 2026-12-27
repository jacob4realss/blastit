import {
  AddEquation,
  Color,
  CustomBlending,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  LinearFilter,
  Mesh,
  NormalBlending,
  OneFactor,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

/** The part of the pitch that can be marked: goalmouth to the end of a long run-up. */
export const REGION = { x: 0, z: 6, size: 22 };
const MAX = 96;

/** GLSL for anything that wants to know the state of the turf at a world xz position. */
export const TURF_MAP_GLSL = /* glsl */ `
uniform sampler2D uWear; uniform sampler2D uPress;
const vec3 REGION=vec3(${REGION.x.toFixed(1)},${REGION.z.toFixed(1)},${REGION.size.toFixed(1)});
vec2 turfUv(vec2 p){ return (p-REGION.xy)/REGION.z+0.5; }
float inRegion(vec2 uv){ vec2 e=min(uv,1.-uv); return smoothstep(0.,0.01,min(e.x,e.y)); }
/** r bare soil, g depth of a hole, b lasting flattening. */
vec3 turfWear(vec2 p){ vec2 uv=turfUv(p); return texture2D(uWear,uv).rgb*inRegion(uv); }
/** xy direction the blades are pushed, z how flat they lie. */
vec3 turfPress(vec2 p){ vec2 uv=turfUv(p); return texture2D(uPress,uv).rgb*inRegion(uv); }
`;

export type Brush = 'soil' | 'scrape' | 'divot' | 'clump';
const BRUSH: Record<Brush, number> = { soil: 0, scrape: 1, divot: 2, clump: 3 };

interface Stamp {
  x: number;
  z: number;
  /** Half extents across and along `yaw`. */
  w: number;
  l: number;
  yaw: number;
  a: number;
  brush: number;
  seed: number;
}

/**
 * Two pictures of the pitch from above, painted on the graphics card. Wear stays until the next match:
 * bare soil, holes, skid marks. Press is grass bent by boots, bodies and the ball, and it stands up again.
 */
export class TurfMap {
  readonly wear: WebGLRenderTarget;
  readonly press: WebGLRenderTarget;
  private readonly scene = new Scene();
  private readonly cam = new OrthographicCamera();
  private readonly geo = new InstancedBufferGeometry();
  private readonly a: InstancedBufferAttribute;
  private readonly b: InstancedBufferAttribute;
  private readonly wearMat: ShaderMaterial;
  private readonly pressMat: ShaderMaterial;
  private readonly fadeMat: ShaderMaterial;
  private readonly mesh: Mesh;
  private readonly fade: Mesh;
  private wears: Stamp[] = [];
  private presses: Stamp[] = [];
  private owed = 0;
  private fresh = true;

  constructor(
    private readonly renderer: WebGLRenderer,
    size: number,
  ) {
    const make = (n: number) => new WebGLRenderTarget(n, n, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
    this.wear = make(size);
    this.press = make(size / 2);
    const g = this.geo;
    g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    this.a = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    this.b = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    g.setAttribute('aA', this.a);
    g.setAttribute('aB', this.b);
    const vertexShader = /* glsl */ `
      attribute vec4 aA; attribute vec4 aB; varying vec2 vP; varying vec4 vB; varying vec2 vDir; varying vec2 vSize;
      void main(){ vP=position.xy; vB=aB; vSize=aA.zw; float s=sin(aB.x),c=cos(aB.x); vDir=vec2(s,c);
        vec2 q=vec2(c,-s)*position.x*aA.z+vec2(s,c)*position.y*aA.w;
        vec2 uv=(aA.xy+q-vec2(${REGION.x.toFixed(1)},${REGION.z.toFixed(1)}))/${REGION.size.toFixed(1)}+0.5;
        gl_Position=vec4(uv*2.-1.,0.,1.); }`;
    const noise = /* glsl */ `
      varying vec2 vP; varying vec4 vB; varying vec2 vDir; varying vec2 vSize;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+1.),f.x),f.y); }
      float cells(vec2 p){ vec2 i=floor(p),f=fract(p); float a=9.,b=9.; for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){ vec2 g=vec2(float(x),float(y)); vec2 o=vec2(h(i+g),h(i+g+37.)); float d=length(g+o-f); if(d<a){b=a;a=d;} else if(d<b) b=d; } return b-a; }`;
    this.wearMat = new ShaderMaterial({
      vertexShader,
      fragmentShader: /* glsl */ `${noise}
        void main(){
          float r=length(vP); vec2 q=vP*vSize*60.+vB.w*17.; float e=n(q)*0.6+n(q*2.7)*0.4; float a=vB.y; vec3 c=vec3(0.);
          if(vB.z<0.5){ float m=smoothstep(1.,0.25,r+(e-0.5)*0.9); c=vec3(m*(0.45+0.75*e),0.,m*0.3); }
          else if(vB.z<1.5){ float s=n(vec2(vP.x*vSize.x*160.+vB.w*9.,vP.y*2.5)); float m=smoothstep(1.,0.4,abs(vP.x))*smoothstep(1.,0.45,abs(vP.y)); c=vec3(m*smoothstep(0.52,0.85,s)*0.7,m*smoothstep(0.7,0.95,s)*0.25,m*0.8); }
          // A hole torn along the cracks between clods.
          else if(vB.z<2.5){ float k=cells(vP*2.1+vB.w*7.); float m=smoothstep(0.95,0.72,r+(e-0.5)*0.5+(k-0.3)*0.35); c=vec3(m,m*(0.75+0.25*e),m*0.4); }
          else { float m=smoothstep(1.,0.5,r+(e-0.5)); c=vec3(m*0.35,0.,m); }
          gl_FragColor=vec4(c*a,1.);
        }`,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    this.pressMat = new ShaderMaterial({
      vertexShader,
      fragmentShader: /* glsl */ `${noise}
        void main(){ float m=smoothstep(1.,0.35,length(vP)); vec2 d=mix(vDir,normalize(vDir*vP.y+vec2(vDir.y,-vDir.x)*vP.x+1e-4),0.45); gl_FragColor=vec4(d,1.,m*vB.y); }`,
      blending: NormalBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.fadeMat = new ShaderMaterial({
      uniforms: { uK: { value: 0 } },
      vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: 'uniform float uK; void main(){ gl_FragColor=vec4(0.,0.,0.,uK); }',
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(g, this.wearMat);
    this.fade = new Mesh(g, this.fadeMat);
    this.mesh.frustumCulled = this.fade.frustumCulled = false;
  }

  /** A clean pitch with the marks a groundsman cannot quite hide. */
  reset(): void {
    this.fresh = true;
    this.wears.length = this.presses.length = 0;
    this.mark('soil', 0, 11.05, 0.3, 0.34, 0, 0.42);
    this.mark('clump', 0, 11.4, 0.7, 0.8, 0, 0.35);
    for (const s of [-1, 1]) this.mark('soil', s * 0.32, 0.42, 0.24, 0.2, 0, 0.5);
    this.mark('clump', 0, 0.5, 1.3, 0.5, 0, 0.55);
  }

  mark(brush: Brush, x: number, z: number, w: number, l: number, yaw: number, a: number): void {
    this.wears.push({ x, z, w, l, yaw, a, brush: BRUSH[brush], seed: Math.abs(Math.sin(x * 91.7 + z * 47.3 + this.wears.length)) });
  }
  /** Bend the grass toward `yaw`. */
  flatten(x: number, z: number, w: number, l: number, yaw: number, a: number): void {
    this.presses.push({ x, z, w, l, yaw, a, brush: 0, seed: 0 });
  }

  update(dt: number): void {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const auto = r.autoClear;
    r.autoClear = false;
    if (this.fresh) {
      this.fresh = false;
      const c = r.getClearColor(new Color());
      const ca = r.getClearAlpha();
      r.setClearColor(0, 0);
      for (const t of [this.wear, this.press]) {
        r.setRenderTarget(t);
        r.clear();
      }
      r.setClearColor(c, ca);
    }
    this.owed += dt;
    if (this.owed > 0.25) {
      // Grass stands up again over roughly half a minute.
      this.fadeMat.uniforms.uK!.value = 1 - Math.exp(-this.owed / 14);
      this.owed = 0;
      this.draw(this.fade, this.press, 1);
    }
    this.wears = this.paint(this.wears, this.wearMat, this.wear);
    this.presses = this.paint(this.presses, this.pressMat, this.press);
    r.setRenderTarget(prev);
    r.autoClear = auto;
  }

  private paint(list: Stamp[], m: ShaderMaterial, to: WebGLRenderTarget): Stamp[] {
    if (!list.length) return list;
    const now = list.slice(0, MAX);
    now.forEach((s, i) => {
      this.a.setXYZW(i, s.x, s.z, s.w, s.l);
      this.b.setXYZW(i, s.yaw, s.a, s.brush, s.seed);
    });
    this.a.needsUpdate = this.b.needsUpdate = true;
    this.mesh.material = m;
    this.draw(this.mesh, to, now.length);
    return list.slice(MAX);
  }
  private draw(mesh: Mesh, to: WebGLRenderTarget, n: number): void {
    this.geo.instanceCount = n;
    this.scene.children.length = 0;
    this.scene.children.push(mesh);
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.cam);
  }

  dispose(): void {
    this.wear.dispose();
    this.press.dispose();
    this.geo.dispose();
    for (const m of [this.wearMat, this.pressMat, this.fadeMat]) m.dispose();
  }
}
export const ringSlots = (): Vector4[] => Array.from({ length: 8 }, () => new Vector4(0, 0, -99, 0));
