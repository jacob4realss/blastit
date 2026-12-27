import {
  CylinderGeometry,
  DataTexture,
  Float32BufferAttribute,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import { GOAL, NET } from '../core/config';
import { dress } from '../characters/materials';
import type { GoalNet } from '../physics/net';

const SEGMENTS = 4;

/** For every cord its two knots and the next knot beyond each, found by following the straightest neighbour. */
function curves(net: GoalNet): Float32Array {
  const { cords, rest } = net;
  const next: number[][] = Array.from({ length: net.count }, () => []);
  for (let i = 0; i < cords.length; i += 2) {
    next[cords[i]!]!.push(cords[i + 1]!);
    next[cords[i + 1]!]!.push(cords[i]!);
  }
  const p = (n: number) => new Vector3().fromArray(rest, n * 3);
  const beyond = (from: number, at: number) => {
    const d = p(at).sub(p(from)).normalize();
    let best = at;
    let k = 0.75;
    for (const n of next[at]!) {
      const c = p(n).sub(p(at)).normalize().dot(d);
      if (n !== from && c > k) (k = c), (best = n);
    }
    return best;
  };
  const out = new Float32Array(cords.length * 2);
  for (let i = 0; i < cords.length; i += 2) out.set([beyond(cords[i + 1]!, cords[i]!), cords[i]!, cords[i + 1]!, beyond(cords[i]!, cords[i + 1]!)], i * 2);
  return out;
}

/** Goal frame plus every strand of the simulated net, drawn as camera-facing ribbons with a pixel-width floor. */
export class GoalView {
  readonly root = new Group();
  private readonly tex: DataTexture;
  private readonly data: Float32Array;
  private readonly mat: ShaderMaterial;
  private seen = -1;

  constructor(private readonly net: GoalNet) {
    const paint = dress(new MeshPhysicalMaterial({ color: 0xeef1ef, roughness: 0.32, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.22 }), { surface: 'post' });
    const steel = new MeshStandardMaterial({ color: 0x9aa0a3, roughness: 0.45, metalness: 0.6 });
    const r = GOAL.postRadius;
    const px = GOAL.width / 2 + r;
    const tube = (a: Vector3, b: Vector3, rad: number, m: MeshStandardMaterial) => {
      const mesh = new Mesh(new CylinderGeometry(rad, rad, a.distanceTo(b), 24), m);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
      mesh.castShadow = mesh.receiveShadow = true;
      this.root.add(mesh);
    };
    for (const s of [-1, 1]) {
      tube(new Vector3(s * px, 0, r), new Vector3(s * px, GOAL.height + r, r), r, paint);
      const joint = new Mesh(new SphereGeometry(r, 24, 16), paint);
      joint.position.set(s * px, GOAL.height + r, r);
      this.root.add(joint);
      // Free-standing net poles behind the goal with tension ropes.
      const back = new Vector3(s * (px + 0.12), 0, -GOAL.netDepthTop - 0.75);
      tube(back, back.clone().setY(GOAL.height), 0.03, steel);
      tube(back.clone().setY(GOAL.height), new Vector3((s * GOAL.width) / 2, GOAL.height, -GOAL.netDepthTop), 0.006, steel);
      tube(new Vector3((s * GOAL.width) / 2, 0.015, 0), new Vector3((s * GOAL.width) / 2, 0.015, -GOAL.netDepthBottom), 0.014, steel);
    }
    tube(new Vector3(-px, GOAL.height + r, r), new Vector3(px, GOAL.height + r, r), r, paint);
    tube(new Vector3(-GOAL.width / 2, 0.015, -GOAL.netDepthBottom), new Vector3(GOAL.width / 2, 0.015, -GOAL.netDepthBottom), 0.014, steel);

    const w = 64;
    const h = Math.ceil(net.count / w);
    this.data = new Float32Array(w * h * 4);
    this.tex = new DataTexture(this.data, w, h, RGBAFormat, FloatType);
    this.tex.minFilter = this.tex.magFilter = NearestFilter;
    const g = new InstancedBufferGeometry();
    // Each simulated cord is drawn as four pieces of a curve through its neighbours, so the coarse grid that
    // is cheap to simulate drives a smooth net.
    const strip: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      strip.push(i / SEGMENTS, -1, 0, i / SEGMENTS, 1, 0);
      if (i < SEGMENTS) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    g.setAttribute('position', new Float32BufferAttribute(strip, 3));
    g.setIndex(index);
    g.setAttribute('aEnds', new InstancedBufferAttribute(curves(net), 4));
    g.instanceCount = net.cords.length / 2;
    this.mat = new ShaderMaterial({
      uniforms: { uPos: { value: this.tex }, uView: { value: new Vector2(1920, 1080) }, uLight: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 aEnds; uniform sampler2D uPos; uniform vec2 uView; varying float vA; varying float vS; varying float vL; varying float vF;
        vec3 at(float i){ return texelFetch(uPos,ivec2(int(mod(i,64.)),int(i/64.)),0).xyz; }
        void main(){
          vec3 p0=at(aEnds.x),p1=at(aEnds.y),p2=at(aEnds.z),p3=at(aEnds.w); float t=position.x;
          vec3 m1=(p2-p0)*0.5, m2=(p3-p1)*0.5; float t2=t*t,t3=t2*t;
          vec3 w=(2.*t3-3.*t2+1.)*p1+(t3-2.*t2+t)*m1+(3.*t2-2.*t3)*p2+(t3-t2)*m2;
          vec3 tan_=(6.*t2-6.*t)*p1+(3.*t2-4.*t+1.)*m1+(6.*t-6.*t2)*p2+(3.*t2-2.*t)*m2;
          vec4 p=viewMatrix*vec4(w,1.); vec3 along=normalize((viewMatrix*vec4(tan_,0.)).xyz);
          vec3 side=normalize(cross(along,p.xyz));
          // Kajiya-Kay: nylon shines across the strand, not along it.
          vec3 L=normalize((viewMatrix*vec4(-0.4,0.8,0.45,0.)).xyz); float tl=dot(along,L), tv=dot(along,normalize(-p.xyz)); vF=pow(max(0.,sqrt(1.-tl*tl)*sqrt(1.-tv*tv)-tl*tv),24.)*0.55; vL=t;
          // Thin cords never drop below about a pixel: they fade instead of flickering.
          float px=-p.z*2./(projectionMatrix[1][1]*uView.y);
          float r=${NET.cordRadius.toFixed(4)}; r*=1.+0.9*exp(-min(t,1.-t)*22.); float want=max(r,px*0.55);
          vA=clamp(r/want,0.,1.);
          // Close to the lens the mesh would be bars across the picture; a real lens blurs it away.
          vA*=mix(0.22,1.,smoothstep(2.5,9.,-p.z)); vS=position.y;
          p.xyz+=side*position.y*want;
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uLight; varying float vA; varying float vS; varying float vL; varying float vF;
        void main(){ float s=sqrt(max(0.,1.-vS*vS)); float ply=0.5+0.5*sin((vL*26.+vS*1.3)*6.283); ply=mix(ply,0.5,clamp(fwidth(vL)*30.,0.,1.));
          gl_FragColor=vec4((vec3(0.80,0.83,0.82)*(0.42+0.5*s)*(0.86+0.28*ply)+vF)*uLight,vA*0.88); }`,
      transparent: true,
      depthWrite: false,
    });
    const strands = new Mesh(g, this.mat);
    strands.frustumCulled = false;
    strands.renderOrder = 3;
    this.root.add(strands);
  }

  setViewport(w: number, h: number): void {
    (this.mat.uniforms.uView!.value as Vector2).set(w, h);
  }

  /** Copy knots to the GPU. `override` lets the replay show recorded net shapes. */
  update(override?: Float32Array | null): void {
    if (!override && this.seen === this.net.version) return;
    this.seen = override ? -1 : this.net.version;
    const p = override ?? this.net.pos;
    for (let i = 0, j = 0; j < p.length; i += 4, j += 3) {
      this.data[i] = p[j]!;
      this.data[i + 1] = p[j + 1]!;
      this.data[i + 2] = p[j + 2]!;
    }
    this.tex.needsUpdate = true;
  }
}
