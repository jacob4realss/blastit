import { Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { COMPOSURE, GOAL } from '../core/config';
import { calculateColor, calculateRadius, type ComposureRing } from '../gameplay/composureRing';
import { lerp } from '../utils/math';

/**
 * Draws the composure ring flat on the grass around the ball. One quad and one material for the life of the
 * stage; only uniforms change. The ball is opaque and drawn first, so depth keeps it in front.
 */
export class ComposureRingView {
  private readonly rgb: [number, number, number] = [0, 0, 0];
  private readonly mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uRadius: { value: 0.5 }, uWidth: { value: 0.03 }, uColor: { value: new Vector3() }, uAlpha: { value: 0 }, uLight: { value: 1 }, uFlash: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main(){ vP=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP; uniform float uRadius,uWidth,uAlpha,uLight,uFlash; uniform vec3 uColor;
      void main(){
        float r=length(vP); float aa=max(fwidth(r),0.0015); float h=uWidth*0.5;
        // Never thinner than a pixel and a half on screen, whatever the distance.
        h=max(h,aa*0.75);
        float d=abs(r-uRadius);
        float line=1.-smoothstep(h-aa*0.5,h+aa,d);
        float fill=(1.-smoothstep(uRadius-aa,uRadius,r))*mix(0.1,0.3,smoothstep(0.,uRadius,r));
        float halo=exp(-max(0.,r-uRadius-h)/0.035)*step(uRadius,r)*0.32;
        // A dark hem keeps the border readable on bright grass and white paint.
        float hem=(1.-smoothstep(h,h+0.018+aa,d))*0.4;
        float a=max(line,max(fill+uFlash*0.25*step(r,uRadius),halo));
        vec3 c=mix(uColor,vec3(1.),line*0.35*uFlash)*uLight;
        float body=clamp(a,0.,1.); float alpha=body+(1.-body)*hem;
        gl_FragColor=vec4(c*body/max(alpha,1e-4),alpha*uAlpha*(1.-smoothstep(0.86,0.95,r)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  readonly mesh = new Mesh(new PlaneGeometry(2, 2), this.mat);

  constructor() {
    this.mesh.name = 'composure-ring';
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(0, COMPOSURE.height, GOAL.spotZ);
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  /** `ahead` is the part of a tick between the simulation and this frame. Null hides the ring. */
  update(ring: ComposureRing | null, ahead: number): void {
    const alpha = ring?.opacity ?? 0;
    this.mesh.visible = alpha > 0.002;
    if (!ring || !this.mesh.visible) return;
    const u = this.mat.uniforms;
    const size = ring.size(ahead);
    const [r, g, b] = calculateColor(size, this.rgb);
    // Shader colours are linear.
    u.uColor!.value.set(r ** 2.2, g ** 2.2, b ** 2.2);
    u.uRadius!.value = calculateRadius(size) * (1 + 0.05 * ring.pulse);
    u.uWidth!.value = lerp(COMPOSURE.thickness[0], COMPOSURE.thickness[1], size);
    u.uAlpha!.value = alpha;
    u.uLight!.value = 0.95 + 0.2 * Math.max(0, 1 - size / COMPOSURE.grades.good) + 0.35 * ring.glow;
    u.uFlash!.value = ring.pulse * (ring.captured !== null && ring.captured.grade === 'perfect' ? 1 : 0.45);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
