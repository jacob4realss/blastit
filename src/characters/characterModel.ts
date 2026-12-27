import { assetUrl } from '../core/assets';
import {
  type Bone,
  BufferAttribute,
  Color,
  DoubleSide,
  Group,
  type Material,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Quaternion,
  Skeleton,
  type SkinnedMesh,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector2,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PlayerProfile, Team } from '../gameplay/teams';
import { environment } from '../rendering/environment';
import { Cloth, type PanelSpec } from './cloth';
import { bootsRelief, bootsTexture, jerseyRelief, jerseyTexture, shortsRelief, shortsTexture, socksTexture } from './kit';
import { details, dress, fabric, printMap, reliefMap } from './materials';
import { addStuds } from './studs';

const textures = new Map<string, Promise<Texture>>();
function load(file: string): Promise<Texture> {
  let p = textures.get(file);
  if (!p) {
    p = new TextureLoader().loadAsync(assetUrl(file)).then((t) => {
      t.colorSpace = SRGBColorSpace;
      t.flipY = false;
      t.anisotropy = 8;
      return t;
    });
    textures.set(file, p);
  }
  return p;
}

const HAIR: Record<PlayerProfile['body'], { hair: string; brows: string }> = {
  striker_a: { hair: 'short02', brows: 'eyebrow010' },
  striker_b: { hair: 'short04', brows: 'eyebrow010' },
  keeper_a: { hair: 'short01', brows: 'eyebrow002' },
  keeper_b: { hair: 'short04', brows: 'eyebrow010' },
};

/** The visible, skinned character. It owns no behaviour: something else writes bone rotations into it. */
export class CharacterModel {
  readonly root = new Group();
  readonly bones: Bone[] = [];
  /** 0 fresh, 1 late in a long shootout. */
  readonly sweat = { value: 0.35 };
  private readonly garments: Cloth[] = [];
  private readonly last = new Vector3Value();
  private readonly owned: { dispose(): void }[] = [];
  private studs: { dispose(): void } | null = null;
  private constructor(readonly profile: PlayerProfile) {}

  private boneName(part: string, side: 'L' | 'R'): string {
    const b = this.bones.find((x) => x.name.toLowerCase().includes(part) && (x.name.endsWith(side) || x.name.startsWith(`${side}_`)));
    if (!b) throw new Error(`no bone ${part} ${side}`);
    return b.name;
  }
  private hang(mesh: SkinnedMesh, panels: PanelSpec[]): Cloth {
    const c = new Cloth(mesh, panels);
    this.garments.push(c);
    return c;
  }

  /** Let shirt and shorts catch up with the body. */
  updateCloth(dt: number): void {
    if (dt < 0 || this.last.jumped(this.bones[0]!.position)) this.garments.forEach((g) => g.reset());
    this.root.updateMatrixWorld(true);
    this.garments.forEach((g) => g.update(Math.max(0, dt), environment.wind));
  }

  static async create(team: Team, profile: PlayerProfile): Promise<CharacterModel> {
    const isKeeper = profile.body.startsWith('keeper');
    const kit = isKeeper ? team.keeperKit : team.kit;
    const look = HAIR[profile.body];
    const [gltf, skin, hair, brows, lashes, eye] = await Promise.all([
      new GLTFLoader().loadAsync(assetUrl(`${profile.body}.glb`)),
      load(`${profile.body}_skin.webp`),
      load(`hair_${look.hair}.webp`),
      load(`${look.brows}.webp`),
      load('lashes.webp'),
      load('eye.webp'),
    ]);
    const m = new CharacterModel(profile);
    const extras = (gltf.asset as { extras?: { jerseyBox: [number, number, number]; hairTint: [number, number, number] } }).extras!;
    const d = details();
    const owned = m.owned;
    const own = <T extends Texture>(t: T): T => (owned.push(t), t);
    const tint = new Color(...extras.hairTint);
    const mats: Record<string, (mesh: SkinnedMesh) => Material> = {
      skin: () =>
        dress(new MeshPhysicalMaterial({ map: skin, roughness: 0.55, normalMap: d.pores, normalScale: scale(0.1), specularIntensity: 0.7, clearcoat: 0.05, clearcoatRoughness: 0.35, sheen: 0.25, sheenColor: new Color(0.5, 0.2, 0.13), sheenRoughness: 0.6 }), { surface: 'skin', detail: d.pores, repeat: [30, 30], depth: 0.32, sweat: m.sweat }),
      eyes: () => new MeshPhysicalMaterial({ map: eye, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, alphaTest: 0.5 }),
      hair: () => new MeshPhysicalMaterial({ map: hair, color: tint.clone().multiplyScalar(2.4), roughness: 0.58, alphaTest: 0.2, side: DoubleSide  }),
      brows: () => new MeshStandardMaterial({ map: brows, color: tint.clone().multiplyScalar(1.6), roughness: 0.8, transparent: true, depthWrite: false }),
      lashes: () => new MeshStandardMaterial({ map: lashes, color: 0x0b0806, roughness: 0.8, transparent: true, depthWrite: false, side: DoubleSide }),
      jersey: (mesh) => {
        const relief = jerseyRelief(team, profile.name, profile.number, extras.jerseyBox);
        const loose = isKeeper ? 0.7 : 1;
        const cloth = m.hang(mesh, [
          { bones: /hips|spine|chest/, along: 'down', reach: 0.36, around: 14, rings: 5, loose },
          ...(isKeeper ? [] : (['L', 'R'] as const).map((s): PanelSpec => ({ bones: new RegExp(`(upperarm|forearm|twist).*${s}$|${s}.*(upperarm|forearm)`), along: [m.boneName('upperarm', s), m.boneName('forearm', s)], reach: 0.12, around: 6, rings: 3, loose: 0.7 }))),
        ]);
        return dress(fabric(own(noFlip(jerseyTexture(team, kit, profile.name, profile.number, extras.jerseyBox))), own(reliefMap(relief, 1024, 512, 4.5)), own(printMap(relief, 512, 256))), { surface: 'cloth', detail: d.knit, repeat: [34, 16], depth: 0.34, cloth, sweat: m.sweat });
      },
      shorts: (mesh) => {
        const relief = shortsRelief(profile.number);
        const cloth = m.hang(mesh, (['L', 'R'] as const).map((s): PanelSpec => ({ bones: new RegExp(m.boneName('thigh', s)), along: 'down', reach: 0.26, around: 9, rings: 4, loose: 0.85 })));
        return dress(fabric(own(noFlip(shortsTexture(kit, profile.number))), own(reliefMap(relief, 512, 256, 3.5)), own(printMap(relief, 256, 128))), { surface: 'cloth', detail: d.knit, repeat: [22, 11], depth: 0.3, cloth, sweat: m.sweat });
      },
      socks: () => dress(new MeshPhysicalMaterial({ map: own(noFlip(socksTexture(kit))), roughness: 0.95, normalMap: d.rib, normalScale: scale(0.25), sheen: 0.5, sheenRoughness: 0.7, sheenColor: new Color(0.25, 0.25, 0.28) }), { surface: 'sock', detail: d.rib, repeat: [12, 6], depth: 0.75 }),
      boots: () => dress(new MeshPhysicalMaterial({ map: own(noFlip(bootsTexture(kit))), normalMap: own(reliefMap(bootsRelief(), 1024, 1024, 4)), roughness: 0.45, clearcoat: 0.22, clearcoatRoughness: 0.28 }), { surface: 'boot', detail: d.grain, repeat: [9, 9], depth: 0.35 }),
      gloves: (mesh) => {
        gloveParts(mesh);
        const pale = kit.boots === '#16191c';
        return dress(new MeshPhysicalMaterial({ color: pale ? 0xdfe3dc : 0x23262b, roughness: 0.85, normalMap: d.latex, normalScale: scale(0.35), sheen: 0.2, sheenColor: new Color(0.3, 0.3, 0.3) }), { surface: 'glove', detail: d.knit, repeat: [18, 18], depth: 0.3, accent: new Color(kit.accent) });
      },
    };
    // The exporter writes a fixed, parent-first joint list, so skeleton order equals rig order.
    let skeleton: Skeleton | null = null;
    gltf.scene.traverse((o) => {
      const mesh = o as SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      if (!skeleton) {
        skeleton = mesh.skeleton;
        m.bones.push(...skeleton.bones);
      }
      const name = (mesh.material as Material).name;
      mesh.material = mats[name]!(mesh);
      mesh.material.name = name;
      mesh.castShadow = !['lashes', 'brows', 'eyes'].includes(name);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.renderOrder = name === 'brows' || name === 'lashes' ? 2 : 0;
    });
    m.root.add(gltf.scene);
    m.studs = addStuds(m.bones, skeleton!, new Color(kit.bootsAccent));
    return m;
  }

  /** Copy a solved pose: bone rotations are parent-relative, the root translation is in world space. */
  setPose(rootPos: Vector3, local: readonly Quaternion[]): void {
    this.bones[0]!.position.copy(rootPos);
    for (let i = 0; i < local.length; i++) this.bones[i]!.quaternion.copy(local[i]!);
  }

  dispose(): void {
    this.root.traverse((o) => {
      const mesh = o as SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      mesh.geometry.dispose();
      (mesh.material as Material).dispose();
    });
    this.owned.forEach((t) => t.dispose());
    this.studs?.dispose();
    this.root.removeFromParent();
  }
}

const scale = (s: number) => new Vector2(s, s);
const noFlip = <T extends Texture>(t: T): T => {
  t.flipY = false;
  return t;
};

/** Marks palm, strap and distance along the hand on every glove vertex, from the rest pose. */
function gloveParts(mesh: SkinnedMesh): void {
  const g = mesh.geometry;
  const pos = g.attributes.position!;
  const nor = g.attributes.normal!;
  const out = new Float32Array(pos.count * 3);
  const p = new Vector3();
  const n = new Vector3();
  const names = mesh.skeleton.bones.map((b) => b.name.toLowerCase());
  for (const right of [0, 1]) {
    const side = right ? 'r' : 'l';
    const i = names.findIndex((b) => b.includes('hand') && (b.endsWith(side) || b.startsWith(`${side}_`)));
    const wrist = new Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i]!.clone().invert());
    const mine: number[] = [];
    const mid = new Vector3();
    for (let v = 0; v < pos.count; v++) {
      p.fromBufferAttribute(pos, v);
      if (Math.sign(p.x) !== Math.sign(wrist.x)) continue;
      mine.push(v);
      mid.add(p);
    }
    const dir = mid.divideScalar(mine.length).sub(wrist).normalize();
    // The palm of a resting hand faces down and inward.
    const palm = new Vector3(-Math.sign(wrist.x) * 0.35, -1, 0).addScaledVector(dir, -new Vector3(-Math.sign(wrist.x) * 0.35, -1, 0).dot(dir)).normalize();
    for (const v of mine) {
      const along = p.fromBufferAttribute(pos, v).sub(wrist).dot(dir);
      const facing = n.fromBufferAttribute(nor, v).dot(palm);
      const cuff = along < 0.012 ? 1 : 0;
      out.set([cuff ? 0 : Math.min(1, Math.max(0, (facing + 0.05) / 0.25)), cuff, along / 0.1], v * 3);
    }
  }
  g.setAttribute('aPart', new BufferAttribute(out, 3));
}

class Vector3Value {
  private readonly was = new Vector3(1e6, 0, 0);
  jumped(p: Vector3): boolean {
    const far = this.was.distanceToSquared(p) > 1;
    this.was.copy(p);
    return far;
  }
}
