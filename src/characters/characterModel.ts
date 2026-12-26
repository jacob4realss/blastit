import {
  type Bone,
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
  type Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PlayerProfile, Team } from '../gameplay/teams';
import { fbm, field, normalTexture } from '../rendering/textures';
import { bootsTexture, jerseyTexture, shortsTexture, socksTexture } from './kit';

const BASE = `${import.meta.env.BASE_URL}assets/characters/`;
const textures = new Map<string, Promise<Texture>>();
function load(file: string): Promise<Texture> {
  let p = textures.get(file);
  if (!p) {
    p = new TextureLoader().loadAsync(BASE + file).then((t) => {
      t.colorSpace = SRGBColorSpace;
      t.flipY = false;
      t.anisotropy = 8;
      return t;
    });
    textures.set(file, p);
  }
  return p;
}

let shared: { knit: Texture; pores: Texture; latex: Texture } | null = null;
function detail() {
  if (shared) return shared;
  const n = fbm(256, 6, 4, 5);
  const knit = field(256, (x, y) => {
    const r = Math.sin((x / 256) * Math.PI * 64) * Math.sin((y / 256) * Math.PI * 64);
    return 0.5 + r * 0.16 + n[y * 256 + x]! * 0.5;
  });
  const grain = fbm(256, 48, 2, 9);
  shared = { knit: normalTexture(256, knit, 0.9), pores: normalTexture(256, grain, 1.1), latex: normalTexture(256, fbm(256, 32, 3, 21), 1.6) };
  shared.knit.repeat.set(26, 13);
  shared.pores.repeat.set(14, 14);
  shared.latex.repeat.set(12, 12);
  return shared;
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
  private constructor(readonly profile: PlayerProfile) {}

  static async create(team: Team, profile: PlayerProfile): Promise<CharacterModel> {
    const isKeeper = profile.body.startsWith('keeper');
    const kit = isKeeper ? team.keeperKit : team.kit;
    const look = HAIR[profile.body];
    const [gltf, skin, hair, brows, lashes, eye] = await Promise.all([
      new GLTFLoader().loadAsync(`${BASE}${profile.body}.glb`),
      load(`${profile.body}_skin.webp`),
      load(`hair_${look.hair}.webp`),
      load(`${look.brows}.webp`),
      load('lashes.webp'),
      load('eye.webp'),
    ]);
    const m = new CharacterModel(profile);
    const extras = (gltf.asset as { extras?: { jerseyBox: [number, number, number]; hairTint: [number, number, number] } }).extras!;
    const d = detail();
    const tint = new Color(...extras.hairTint);
    const mats: Record<string, () => Material> = {
      skin: () =>
        new MeshPhysicalMaterial({ map: skin, roughness: 0.52, normalMap: d.pores, normalScale: scale(0.16), clearcoat: 0.14, clearcoatRoughness: 0.42, sheen: 0.35, sheenColor: new Color(0.55, 0.2, 0.13), sheenRoughness: 0.55 }),
      eyes: () => new MeshPhysicalMaterial({ map: eye, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, alphaTest: 0.5 }),
      hair: () => new MeshStandardMaterial({ map: hair, color: tint.clone().multiplyScalar(2.6), roughness: 0.62, alphaTest: 0.42, side: DoubleSide }),
      brows: () => new MeshStandardMaterial({ map: brows, color: tint.clone().multiplyScalar(1.6), roughness: 0.8, transparent: true, depthWrite: false }),
      lashes: () => new MeshStandardMaterial({ map: lashes, color: 0x0b0806, roughness: 0.8, transparent: true, depthWrite: false, side: DoubleSide }),
      jersey: () => cloth(jerseyTexture(team, kit, profile.name, profile.number, extras.jerseyBox), d.knit, 0.3),
      shorts: () => cloth(shortsTexture(kit, profile.number), d.knit, 0.3),
      socks: () => cloth(socksTexture(kit), d.knit, 0.6),
      boots: () => new MeshPhysicalMaterial({ map: noFlip(bootsTexture(kit)), roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.3, normalMap: d.latex, normalScale: scale(0.12) }),
      gloves: () => new MeshStandardMaterial({ color: kit.boots === '#16191c' ? 0xe8ebe4 : 0x23262b, roughness: 0.82, normalMap: d.latex, normalScale: scale(0.5) }),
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
      mesh.material = mats[name]!();
      mesh.material.name = name;
      mesh.castShadow = !['lashes', 'brows', 'eyes'].includes(name);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.renderOrder = name === 'brows' || name === 'lashes' ? 2 : 0;
    });
    m.root.add(gltf.scene);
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
      const mat = mesh.material as MeshStandardMaterial;
      if (['jersey', 'shorts', 'socks', 'boots'].includes(mat.name)) mat.map?.dispose();
      mat.dispose();
    });
    this.root.removeFromParent();
  }
}

const scale = (s: number) => new Vector2(s, s);
const noFlip = <T extends Texture>(t: T): T => {
  t.flipY = false;
  return t;
};
function cloth(map: Texture, knit: Texture, bump: number): Material {
  return new MeshPhysicalMaterial({
    map: noFlip(map),
    roughness: 0.78,
    normalMap: knit,
    normalScale: scale(bump),
    sheen: 0.5,
    sheenRoughness: 0.6,
    sheenColor: new Color(0.25, 0.25, 0.28),
    side: DoubleSide,
  });
}
