import {
  ACESFilmicToneMapping,
  Color,
  DepthTexture,
  HalfFloatType,
  type PerspectiveCamera,
  PCFShadowMap,
  type Scene,
  ShaderMaterial,
  UnsignedIntType,
  Vector2,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { AirPass } from './air';
import type { Quality } from './quality';

const VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

/** Screen-space contact occlusion from the scene depth. Also stores linear depth in alpha for the lens pass. */
class OcclusionPass extends Pass {
  readonly mat = new ShaderMaterial({
    uniforms: { tColor: { value: null }, tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 400 }, uTan: { value: new Vector2() }, uRes: { value: new Vector2() }, uAmount: { value: 1 }, uUp: { value: new Vector4() } },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D tColor,tDepth; uniform float uNear,uFar,uAmount; uniform vec2 uTan,uRes; uniform vec4 uUp;
      float lin(vec2 uv){ float d=texture2D(tDepth,uv).r; return uNear*uFar/(uFar-d*(uFar-uNear)); }
      vec3 pos(vec2 uv){ float z=lin(uv); return vec3((uv*2.-1.)*uTan*z,-z); }
      void main(){
        vec4 c=texture2D(tColor,vUv); vec3 p=pos(vUv); float z=-p.z; float ao=0.;
        if(uAmount>0.&&z<45.){
          vec2 e=1./uRes;
          vec3 px1=pos(vUv+vec2(e.x,0.))-p, px2=p-pos(vUv-vec2(e.x,0.));
          vec3 py1=pos(vUv+vec2(0.,e.y))-p, py2=p-pos(vUv-vec2(0.,e.y));
          vec3 n=normalize(cross(abs(px1.z)<abs(px2.z)?px1:px2,abs(py1.z)<abs(py2.z)?py1:py2));
          // The lawn is one surface: a blade must not count as a dark crease of its own.
          n=normalize(mix(uUp.xyz,n,smoothstep(0.035,0.06,uUp.w+dot(uUp.xyz,p))));
          float rad=0.34; float r0=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
          vec2 k=vec2(rad/(uTan.x*z),rad/(uTan.y*z))*0.5; k=min(k,vec2(0.12));
          for(int i=0;i<14;i++){
            float f=(float(i)+r0)/14.; float a=(float(i)+r0)*2.3999632; vec2 o=vec2(cos(a),sin(a))*sqrt(f)*k;
            vec3 d=pos(vUv+o)-p; float l=length(d)+1e-4;
            ao+=max(0.,dot(n,d/l)-0.12)*smoothstep(rad*1.6,rad*0.4,l);
          }
          ao=clamp(ao/14.*2.3,0.,0.85)*uAmount*smoothstep(45.,25.,z);
        }
        gl_FragColor=vec4(c.rgb*(1.-ao),z);
      }`,
  });
  private readonly quad = new FullScreenQuad(this.mat);
  constructor(private readonly camera: PerspectiveCamera) {
    super();
  }
  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const u = this.mat.uniforms;
    u.tColor!.value = readBuffer.texture;
    u.tDepth!.value = readBuffer.depthTexture;
    u.uNear!.value = this.camera.near;
    u.uFar!.value = this.camera.far;
    const e = this.camera.matrixWorld.elements;
    u.uUp!.value.set(e[1], e[5], e[9], e[13]);
    const t = Math.tan((this.camera.fov * Math.PI) / 360) / this.camera.zoom;
    u.uTan!.value.set(t * this.camera.aspect, t);
    u.uRes!.value.set(readBuffer.width, readBuffer.height);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

/** Thin-lens blur for close-ups and replays, never during aiming. */
class LensPass extends Pass {
  readonly mat = new ShaderMaterial({
    uniforms: { tColor: { value: null }, uFocus: { value: 10 }, uStrength: { value: 0 }, uAspect: { value: 1 } },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D tColor; uniform float uFocus,uStrength,uAspect;
      float coc(float z){ return clamp(abs(1./uFocus-1./max(z,0.1))*uStrength,0.,0.011); }
      void main(){
        vec4 c=texture2D(tColor,vUv); float r=coc(c.a); vec3 s=c.rgb; float w=1.;
        float r0=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))*6.283;
        for(int i=1;i<36;i++){
          float a=float(i)*2.3999632+r0; float d=sqrt(float(i)/36.)*0.011;
          vec4 t=texture2D(tColor,vUv+vec2(cos(a)/uAspect,sin(a))*d);
          // A sample spreads here only if its own blur reaches this far; sharp subjects never bleed out.
          float rt=t.a>c.a?min(coc(t.a),max(r,0.0005)*1.6):coc(t.a);
          float k=smoothstep(d-0.0012,d+0.0012,rt); s+=min(t.rgb,vec3(6.))*k; w+=k;
        }
        gl_FragColor=vec4(s/w,c.a);
      }`,
  });
  private readonly quad = new FullScreenQuad(this.mat);
  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.mat.uniforms.tColor!.value = readBuffer.texture;
    this.mat.uniforms.uAspect!.value = readBuffer.width / readBuffer.height;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

export class Pipeline {
  readonly renderer: WebGLRenderer;
  private composer: EffectComposer | null = null;
  private lens: LensPass | null = null;
  private scale = 1;
  private slow = 0;
  private w = 1;
  private h = 1;
  /** Adaptive resolution, on unless the player fixes it. */
  dynamic = true;
  /** Still too slow at the lowest resolution: this level asks too much of the device. */
  exhausted = false;

  constructor(
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private quality: Quality,
  ) {
    this.renderer = new WebGLRenderer({ antialias: !quality.ao && !quality.bloom, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setClearColor(new Color(0x05070b));
    this.build();
  }

  private drop(): void {
    for (const p of this.composer?.passes ?? []) p.dispose();
    this.composer?.dispose();
    this.composer = null;
  }

  private build(): void {
    this.drop();
    this.lens = null;
    const q = this.quality;
    if (!q.bloom && !q.ao && !q.depthOfField) return;
    const target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: q.msaa, depthTexture: new DepthTexture(4, 4, UnsignedIntType) });
    const c = (this.composer = new EffectComposer(this.renderer, target));
    c.addPass(new RenderPass(this.scene, this.camera));
    if (q.ao || q.depthOfField || q.airSteps > 0) {
      const o = new OcclusionPass(this.camera);
      o.mat.uniforms.uAmount!.value = q.ao ? 1 : 0;
      c.addPass(o);
    }
    if (q.airSteps > 0) c.addPass(new AirPass(this.camera, q.airSteps));
    if (q.depthOfField) c.addPass((this.lens = new LensPass()));
    if (q.bloom) c.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.16, 0.55, 1.6));
    c.addPass(new OutputPass());
    if (q.msaa < 4) c.addPass(new SMAAPass());
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.scale = 1;
    this.slow = 0;
    this.exhausted = false;
    this.build();
    this.resize(this.w, this.h);
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    const pr = Math.min(window.devicePixelRatio, 2.5, Math.sqrt((this.quality.pixels * 1e6) / Math.max(1, w * h))) * this.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  get pixelHeight(): number {
    return this.renderer.domElement.height;
  }
  get resolutionScale(): number {
    return this.scale;
  }

  /** Drop resolution after sustained slow frames, recover slowly. */
  adapt(frameMs: number): void {
    if (!this.dynamic || frameMs >= 250) return;
    this.slow += frameMs > 18.5 ? 1 : frameMs < 13 ? -0.35 : -0.05;
    this.slow = Math.max(-240, this.slow);
    if (this.slow > 50 && this.scale > 0.6) this.rescale(this.scale - 0.1);
    else if (this.slow > 150) (this.exhausted = true), (this.slow = 0);
    else if (this.slow <= -240 && this.scale < 1) this.rescale(this.scale + 0.1);
  }
  private rescale(s: number): void {
    this.scale = Math.min(1, Math.max(0.6, s));
    this.slow = 0;
    this.resize(this.w, this.h);
  }

  render(focus: number, blur: number): void {
    if (!this.composer) return this.renderer.render(this.scene, this.camera);
    if (this.lens) {
      this.lens.enabled = blur > 0.001;
      this.lens.mat.uniforms.uFocus!.value = focus;
      this.lens.mat.uniforms.uStrength!.value = blur;
    }
    this.composer.render();
  }

  dispose(): void {
    this.drop();
    this.renderer.dispose();
  }
}
