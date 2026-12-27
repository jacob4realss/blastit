import {
  AdditiveBlending,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  type PerspectiveCamera,
  ShaderMaterial,
  Vector3,
} from 'three';
import { Rng } from '../utils/rng';
import { environment } from './environment';
import { bolt, Storm, type Strike } from './lightning';

const quad = (count: number, seed: number, name: string) => {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  const rng = new Rng(seed);
  g.setAttribute(name, new InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, () => rng.next()), 4));
  g.instanceCount = count;
  return g;
};

/** Falling rain, its splashes, and lightning with its light. */
export class Weather {
  readonly root = new Group();
  readonly storm = new Storm();
  /** Called when thunder should be heard, with its delay and distance. */
  onThunder: ((s: Strike) => void) | null = null;
  private readonly drops: Mesh;
  private readonly splashes: Mesh;
  private readonly bolt: Mesh;
  private readonly light = new DirectionalLight(0xbfd0ff, 0);

  constructor(count: number) {
    const u = environment.u;
    this.drops = new Mesh(
      quad(count, 3, 'aDrop'),
      new ShaderMaterial({
        uniforms: { uTime: u.uTime, uRain: u.uRain, uWind: u.uWind },
        vertexShader: /* glsl */ `
          attribute vec4 aDrop; uniform float uTime,uRain; uniform vec2 uWind; varying float vA; varying float vX;
          void main(){
            vX=position.x; vec3 box=vec3(26.,13.,26.); float sp=8.2+2.4*aDrop.w;
            vec3 vel=vec3(uWind.x,-sp,uWind.y);
            vec3 p=aDrop.xyz*box+vel*uTime; p=mod(p-cameraPosition+box*0.5,box)-box*0.5+cameraPosition;
            float d=distance(p,cameraPosition);
            vec3 dir=normalize(vel); vec3 side=normalize(cross(dir,cameraPosition-p));
            // Streak length: how far a drop falls while a television shutter is open.
            float w=max(0.0011,d*0.00042);
            vec3 q=p+dir*(position.y-0.5)*(0.13+0.10*aDrop.w)+side*position.x*w;
            vA=step(aDrop.w,uRain)*uRain*smoothstep(0.6,2.2,d)*smoothstep(13.,7.,d)*step(0.,p.y)*0.26*(0.0011/w+0.4);
            gl_Position=projectionMatrix*viewMatrix*vec4(q,1.);
          }`,
        fragmentShader: 'varying float vA; varying float vX; void main(){ gl_FragColor=vec4(vec3(0.62,0.70,0.80),vA*max(0.,1.-vX*vX)); }',
        transparent: true,
        depthWrite: false,
        side: 2,
      }),
    );
    this.splashes = new Mesh(
      quad(Math.round(count / 4), 9, 'aDrop'),
      new ShaderMaterial({
        uniforms: { uTime: u.uTime, uRain: u.uRain, uAt: { value: new Vector3() } },
        vertexShader: /* glsl */ `
          attribute vec4 aDrop; uniform float uTime,uRain; uniform vec3 uAt; varying vec2 vP; varying float vT; varying float vA;
          float h(float n){ return fract(sin(n)*43758.5453); }
          void main(){
            float c=uTime*(2.2+aDrop.w)+aDrop.z*9.; float id=floor(c); vT=fract(c);
            vec2 r=vec2(h(id*12.9+aDrop.x*78.),h(id*4.7+aDrop.y*91.)); vec2 at=uAt.xz+(r-0.5)*18.;
            vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]); float size=(0.006+0.010*aDrop.w);
            vP=position.xy; float d=distance(vec3(at.x,0.,at.y),cameraPosition); vA=uRain*smoothstep(20.,8.,d)*smoothstep(0.8,2.5,d)*(1.-vT)*0.34;
            gl_Position=projectionMatrix*viewMatrix*vec4(vec3(at.x,0.006,at.y)+right*position.x*size*(0.5+vT)+vec3(0.,position.y*size*2.4*sin(min(1.,vT*1.4)*3.14),0.),1.);
          }`,
        fragmentShader: 'varying vec2 vP; varying float vT; varying float vA; void main(){ float crown=smoothstep(0.35,0.0,abs(abs(vP.x)-0.25-0.55*vP.y))*(1.-vP.y); gl_FragColor=vec4(vec3(0.7,0.77,0.85),vA*crown); }',
        transparent: true,
        depthWrite: false,
      }),
    );
    this.bolt = new Mesh(
      new InstancedBufferGeometry(),
      new ShaderMaterial({
        uniforms: { uFlash: u.uFlash },
        vertexShader: /* glsl */ `
          attribute vec3 aA; attribute vec3 aB; attribute float aW; varying float vX;
          void main(){ vec4 a=viewMatrix*vec4(aA,1.), b=viewMatrix*vec4(aB,1.); vec4 p=mix(a,b,position.y); vec3 s=normalize(cross(b.xyz-a.xyz,p.xyz)); vX=position.x; p.xyz+=s*position.x*aW*(-p.z)*0.0055; gl_Position=projectionMatrix*p; }`,
        fragmentShader: 'uniform float uFlash; varying float vX; void main(){ float c=exp(-vX*vX*18.)*14.+exp(-vX*vX*3.)*1.2; gl_FragColor=vec4(vec3(0.72,0.80,1.)*c*uFlash,1.); }',
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: 2,
      }),
    );
    for (const m of [this.drops, this.splashes, this.bolt]) {
      m.frustumCulled = false;
      m.renderOrder = 6;
      this.root.add(m);
    }
    this.bolt.visible = false;
    this.root.add(this.light, this.light.target);
  }

  /** Things that must not appear in the mirrored picture. */
  get hidden(): Mesh[] {
    return [this.drops, this.splashes];
  }

  update(dt: number, critical: boolean, camera: PerspectiveCamera, focus: Vector3): void {
    const u = environment.u;
    this.root.visible = u.uRain.value > 0 || this.storm.on;
    this.drops.visible = this.splashes.visible = u.uRain.value > 0;
    (this.splashes.material as ShaderMaterial).uniforms.uAt!.value.copy(focus);
    this.storm.on = environment.name === 'storm';
    const s = this.storm.update(dt, critical);
    if (s) this.strike(s, camera);
    const f = this.storm.flash(critical);
    u.uFlash.value = f;
    this.bolt.visible = f > 0.03 && !this.storm.reduced;
    this.light.intensity = f * 1.8;
  }

  private strike(s: Strike, camera: PerspectiveCamera): void {
    // Drawn on the sky dome in the right direction. It starts high enough to be seen over the stand roof.
    const k = 270 / s.distance;
    const x = camera.position.x + s.x * k;
    const z = 50 + s.z * k;
    environment.u.uFlashFrom.value.set(x, 120, z);
    this.light.position.set(s.x, 400, s.z).normalize().multiplyScalar(60);
    const rng = new Rng(s.seed);
    const seg = bolt([x + rng.range(-60, 60), 330, z], [x, 60, z], rng);
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    g.setAttribute('aA', new InstancedBufferAttribute(new Float32Array(seg.flatMap((q) => q.a)), 3));
    g.setAttribute('aB', new InstancedBufferAttribute(new Float32Array(seg.flatMap((q) => q.b)), 3));
    g.setAttribute('aW', new InstancedBufferAttribute(new Float32Array(seg.map((q) => q.width)), 1));
    g.instanceCount = seg.length;
    this.bolt.geometry.dispose();
    this.bolt.geometry = g;
    this.onThunder?.(s);
  }

  dispose(): void {
    for (const m of [this.drops, this.splashes, this.bolt]) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
    this.root.removeFromParent();
  }
}
