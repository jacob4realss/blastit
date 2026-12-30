import { Bone, BufferAttribute, BufferGeometry, CanvasTexture, Color, DetachedBindMode, Matrix4, MeshStandardMaterial, Skeleton, SkinnedMesh, SRGBColorSpace, type Texture } from 'three';
import { assetUrl } from '../core/assets';
import type { KitColors, PlayerProfile, Team } from '../gameplay/teams';
import { canvas } from '../rendering/textures';
import { bootsTexture, jerseyTexture, shortsTexture, socksTexture } from './kit';
import type { Rig } from './rig';

/** Where each part sits on a player's one texture: u, v, width, height. Written into the models by tools/assets/build_lods.mjs. */
const SHEET = { jersey: [0, 0, 1, 0.5], shorts: [0, 0.5, 0.5, 0.25], skin: [0.5, 0.5, 0.5, 0.5], socks: [0, 0.75, 0.125, 0.25], boots: [0.125, 0.75, 0.125, 0.25], hair: [0.25, 0.75, 0.125, 0.25], eyes: [0.375, 0.75, 0.125, 0.125], gloves: [0.375, 0.875, 0.0625, 0.125], brows: [0.4375, 0.875, 0.0625, 0.125] } as const;
type Part = keyof typeof SHEET;
type Body = PlayerProfile['body'];
const HAIR: Record<Body, [hair: string, brows: string]> = { striker_a: ['hair_short02', 'eyebrow010'], striker_b: ['hair_short04', 'eyebrow002'], keeper_a: ['hair_short01', 'eyebrow002'], keeper_b: ['hair_short04', 'eyebrow010'] };
const HAIR_COLOURS = ['#1b1512', '#2c1d14', '#4a2f1c', '#7a5530', '#b08a52'];

export interface BodyShape {
  /** Near and far. */
  levels: [BufferGeometry, BufferGeometry];
  jerseyBox: [number, number, number];
  /** Crown of the head, metres. */
  top: number;
}

const shapes = new Map<Body, Promise<BodyShape>>();
/** Geometry shared by everyone built like this. */
export function bodyShape(body: Body): Promise<BodyShape> {
  let s = shapes.get(body);
  if (!s) shapes.set(body, (s = loadShape(body)));
  return s;
}
async function loadShape(body: Body): Promise<BodyShape> {
  const buf = await (await fetch(assetUrl(`${body}_lod.glb`))).arrayBuffer();
  // A GLB: 12 bytes of header, the JSON chunk, then the binary one.
  const n = new DataView(buf).getUint32(12, true);
  type Run = [at: number, length: number];
  const { extras: head } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))) as { extras: { extras: { jerseyBox: [number, number, number] }; levels: Record<'position' | 'normal' | 'uv' | 'joints' | 'weights' | 'index', Run>[] } };
  const at = 28 + n;
  let top = 0;
  const levels = head.levels.map((l) => {
    const g = new BufferGeometry();
    const raw = new Int16Array(buf, at + l.position[0], l.position[1]);
    const pos = Float32Array.from(raw, (v) => (v / 32767) * 2);
    for (let i = 1; i < pos.length; i += 3) top = Math.max(top, pos[i]!);
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(new Int8Array(buf, at + l.normal[0], l.normal[1]), 3, true));
    g.setAttribute('uv', new BufferAttribute(new Uint16Array(buf, at + l.uv[0], l.uv[1]), 2, true));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint8Array(buf, at + l.joints[0], l.joints[1]), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Uint8Array(buf, at + l.weights[0], l.weights[1]), 4, true));
    g.setIndex(new BufferAttribute(new Uint16Array(buf, at + l.index[0], l.index[1]), 1));
    return g;
  }) as [BufferGeometry, BufferGeometry];
  return { levels, jerseyBox: head.extras.jerseyBox, top };
}

const images = new Map<string, Promise<ImageBitmap | HTMLImageElement>>();
const image = (file: string) => {
  let p = images.get(file);
  if (!p) images.set(file, (p = (async () => {
    const i = new Image();
    i.src = assetUrl(`${file}.webp`);
    await i.decode();
    return i;
  })()));
  return p;
};

export interface Look {
  body: Body;
  /** 0 pale to 1 dark. */
  skin: number;
  hairColour: number;
  /** Cropped to nothing. */
  shaved: boolean;
  boots: string;
  gloves: string | null;
  name: string;
  number: number;
}

/** Everything one player wears, painted onto a single sheet so the whole body is one draw. */
async function paint(team: Team, kit: KitColors, look: Look, box: [number, number, number], size: number): Promise<CanvasTexture> {
  const [hairFile, browFile] = HAIR[look.body];
  const [pale, dark, hair, brows, eye] = await Promise.all([image(look.body.startsWith('keeper') ? 'keeper_a_skin' : 'striker_a_skin'), image('striker_b_skin'), image(hairFile), image(browFile), image('eye')]);
  const wear: KitColors = { ...kit, boots: look.boots, bootsAccent: look.boots === kit.bootsAccent ? '#ffffff' : kit.bootsAccent };
  const c = canvas(size, size, (g) => {
    const put = (part: Part, src: CanvasImageSource, alpha = 1) => {
      const [x, y, w, h] = SHEET[part];
      g.globalAlpha = alpha;
      g.drawImage(src, x * size, y * size, w * size, h * size);
      g.globalAlpha = 1;
    };
    const sheets = [jerseyTexture(team, kit, look.name, look.number, box), shortsTexture(kit, look.number), socksTexture(kit), bootsTexture(wear)];
    (['jersey', 'shorts', 'socks', 'boots'] as const).forEach((p, i) => put(p, sheets[i]!.image as HTMLCanvasElement));
    sheets.forEach((t) => t.dispose());
    put('skin', pale);
    put('skin', dark, look.skin);
    put('eyes', eye);
    const [gx, gy, gw, gh] = SHEET.gloves;
    g.fillStyle = look.gloves ?? '#dfe3dc';
    g.fillRect(gx * size, gy * size, gw * size, gh * size);
    // Strands keep their light and shade and take this player's colour.
    const tint = new Color(HAIR_COLOURS[look.hairColour] ?? HAIR_COLOURS[0]);
    const rgb = [tint.r, tint.g, tint.b].map((v) => Math.round(255 * v ** (1 / 2.2)));
    const strands = (part: Part, src: CanvasImageSource, visible: boolean) => {
      const [x, y, w, h] = SHEET[part].map((v) => Math.round(v * size)) as [number, number, number, number];
      g.clearRect(x, y, w, h);
      if (!visible) return;
      g.drawImage(src, x, y, w, h);
      const d = g.getImageData(x, y, w, h);
      let sum = 0;
      let n = 0;
      for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3]! > 100) (sum += d.data[i]! + d.data[i + 1]! + d.data[i + 2]!), n++;
      const mean = Math.max(6, sum / Math.max(1, n) / 3);
      for (let i = 0; i < d.data.length; i += 4) {
        const l = Math.min(1.9, 0.45 + (0.55 * (d.data[i]! + d.data[i + 1]! + d.data[i + 2]!)) / 3 / mean);
        for (let k = 0; k < 3; k++) d.data[i + k] = Math.min(255, rgb[k]! * l);
      }
      g.putImageData(d, x, y);
    };
    strands('hair', hair, !look.shaved);
    strands('brows', brows, true);
  });
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 4;
  return t;
}

/** Bone matrices written straight from a solved Rig: no scene graph below the player. */
class RigSkeleton extends Skeleton {
  constructor(count: number) {
    super(Array.from({ length: count }, () => still), Array.from({ length: count }, () => identity));
  }
  override update(): void {
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}
const still = new Bone();
const identity = new Matrix4();

/** One of the twenty-three people on the pitch, seen from match distance. */
export class Figure {
  readonly mesh: SkinnedMesh<BufferGeometry, MeshStandardMaterial>;
  private readonly skeleton: RigSkeleton;
  private readonly girth: Float32Array;

  private constructor(
    private readonly shape: BodyShape,
    private readonly map: Texture,
    readonly scale: number,
    names: readonly string[],
    build: number,
  ) {
    const m = new MeshStandardMaterial({ map, roughness: 0.72, metalness: 0, alphaTest: 0.35, envMapIntensity: 0.8 });
    this.mesh = new SkinnedMesh(shape.levels[1], m);
    this.skeleton = new RigSkeleton(names.length);
    this.mesh.bindMode = DetachedBindMode;
    this.mesh.bind(this.skeleton, new Matrix4());
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.scale.setScalar(scale);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
    // Heavier players are broader in trunk and limb, not simply larger.
    this.girth = Float32Array.from(names, (n) => (/head|neck|eye|hand|finger|foot|toe/.test(n) ? 1 : build));
  }

  static async create(rigNames: readonly string[], team: Team, kit: KitColors, look: Look, height: number, build: number, size: number): Promise<Figure> {
    const shape = await bodyShape(look.body);
    return new Figure(shape, await paint(team, kit, look, shape.jerseyBox, size), height / shape.top, rigNames, build);
  }

  set near(v: boolean) {
    const g = this.shape.levels[v ? 0 : 1];
    if (this.mesh.geometry !== g) this.mesh.geometry = g;
  }

  pose(rig: Rig): void {
    const out = this.skeleton.boneMatrices!;
    for (let i = 0; i < rig.local.length; i++) {
      const { x, y, z, w } = rig.world[i]!;
      const p = rig.pos[i]!;
      const r = rig.restPos[i]!;
      const s = this.girth[i]!;
      const o = i * 16;
      const m0 = (1 - 2 * (y * y + z * z)) * s;
      const m1 = 2 * (x * y + z * w) * s;
      const m2 = 2 * (x * z - y * w) * s;
      const m4 = 2 * (x * y - z * w);
      const m5 = 1 - 2 * (x * x + z * z);
      const m6 = 2 * (y * z + x * w);
      const m8 = 2 * (x * z + y * w) * s;
      const m9 = 2 * (y * z - x * w) * s;
      const m10 = (1 - 2 * (x * x + y * y)) * s;
      out[o] = m0;
      out[o + 1] = m1;
      out[o + 2] = m2;
      out[o + 3] = 0;
      out[o + 4] = m4;
      out[o + 5] = m5;
      out[o + 6] = m6;
      out[o + 7] = 0;
      out[o + 8] = m8;
      out[o + 9] = m9;
      out[o + 10] = m10;
      out[o + 11] = 0;
      out[o + 12] = p.x - (m0 * r.x + m4 * r.y + m8 * r.z);
      out[o + 13] = p.y - (m1 * r.x + m5 * r.y + m9 * r.z);
      out[o + 14] = p.z - (m2 * r.x + m6 * r.y + m10 * r.z);
      out[o + 15] = 1;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.map.dispose();
    this.skeleton.dispose();
  }
}
