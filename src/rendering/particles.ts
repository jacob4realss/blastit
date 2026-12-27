import { DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NormalBlending, ShaderMaterial, type Vector3 } from 'three';
import { Rng } from '../utils/rng';

export type Grain = 'soil' | 'grass' | 'drop' | 'mist';
const KIND: Record<Grain, number> = { soil: 0, grass: 1, drop: 2, mist: 3 };

export interface Burst {
  kind: Grain;
  count: number;
  at: Vector3 | { x: number; y: number; z: number };
  /** Mean velocity and how widely it scatters, m/s. */
  vx: number;
  vy: number;
  vz: number;
  spread: number;
  size: number;
  /** Radius of the patch it leaves from. */
  patch?: number;
  life?: number;
}

/**
 * Loose grass, soil, spray and mist. Every particle's whole flight is worked out on the graphics card from
 * where, when and how fast it left; the processor only writes a launch into the next free slot of a ring.
 */
export class Particles {
  readonly mesh: Mesh;
  private readonly a: InstancedBufferAttribute;
  private readonly b: InstancedBufferAttribute;
  private readonly c: InstancedBufferAttribute;
  private next = 0;
  private dirty: [number, number] | null = null;
  private readonly rng = new Rng(808);
  private readonly time = { value: 0 };

  constructor(private readonly size: number) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    const make = (name: string) => {
      const at = new InstancedBufferAttribute(new Float32Array(size * 4), 4);
      g.setAttribute(name, at);
      return at;
    };
    this.a = make('aFrom');
    this.b = make('aGo');
    this.c = make('aWhat');
    (this.a.array as Float32Array).fill(-1e3);
    g.instanceCount = size;
    const m = new ShaderMaterial({
      uniforms: { uTime: this.time },
      vertexShader: /* glsl */ `
        attribute vec4 aFrom; attribute vec4 aGo; attribute vec4 aWhat; uniform float uTime;
        varying vec2 vP; varying vec3 vC; varying float vA; varying float vK; varying float vS;
        // Flight with air drag k: exact solution of v' = -k v - g.
        vec3 fly(float t, float k){ float e=(1.-exp(-k*t))/k; return aFrom.xyz+aGo.xyz*e-vec3(0.,9.81,0.)*(t-e)/k; }
        void main(){
          float age=uTime-aFrom.w; float kind=floor(aWhat.x+0.5); float size=aWhat.y; float life=aWhat.z; float seed=aWhat.w; float k=aGo.w;
          vP=position.xy; vK=kind; vS=seed; vA=0.; vC=vec3(0.);
          if(age<0.||age>life){ gl_Position=vec4(2.,2.,2.,1.); return; }
          float t=age; float rest=0.;
          float floorY=kind<0.5?size*0.35:0.004;
          if(kind<2.5&&fly(age,k).y<floorY){
            // Where it came down: halve the interval between the top of the arc and now.
            float lo=0., hi=age; for(int i=0;i<9;i++){ float mid=(lo+hi)*0.5; if(fly(mid,k).y<floorY&&mid>0.02) hi=mid; else lo=mid; }
            t=hi; rest=age-hi;
          }
          vec3 p=fly(t,k); p.y=max(p.y,floorY); vec3 v=aGo.xyz*exp(-k*t)-vec3(0.,9.81,0.)*(1.-exp(-k*t))/k;
          if(rest>0.&&kind<0.5) p.xz+=v.xz*0.07*(1.-exp(-9.*rest));
          if(kind>2.5){ p=aFrom.xyz+aGo.xyz*(1.-exp(-k*age))/k; size*=1.+age*1.6; }
          vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]); vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
          vec3 q;
          if(kind>0.5&&kind<1.5){
            // A blade tumbling end over end; lies flat once it is down.
            float s=t*(14.+22.*seed)+seed*40.; vec3 l=normalize(vec3(cos(seed*90.),0.,sin(seed*90.))); vec3 f=rest>0.?vec3(-l.z,0.,l.x):normalize(vec3(-l.z*cos(s),sin(s),l.x*cos(s)));
            q=(rest>0.?l:mix(l,cross(l,f),0.3))*position.x*size*0.13+f*position.y*size;
          } else if(kind>1.5&&kind<2.5){
            vec3 to=normalize(cameraPosition-p); vec3 dir=v+1e-4; vec3 side=normalize(cross(dir,to)); q=side*position.x*size+normalize(dir)*position.y*(size+length(v)*0.0035);
            if(rest>0.) q=vec3(0.);
          } else { float s=t*(6.+18.*seed)+seed*30.; if(kind>2.5) s=seed*6.; vec2 r=mat2(cos(s),-sin(s),sin(s),cos(s))*position.xy; q=(right*r.x+up*r.y)*size; }
          float shade=0.65+0.5*fract(seed*37.1);
          vC=kind<0.5?vec3(0.085,0.055,0.030)*shade:kind<1.5?mix(vec3(0.07,0.17,0.025),vec3(0.17,0.19,0.06),fract(seed*11.3))*shade:kind<2.5?vec3(0.62,0.68,0.74):vec3(0.55,0.6,0.66);
          float out_=1.-smoothstep(life*0.72,life,age); vA=kind>2.5?0.10*smoothstep(0.,0.12,age)*(1.-age/life):kind>1.5?0.55*out_:out_;
          gl_Position=projectionMatrix*viewMatrix*vec4(p+q,1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vP; varying vec3 vC; varying float vA; varying float vK; varying float vS;
        void main(){
          float a=vA; float r=length(vP);
          if(vK<0.5){ float w=atan(vP.y,vP.x); if(r>0.72+0.2*sin(w*3.+vS*20.)+0.12*sin(w*7.+vS*50.)) discard; }
          else if(vK<1.5){ if(abs(vP.x)>1.-0.8*abs(vP.y)) discard; }
          else if(vK<2.5) a*=1.-smoothstep(0.4,1.,r);
          else a*=pow(max(0.,1.-r),1.6);
          if(a<0.01) discard;
          gl_FragColor=vec4(vC*(vK<0.5?0.75+0.5*vP.y:1.),a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      side: DoubleSide,
    });
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** How many slots have been used so far. */
  get launched(): number {
    return this.next;
  }

  emit(b: Burst): void {
    const { rng } = this;
    const n = Math.min(this.size >> 2, Math.round(b.count * Math.min(1, this.size / 3072)));
    const first = this.next % this.size;
    for (let i = 0; i < n; i++) {
      const k = this.next++ % this.size;
      const r = (b.patch ?? 0.03) * Math.sqrt(rng.next());
      const a = rng.next() * Math.PI * 2;
      const s = () => (rng.next() + rng.next() + rng.next() - 1.5) * b.spread;
      const seed = rng.next();
      const size = b.size * (0.45 + 1.1 * seed * seed);
      this.a.setXYZW(k, b.at.x + Math.cos(a) * r, b.at.y, b.at.z + Math.sin(a) * r, this.time.value + rng.next() * 0.015);
      // Small and flat things are stopped by the air much sooner than clods.
      this.b.setXYZW(k, b.vx + s(), Math.max(0.1, b.vy + s()), b.vz + s(), b.kind === 'soil' ? 0.4 : b.kind === 'grass' ? 2.6 : b.kind === 'drop' ? 0.9 : 1.8);
      this.c.setXYZW(k, KIND[b.kind], size, (b.life ?? 3) * (0.6 + 0.7 * rng.next()), rng.next());
    }
    this.dirty = this.dirty || first + n > this.size ? [0, this.size] : [first, n];
  }

  clear(): void {
    (this.a.array as Float32Array).fill(-1e3);
    this.dirty = [0, this.size];
  }

  update(dt: number): void {
    this.time.value += dt;
    if (!this.dirty) return;
    for (const t of [this.a, this.b, this.c]) {
      t.clearUpdateRanges();
      t.addUpdateRange(this.dirty[0] * 4, this.dirty[1] * 4);
      t.needsUpdate = true;
    }
    this.dirty = null;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
    this.mesh.removeFromParent();
  }
}
