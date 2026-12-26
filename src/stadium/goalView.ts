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
import type { GoalNet } from '../physics/net';

/** Goal frame plus every strand of the simulated net, drawn as camera-facing ribbons with a pixel-width floor. */
export class GoalView {
  readonly root = new Group();
  private readonly tex: DataTexture;
  private readonly data: Float32Array;
  private readonly mat: ShaderMaterial;
  private seen = -1;

  constructor(private readonly net: GoalNet) {
    const paint = new MeshPhysicalMaterial({ color: 0xf2f4f3, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2 });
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
    g.setAttribute('position', new Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0], 3));
    g.setIndex([0, 2, 1, 1, 2, 3]);
    g.setAttribute('aEnds', new InstancedBufferAttribute(Float32Array.from(net.cords), 2));
    g.instanceCount = net.cords.length / 2;
    this.mat = new ShaderMaterial({
      uniforms: { uPos: { value: this.tex }, uView: { value: new Vector2(1920, 1080) }, uLight: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec2 aEnds; uniform sampler2D uPos; uniform vec2 uView; varying float vA; varying float vS;
        vec3 at(float i){ return texelFetch(uPos,ivec2(int(mod(i,64.)),int(i/64.)),0).xyz; }
        void main(){
          vec4 a=viewMatrix*vec4(at(aEnds.x),1.); vec4 b=viewMatrix*vec4(at(aEnds.y),1.);
          vec4 p=mix(a,b,position.x);
          vec3 side=normalize(cross(b.xyz-a.xyz,p.xyz));
          // Thin cords never drop below about a pixel: they fade instead of flickering.
          float px=-p.z*2./(projectionMatrix[1][1]*uView.y);
          float r=${NET.cordRadius.toFixed(4)}; float want=max(r,px*0.55);
          vA=clamp(r/want,0.,1.);
          // Close to the lens the mesh would be bars across the picture; a real lens blurs it away.
          vA*=mix(0.22,1.,smoothstep(2.5,9.,-p.z)); vS=position.y;
          p.xyz+=side*position.y*want;
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uLight; varying float vA; varying float vS;
        void main(){ float s=sqrt(max(0.,1.-vS*vS)); gl_FragColor=vec4(vec3(0.80,0.83,0.82)*(0.45+0.55*s)*uLight,vA*0.88); }`,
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
