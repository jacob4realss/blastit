import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { environment } from '../rendering/environment';
import { canvas, fbm, grayTexture, normalTexture } from '../rendering/textures';
import { ClothFlag } from './flags';
import type { SeatList } from './crowd';

interface StandSpec {
  /** Centre of the front row at pitch level, outward direction and half-width. */
  origin: Vector3;
  out: Vector3;
  half: number;
  side: number;
}

const ROW = 0.82;
const TIERS = [
  { rows: 22, start: 0, base: 1.1, rise: 0.4 },
  { rows: 20, start: 20.5, base: 13.2, rise: 0.56 },
];

/** Original night arena: two-tier bowl, cantilever roof with light rigs, LED boards. */
export class Stadium {
  readonly root = new Group();
  readonly seats: SeatList = [];
  private readonly yaws: number[] = [];
  private seatMat!: MeshStandardMaterial;
  private chairs: InstancedMesh | null = null;
  private readonly flags: ClothFlag[] = [];
  private readonly boards: CanvasTexture[] = [];
  private readonly owned: { dispose(): void }[] = [];

  constructor(accents: [string, string]) {
    const stands: StandSpec[] = [
      { origin: new Vector3(0, 0, -8.5), out: new Vector3(0, 0, -1), half: 41, side: 0 },
      { origin: new Vector3(0, 0, 113.5), out: new Vector3(0, 0, 1), half: 41, side: 1 },
      { origin: new Vector3(-41, 0, 52), out: new Vector3(-1, 0, 0), half: 57, side: 0 },
      { origin: new Vector3(41, 0, 52), out: new Vector3(1, 0, 0), half: 57, side: 1 },
    ];
    const concrete = this.surface(new MeshStandardMaterial({ color: 0x3b3f45, roughness: 0.95 }), 0.55, 0.9, 0.35);
    const seat = this.surface(new MeshStandardMaterial({ color: 0x1a2c44, roughness: 0.62 }), 3.5, 0.25, 0.12);
    const dark = this.surface(new MeshStandardMaterial({ color: 0x14171b, roughness: 0.8, metalness: 0.2 }), 0.35, 0.5, 0.25);
    const metal = this.own(new MeshStandardMaterial({ color: 0x4a525a, roughness: 0.5, metalness: 0.7 }));
    const stairs: Matrix4[] = [];
    const bars: Matrix4[] = [];
    const box = this.own(new BoxGeometry(1, 1, 1));
    const steps: Matrix4[] = [];
    const rails: Matrix4[] = [];
    const slabs: Matrix4[] = [];
    const lamps: { p: Vector3; dir: Vector3 }[] = [];
    const q = new Quaternion();
    const place = (list: Matrix4[], s: StandSpec, d: number, y: number, along: number, sx: number, sy: number, sz: number, pitch = 0) => {
      q.setFromUnitVectors(new Vector3(0, 0, -1), s.out);
      if (s.out.z > 0.5) q.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
      const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch);
      const right = new Vector3(1, 0, 0).applyQuaternion(q);
      const p = s.origin.clone().addScaledVector(s.out, d).addScaledVector(right, along).setY(y);
      list.push(new Matrix4().compose(p, q.clone().multiply(tilt), new Vector3(sx, sy, sz)));
      return p;
    };
    for (const s of stands) {
      for (const t of TIERS) {
        for (let r = 0; r < t.rows; r++) {
          const y = t.base + r * t.rise;
          const d = t.start + r * ROW;
          // Rows wrap a little further out as they climb, closing the corners.
          const half = s.half + d * 0.72;
          place(steps, s, d + ROW / 2, y - 0.6, 0, half * 2, 1.2, ROW);
          place(rails, s, d + ROW * 0.93, y + 0.28, 0, half * 2, 0.5, 0.06);
          const right = new Vector3(1, 0, 0).applyQuaternion(q);
          // Two half-steps per row in each gangway, with a handrail up the middle.
          for (let g = -Math.floor(half / 14) * 14 - 7; g < half; g += 14) {
            if (Math.abs(g) > half - 0.6) continue;
            place(stairs, s, d + ROW * 0.3, y + t.rise * 0.28, g, 1.02, t.rise * 0.5, ROW * 0.5);
            if (r % 3 === 1) place(bars, s, d + ROW * 0.5, y + 0.45, g, 0.045, 0.95, 0.045);
            if (r % 3 === 1 && r + 3 < t.rows) place(bars, s, d + ROW * 2, y + 0.92 + t.rise * 1.5, g, 0.045, 0.045, ROW * 3.35, Math.atan2(t.rise, ROW));
          }
          for (let x = -half + 0.5; x < half; x += 0.56) {
            // Gangways every fourteen metres.
            if (Math.abs(((x + 700) % 14) - 7) < 0.55) continue;
            this.yaws.push(Math.atan2(-s.out.x, -s.out.z));
            const p = s.origin.clone().addScaledVector(s.out, d + ROW * 0.55).addScaledVector(right, x);
            this.seats.push({ x: p.x, y, z: p.z, side: s.side });
          }
        }
        place(slabs, s, t.start - 0.1, t.base - 0.35 + (t.start ? 0.2 : 0), 0, (s.half + t.start * 0.72) * 2, t.start ? 1.9 : 1.6, 0.25);
      }
      // Back wall, roof and its lighting beam.
      place(slabs, s, 39.5, 14, 0, (s.half + 28) * 2, 30, 0.6);
      place(slabs, s, 23, 28.6, 0, (s.half + 22) * 2, 0.7, 36, 0.05);
      place(slabs, s, 5.4, 27.3, 0, (s.half + 10) * 2, 1.4, 0.8);
      for (let x = -s.half; x <= s.half; x += 2.6) {
        const m: Matrix4[] = [];
        lamps.push({ p: place(m, s, 5.0, 27.1, x, 1, 1, 1), dir: s.out });
      }
    }
    const inst = (list: Matrix4[], m: Material, receive = true) => {
      const mesh = new InstancedMesh(box, m, list.length);
      list.forEach((mm, i) => mesh.setMatrixAt(i, mm));
      mesh.receiveShadow = receive;
      mesh.frustumCulled = false;
      this.root.add(mesh);
    };
    inst(steps, concrete, false);
    inst(rails, seat, false);
    inst(slabs, dark, false);
    inst(stairs, concrete, false);
    inst(bars, metal, false);
    this.seatMat = seat;

    // Floodlight lenses: small, very bright, and picked up by bloom and the reflection probe.
    const lens = this.own(new MeshBasicMaterial({ color: new Color(9, 9.4, 10) }));
    const lamp = new InstancedMesh(this.own(new BoxGeometry(1.5, 0.62, 0.1)), lens, lamps.length);
    const m4 = new Matrix4();
    lamps.forEach((l, i) => {
      const inward = l.dir.clone().negate().setY(-0.75).normalize();
      m4.lookAt(new Vector3(), inward.clone().negate(), new Vector3(0, 1, 0));
      m4.setPosition(l.p);
      lamp.setMatrixAt(i, m4);
    });
    lamp.frustumCulled = false;
    this.root.add(lamp);
    const glow = this.own(
      new CanvasTexture(
        canvas(128, 128, (g) => {
          const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
          r.addColorStop(0, 'rgba(235,242,255,0.85)');
          r.addColorStop(0.15, 'rgba(200,218,255,0.28)');
          r.addColorStop(1, 'rgba(160,190,255,0)');
          g.fillStyle = r;
          g.fillRect(0, 0, 128, 128);
        }),
      ),
    );
    const halo = this.own(new SpriteMaterial({ map: glow, blending: AdditiveBlending, depthWrite: false, opacity: 0.32 }));
    lamps.forEach((l, i) => {
      if (i % 4) return;
      const s = new Sprite(halo);
      s.position.copy(l.p);
      s.scale.setScalar(11);
      this.root.add(s);
    });

    this.buildBoards(accents);
    for (const s of [-1, 1])
      for (const z of [0, 105]) {
        const f = new ClothFlag(new Vector3(s * 34, 0, z), 0.5, 0.36, 1.55, [accents[0], accents[1]], -s);
        this.flags.push(f);
        this.root.add(f.root);
      }
    this.buildTouchline(accents);

    const sky = new Mesh(
      this.own(new SphereGeometry(320, 32, 16)),
      this.own(
        new ShaderMaterial({
          side: BackSide,
          depthWrite: false,
          uniforms: { uTime: environment.u.uTime, uCloud: environment.u.uCloud, uWind: environment.u.uWind, uFlash: environment.u.uFlash, uFlashFrom: environment.u.uFlashFrom },
          vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
          fragmentShader: /* glsl */ `
            varying vec3 vP; uniform float uTime,uCloud,uFlash; uniform vec2 uWind; uniform vec3 uFlashFrom;
            float h(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }
            float n(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
            float cloud(vec3 p){ float a=n(p)*0.5+n(p*2.1)*0.27+n(p*4.3)*0.15+n(p*8.9)*0.08; return smoothstep(0.62-0.34*uCloud,0.86-0.3*uCloud,a); }
            void main(){
              vec3 d=normalize(vP); float up=max(d.y,0.);
              vec3 c=mix(vec3(0.030,0.040,0.062),vec3(0.004,0.006,0.013),pow(up,0.5));
              vec3 cell=floor(d*210.); float star=step(0.9975,h(cell))*smoothstep(0.5,0.1,length(fract(d*210.)-0.5)); c+=star*0.5*up;
              if(d.y>0.02){
                // Six slices through a layer 45 m thick, lit from below by the ground and from above by lightning.
                float through=1.; vec3 sum=vec3(0.); vec3 drift=vec3(uWind.x,0.,uWind.y)*uTime*0.012+vec3(0.,uTime*0.006,0.);
                for(int i=0;i<6;i++){ float y=190.+float(i)*9.; vec3 p=d*(y/d.y); float fade=exp(-length(p.xz)*0.0011); float k=cloud(p*0.0105+drift)*0.42*fade; float low=1.-float(i)/6.;
                  float bolt=uFlash*exp(-distance(normalize(p),normalize(uFlashFrom))*2.6);
                  sum+=through*k*(vec3(0.050,0.056,0.068)*(0.35+0.9*low)+vec3(0.6,0.7,1.)*(bolt*0.9+uFlash*0.025)); through*=1.-k; }
                c=c*through+sum;
              }
              gl_FragColor=vec4(c+vec3(0.012,0.014,0.02)*uFlash,1.);
            }`,
        }),
      ),
    );
    sky.position.z = 50;
    this.root.add(sky);

    // Track surround between pitch and stands.
    const apron = new Mesh(this.own(new PlaneGeometry(260, 300)), this.own(new MeshStandardMaterial({ color: 0x171b1e, roughness: 0.9 })));
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(0, -0.02, 50);
    this.root.add(apron);
  }

  /** Dugouts for both benches and the way to the dressing rooms, along the far touchline. */
  private buildTouchline(accents: [string, string]): void {
    const box = this.own(new BoxGeometry(1, 1, 1));
    const frame = this.own(new MeshStandardMaterial({ color: 0x23282d, roughness: 0.5, metalness: 0.5 }));
    const shell = this.own(new MeshStandardMaterial({ color: 0xbfd3dd, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.28, depthWrite: false }));
    const dark = this.own(new MeshStandardMaterial({ color: 0x06080a, roughness: 1 }));
    const put = (m: Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, lean = 0) => {
      const b = new Mesh(box, m);
      b.position.set(x, y, z);
      b.scale.set(sx, sy, sz);
      b.rotation.z = lean;
      b.castShadow = m !== shell;
      this.root.add(b);
    };
    [40.5, 64.5].forEach((z, i) => {
      const seat = this.own(new MeshStandardMaterial({ color: new Color(accents[i]).multiplyScalar(0.55), roughness: 0.6 }));
      put(frame, -37.55, 1.02, z, 0.08, 2.04, 9.2);
      put(shell, -36.95, 2.03, z, 1.35, 0.05, 9.2, -0.09);
      put(shell, -36.95, 1.05, z - 4.6, 1.2, 1.9, 0.05);
      put(shell, -36.95, 1.05, z + 4.6, 1.2, 1.9, 0.05);
      put(frame, -36.95, 0.05, z, 1.3, 0.1, 9.2);
      for (let k = 0; k < 8; k++) {
        const at = z - 3.85 + k * 1.1;
        put(seat, -37.2, 0.42, at, 0.5, 0.12, 0.62);
        put(seat, -37.45, 0.8, at, 0.12, 0.75, 0.62);
        this.yaws.push(Math.PI / 2);
        this.seats.push({ x: -37.05, y: 0.08, z: at, side: i as 0 | 1 });
      }
    });
    put(dark, -40.2, 1.25, 52.5, 1.9, 2.5, 4);
    put(frame, -40.1, 2.6, 52.5, 2.2, 0.16, 4.5);
    for (const s of [-1, 1]) put(frame, -40.1, 1.3, 52.5 + s * 2.15, 2.2, 2.6, 0.18);
  }

  /** Seats that stayed empty are real chairs. */
  setEmpty(empty: SeatList): void {
    this.chairs?.removeFromParent();
    this.chairs?.dispose();
    if (!this.chairGeo) {
      const pan = new BoxGeometry(0.44, 0.05, 0.4);
      pan.translate(0, 0.42, 0.02);
      const back = new BoxGeometry(0.44, 0.44, 0.05);
      back.rotateX(-0.16);
      back.translate(0, 0.66, -0.2);
      const leg = new BoxGeometry(0.06, 0.42, 0.26);
      leg.translate(0, 0.2, -0.05);
      this.chairGeo = this.own(mergeGeometries([pan, back, leg])!);
    }
    const index = new Map(this.seats.map((s, i) => [s, i]));
    const m = new Matrix4();
    this.chairs = new InstancedMesh(this.chairGeo, this.seatMat, empty.length);
    empty.forEach((s, i) => this.chairs!.setMatrixAt(i, m.makeRotationY(this.yaws[index.get(s)!]!).setPosition(s.x, s.y, s.z)));
    this.chairs.frustumCulled = false;
    this.root.add(this.chairs);
  }
  private chairGeo: BufferGeometry | null = null;

  /** Fine relief and staining laid over a plain material by world position, so nothing needs its own UVs. */
  private surface(m: MeshStandardMaterial, tiles: number, relief: number, stain: number): MeshStandardMaterial {
    this.grain ??= this.own(normalTexture(256, fbm(256, 24, 4, 61), 3));
    this.patches ??= this.own(grayTexture(256, fbm(256, 6, 5, 17)));
    m.customProgramCacheKey = () => `surface-${tiles}-${relief}-${stain}`;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uGrain: { value: this.grain }, uPatch: { value: this.patches }, uWet: environment.u.uWet });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n{ vec4 w=vec4(transformed,1.);\n#ifdef USE_INSTANCING\nw=instanceMatrix*w;\n#endif\nvW=(modelMatrix*w).xyz; }');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D uGrain,uPatch; uniform float uWet;')
        .replace('#include <color_fragment>', `#include <color_fragment>\nvec3 fw=abs(normalize(cross(dFdx(vW),dFdy(vW)))); vec2 wuv=fw.y>0.6?vW.xz:(fw.x>fw.z?vW.zy:vW.xy); float patchy=texture2D(uPatch,wuv*0.09).r; diffuseColor.rgb*=1.-${stain.toFixed(2)}*smoothstep(0.35,0.75,patchy)*2.; diffuseColor.rgb*=1.-0.3*uWet;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,0.3,uWet*(0.35+0.4*patchy));')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n{ vec3 g=texture2D(uGrain,wuv*${tiles.toFixed(2)}).xyz*2.-1.; float near=1.-smoothstep(18.,60.,length(vViewPosition)); vec3 k=fw.y>0.6?vec3(g.x,0.,g.y):(fw.x>fw.z?vec3(0.,g.y,g.x):vec3(g.xy,0.)); normal=normalize(normal+(viewMatrix*vec4(k,0.)).xyz*${relief.toFixed(2)}*near); }`);
    };
    return this.own(m);
  }
  private grain: Texture | null = null;
  private patches: Texture | null = null;

  private own<T extends { dispose(): void }>(x: T): T {
    this.owned.push(x);
    return x;
  }

  /** Perimeter LED boards with invented sponsors. */
  private buildBoards(accents: [string, string]): void {
    const names: [string, string, string][] = [
      ['KESTREL AIR', '#06203a', '#ffffff'],
      ['NORDHAVN BANK', '#e9e4d6', '#1a1a1a'],
      ['voltra', accents[0], '#04121c'],
      ['PELAGO COFFEE', '#3a1810', '#ffd9b0'],
      ['OSTARA TYRES', '#101214', '#ffd23c'],
      ['lumenfold', accents[1], '#fff4ec'],
    ];
    const art = canvas(4096, 128, (g, w, h) => {
      const cw = w / names.length;
      names.forEach(([n, bg, fg], i) => {
        g.fillStyle = bg;
        g.fillRect(i * cw, 0, cw + 1, h);
        g.fillStyle = fg;
        g.font = `${i % 2 ? 700 : 800} 78px "Helvetica Neue", Arial, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(n, (i + 0.5) * cw, h * 0.54);
      });
    });
    const board = (len: number, x: number, z: number, yaw: number, repeat: number) => {
      const t = this.own(new CanvasTexture(art));
      t.colorSpace = SRGBColorSpace;
      t.wrapS = RepeatWrapping;
      t.repeat.x = repeat;
      t.anisotropy = 8;
      this.boards.push(t);
      const m = new Mesh(this.own(new PlaneGeometry(len, 0.95)), this.own(new MeshBasicMaterial({ map: t, color: new Color(0.8, 0.8, 0.8) })));
      m.position.set(x, 0.52, z);
      m.rotation.y = yaw;
      this.root.add(m);
      const back = new Mesh(this.own(new BoxGeometry(len, 1.02, 0.14)), this.own(new MeshStandardMaterial({ color: 0x101214, roughness: 0.7 })));
      back.position.set(x - Math.sin(yaw) * 0.09, 0.51, z - Math.cos(yaw) * 0.09);
      back.rotation.y = yaw;
      this.root.add(back);
    };
    board(72, 0, -5.4, 0, 2.3);
    board(72, 0, 110, Math.PI, 2.3);
    board(108, -38.5, 52.5, Math.PI / 2, 3.4);
    board(108, 38.5, 52.5, -Math.PI / 2, 3.4);
  }

  update(time: number, dt: number): void {
    for (const f of this.flags) f.update(dt, environment.wind);
    // Boards hold still, then slide on: constant crawling is distracting behind a penalty.
    const cycle = time / 9;
    const step = Math.floor(cycle) + Math.min(1, Math.max(0, ((cycle % 1) - 0.88) / 0.12)) ** 2;
    for (const b of this.boards) b.offset.x = step / 6;
  }

  dispose(): void {
    this.owned.forEach((o) => o.dispose());
    this.flags.forEach((f) => f.dispose());
    this.chairs?.dispose();
    this.root.removeFromParent();
  }
}
