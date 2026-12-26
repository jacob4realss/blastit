import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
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
  Vector3,
} from 'three';
import { canvas } from '../rendering/textures';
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
  private readonly boards: CanvasTexture[] = [];
  private readonly owned: { dispose(): void }[] = [];

  constructor(accents: [string, string]) {
    const stands: StandSpec[] = [
      { origin: new Vector3(0, 0, -8.5), out: new Vector3(0, 0, -1), half: 41, side: 0 },
      { origin: new Vector3(0, 0, 113.5), out: new Vector3(0, 0, 1), half: 41, side: 1 },
      { origin: new Vector3(-41, 0, 52), out: new Vector3(-1, 0, 0), half: 57, side: 0 },
      { origin: new Vector3(41, 0, 52), out: new Vector3(1, 0, 0), half: 57, side: 1 },
    ];
    const concrete = this.own(new MeshStandardMaterial({ color: 0x35393f, roughness: 0.95 }));
    const seat = this.own(new MeshStandardMaterial({ color: 0x1a2c44, roughness: 0.7 }));
    const dark = this.own(new MeshStandardMaterial({ color: 0x14171b, roughness: 0.8, metalness: 0.2 }));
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
          for (let x = -half + 0.5; x < half; x += 0.56) {
            // Gangways every fourteen metres.
            if (Math.abs(((x + 700) % 14) - 7) < 0.55) continue;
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

    const sky = new Mesh(
      this.own(new SphereGeometry(320, 32, 16)),
      this.own(
        new ShaderMaterial({
          side: BackSide,
          depthWrite: false,
          vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
          fragmentShader: 'varying vec3 vP; void main(){ float h=clamp(normalize(vP).y,0.,1.); gl_FragColor=vec4(mix(vec3(0.030,0.040,0.062),vec3(0.004,0.006,0.013),pow(h,0.5)),1.); }',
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

  update(time: number): void {
    // Boards hold still, then slide on: constant crawling is distracting behind a penalty.
    const cycle = time / 9;
    const step = Math.floor(cycle) + Math.min(1, Math.max(0, ((cycle % 1) - 0.88) / 0.12)) ** 2;
    for (const b of this.boards) b.offset.x = step / 6;
  }

  dispose(): void {
    this.owned.forEach((o) => o.dispose());
    this.root.removeFromParent();
  }
}
