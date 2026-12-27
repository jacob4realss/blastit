import { AdditiveBlending, ConeGeometry, Group, HalfFloatType, Mesh, type PerspectiveCamera, ShaderMaterial, Vector2, Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { environment } from './environment';

/** Banks of floodlights under the roof, and where each is aimed. */
const LAMPS: [Vector3, Vector3][] = [
  [new Vector3(-27, 27, -13.5), new Vector3(-6, 0, 12)],
  [new Vector3(27, 27, -13.5), new Vector3(6, 0, 12)],
  [new Vector3(-9, 27, -13.5), new Vector3(-1, 0, 20)],
  [new Vector3(9, 27, -13.5), new Vector3(1, 0, 20)],
  [new Vector3(-46, 27, 14), new Vector3(-3, 0, 6)],
  [new Vector3(46, 27, 14), new Vector3(3, 0, 6)],
  [new Vector3(-46, 27, 44), new Vector3(0, 0, 30)],
  [new Vector3(46, 27, 44), new Vector3(0, 0, 30)],
];

/**
 * Light made visible by moisture: a march through a drifting, height-dependent mist at half resolution,
 * then a depth-aware enlargement. Reads linear depth from the alpha written by the occlusion pass.
 */
export class AirPass extends Pass {
  private readonly low = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false });
  private readonly march: ShaderMaterial;
  private readonly join: ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(
    private readonly camera: PerspectiveCamera,
    steps: number,
  ) {
    super();
    const u = environment.u;
    const vertexShader = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
    this.march = new ShaderMaterial({
      uniforms: {
        tColor: { value: null }, uEye: { value: new Vector3() }, uX: { value: new Vector3() }, uY: { value: new Vector3() }, uZ: { value: new Vector3() },
        uLamp: { value: LAMPS.map((l) => l[0]) }, uAim: { value: LAMPS.map((l) => l[1].clone().sub(l[0]).normalize()) },
        uTime: u.uTime, uMist: u.uMist, uWind: u.uWind, uFlash: u.uFlash,
      },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tColor; uniform vec3 uEye,uX,uY,uZ; uniform vec3 uLamp[8]; uniform vec3 uAim[8]; uniform float uTime,uMist,uFlash; uniform vec2 uWind;
        float h(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }
        float n(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
        void main(){
          float z=texture2D(tColor,vUv).a; vec2 q=vUv*2.-1.; vec3 ray=uZ+uX*q.x+uY*q.y; float len=length(ray); vec3 dir=ray/len;
          float far=min(z*len,95.); float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
          vec3 light=vec3(0.); float through=1.; float prev=0.;
          for(int i=0;i<${steps};i++){
            // Steps grow with distance: most detail near the action.
            float k=(float(i)+j)/${steps.toFixed(1)}; float d=far*k*k*0.6+far*k*0.4; float dt=d-prev; prev=d;
            vec3 p=uEye+dir*d;
            float dens=(0.35+1.3*exp(-max(p.y,0.)*0.35)*uMist+0.5*exp(-max(p.y,0.)*0.05)); dens*=0.45+1.1*n(p*0.17+vec3(uWind.x,0.1,uWind.y)*uTime*-0.13); dens*=uMist*0.0085;
            float s=0.;
            for(int l=0;l<8;l++){
              vec3 v=p-uLamp[l]; float r=length(v); v/=r; float c=dot(v,uAim[l]);
              // Forward scattering: beams are brightest looking toward the lamp.
              float ph=0.35+1.5*pow(max(0.,dot(-v,dir))*0.5+0.5,6.);
              s+=smoothstep(0.90,0.985,c)*ph*(18./(18.+r));
            }
            light+=vec3(0.92,0.96,1.)*through*dens*dt*(s*1.9+0.045+uFlash*0.35); through*=exp(-dens*dt*0.35);
          }
          gl_FragColor=vec4(light,through);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.join = new ShaderMaterial({
      uniforms: { tColor: { value: null }, tAir: { value: this.low.texture }, uTexel: { value: new Vector2() } },
      vertexShader,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tColor,tAir; uniform vec2 uTexel;
        void main(){
          vec4 c=texture2D(tColor,vUv); vec4 a=vec4(0.); float w=0.;
          // Nine taps smooth the dithering, but never across an edge in depth.
          for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 o=vUv+vec2(float(x),float(y))*uTexel; float z=texture2D(tColor,o).a; float k=1./(0.02+abs(z-c.a)/max(c.a,0.5)); a+=texture2D(tAir,o)*k; w+=k; }
          a/=w; gl_FragColor=vec4(c.rgb*a.a+a.rgb,c.a);
        }`,
      depthTest: false,
      depthWrite: false,
    });
  }

  override setSize(w: number, h: number): void {
    this.low.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.join.uniforms.uTexel!.value.set(2 / w, 2 / h);
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const c = this.camera;
    const u = this.march.uniforms;
    const t = Math.tan((c.fov * Math.PI) / 360) / c.zoom;
    const e = c.matrixWorld.elements;
    u.uEye!.value.setFromMatrixPosition(c.matrixWorld);
    u.uX!.value.set(e[0], e[1], e[2]).multiplyScalar(t * c.aspect);
    u.uY!.value.set(e[4], e[5], e[6]).multiplyScalar(t);
    u.uZ!.value.set(-e[8]!, -e[9]!, -e[10]!);
    u.tColor!.value = readBuffer.texture;
    this.quad.material = this.march;
    renderer.setRenderTarget(this.low);
    this.quad.render(renderer);
    this.join.uniforms.tColor!.value = readBuffer.texture;
    this.quad.material = this.join;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.low.dispose();
    this.march.dispose();
    this.join.dispose();
    this.quad.dispose();
  }
}

/** The inexpensive version: one soft additive cone per lamp bank. */
export class Beams {
  readonly root = new Group();
  private readonly geo = new ConeGeometry(1, 1, 24, 1, true);
  private readonly mat: ShaderMaterial;

  constructor() {
    this.geo.translate(0, -0.5, 0);
    this.mat = new ShaderMaterial({
      uniforms: { uMist: environment.u.uMist, uTime: environment.u.uTime },
      vertexShader: 'varying float vY; varying vec3 vN; varying vec3 vV; void main(){ vY=-position.y; vec4 p=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-p.xyz); gl_Position=projectionMatrix*p; }',
      fragmentShader: 'uniform float uMist; varying float vY; varying vec3 vN; varying vec3 vV; void main(){ float e=abs(dot(normalize(vN),vV)); gl_FragColor=vec4(vec3(0.85,0.92,1.)*pow(e,2.2)*pow(1.-vY,1.6)*uMist*0.12,1.); }',
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: 2,
    });
    for (const [at, aim] of LAMPS) {
      const m = new Mesh(this.geo, this.mat);
      const l = at.distanceTo(aim);
      m.position.copy(at);
      m.quaternion.setFromUnitVectors(new Vector3(0, -1, 0), aim.clone().sub(at).normalize());
      m.scale.set(l * 0.17, l, l * 0.17);
      m.renderOrder = 5;
      this.root.add(m);
    }
  }
  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.root.removeFromParent();
  }
}
