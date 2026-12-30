import { CanvasTexture, Color, SRGBColorSpace, type Texture } from 'three';
import { assetUrl } from '../core/assets';
import type { KitColors, Team } from '../gameplay/teams';
import { canvas } from '../rendering/textures';
import { Rng } from '../utils/rng';
import type { Box, Family, SheetPart } from './body';
import type { Looks } from './casting';
import { bootsRelief, bootsTexture, jerseyRelief, jerseyTexture, shortsRelief, shortsTexture, socksTexture } from './kit';
import { reliefMap } from './materials';

const HAIR_COLOURS = ['#1b1512', '#2c1d14', '#4a2f1c', '#7a5530', '#b08a52'];
const SKINS = ['striker_a_skin', 'keeper_a_skin', 'keeper_b_skin'] as const;

const images = new Map<string, Promise<HTMLImageElement>>();
const image = (file: string): Promise<HTMLImageElement> => {
  let p = images.get(file);
  if (!p)
    images.set(
      file,
      (p = (async () => {
        const i = new Image();
        i.src = assetUrl(`${file}.webp`);
        await i.decode();
        return i;
      })()),
    );
  return p;
};

export interface Outfit {
  team: Team;
  kit: KitColors;
  name: string;
  number: number;
  boots: string;
  gloves: string | null;
}

/** Everything one player wears and is, painted onto a single sheet so the whole body is one draw. */
export async function paintSheet(f: Family, wear: Outfit, looks: Looks, size: number): Promise<CanvasTexture> {
  const { sheet, face, jerseyBox } = f.head;
  const [pale, dark, masks, hair, brows, eye] = await Promise.all([image(SKINS[looks.skin]), image('striker_b_skin'), image('skin_masks'), looks.person.hair ? image(`crop_${looks.person.hair}`) : null, image('eyebrow010'), image('eye')]);
  const { team, kit } = wear;
  const shoes: KitColors = { ...kit, boots: wear.boots, bootsAccent: wear.boots === kit.bootsAccent ? '#ffffff' : kit.bootsAccent };
  const tint = new Color(HAIR_COLOURS[looks.hairColour] ?? HAIR_COLOURS[0]);
  const rgb = [tint.r, tint.g, tint.b].map((v) => Math.round(255 * v ** (1 / 2.2)));
  const c = canvas(size, size, (g) => {
    const cell = (b: Box) => b.map((v) => Math.round(v * size)) as [number, number, number, number];
    const put = (part: SheetPart, src: CanvasImageSource) => g.drawImage(src, ...cell(sheet[part]));
    const fill = (part: SheetPart, colour: string) => ((g.fillStyle = colour), g.fillRect(...cell(sheet[part])));
    const cloth = [jerseyTexture(team, kit, wear.name, wear.number, jerseyBox, false), shortsTexture(kit, wear.number, false), socksTexture(kit), bootsTexture(shoes)];
    (['jersey', 'shorts', 'socks', 'boots'] as const).forEach((p, i) => put(p, cloth[i]!.image as HTMLCanvasElement));
    cloth.forEach((t) => t.dispose());
    // Collar and cuffs take their colour from this corner, which no other cloth uses.
    g.fillStyle = kit.accent;
    g.fillRect(0, 0, size * 0.034, size * 0.026);
    // Skin: a light and a dark photograph mixed, with whatever hair grows on it.
    for (const [part, from] of [['skin', [0, 0, 1, 1]], ['face', face]] as const) {
      const [x, y, w, h] = cell(sheet[part]);
      const crop = (src: HTMLImageElement) => [src, from[0] * src.width, from[1] * src.height, from[2] * src.width, from[3] * src.height] as const;
      g.drawImage(...crop(pale), x, y, w, h);
      g.globalAlpha = Math.min(1, looks.tone * 1.08);
      g.drawImage(...crop(dark), x, y, w, h);
      g.globalAlpha = 1;
      const grown = canvas(w, h, (m) => m.drawImage(...crop(masks), 0, 0, w, h)).getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
      const d = g.getImageData(x, y, w, h);
      const rng = new Rng(wear.number * 31 + 5);
      for (let i = 0; i < d.data.length; i += 4) {
        const fuzz = 0.72 + 0.56 * rng.next();
        const cut = Math.min(0.94, ((grown[i]! / 255) * looks.beard + (grown[i + 1]! / 255) * looks.scalp) * fuzz);
        const tape = looks.tape && grown[i + 2]! > 110 ? 0.95 : 0;
        for (let k = 0; k < 3; k++) {
          const v = d.data[i + k]!;
          const s = v + (rgb[k]! * 0.55 - v) * cut;
          d.data[i + k] = s + (236 - s) * tape;
        }
      }
      g.putImageData(d, x, y);
    }
    put('eyes', eye);
    fill('gloves', wear.gloves ?? '#dfe3dc');
    fill('trim', kit.accent);
    fill('studs', shoes.bootsAccent);
    // Strands keep their light and shade and take this player's colour.
    const strands = (part: SheetPart, src: CanvasImageSource | null) => {
      const [x, y, w, h] = cell(sheet[part]);
      g.clearRect(x, y, w, h);
      if (!src) return;
      g.drawImage(src, x, y, w, h);
      const d = g.getImageData(x, y, w, h);
      let sum = 0;
      let n = 0;
      for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3]! > 100) (sum += d.data[i]! + d.data[i + 1]! + d.data[i + 2]!), n++;
      const mean = Math.max(6, sum / Math.max(1, n) / 3);
      for (let i = 0; i < d.data.length; i += 4) {
        const l = Math.min(2.3, 0.2 + (0.8 * (d.data[i]! + d.data[i + 1]! + d.data[i + 2]!)) / 3 / mean);
        for (let k = 0; k < 3; k++) d.data[i + k] = Math.min(255, rgb[k]! * l);
      }
      g.putImageData(d, x, y);
    };
    strands('hair', hair);
    strands('brows', brows);
  });
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

const reliefs = new Map<string, Texture>();
/** Creases, seams, ribbing, laces: one relief for everybody of a family, laid out like the sheets. */
export function sheetRelief(f: Family, team: Team, size: number): Texture {
  const key = `${f.name}${size}`;
  let t = reliefs.get(key);
  if (t) return t;
  const { sheet, jerseyBox } = f.head;
  const c = canvas(size, size, (g) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, size, size);
    const put = (part: SheetPart, src: CanvasImageSource) => {
      const [x, y, w, h] = sheet[part];
      g.drawImage(src, x * size, y * size, w * size, h * size);
    };
    put('jersey', jerseyRelief(team, '', 0, jerseyBox));
    put('shorts', shortsRelief(0));
    put('boots', bootsRelief());
    const [x, y, w, h] = sheet.socks.map((v) => Math.round(v * size)) as [number, number, number, number];
    for (let i = 0; i < w; i += 4) {
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(x + i, y, 2, h);
    }
    g.fillStyle = '#9a9a9a';
    g.fillRect(0, 0, size * 0.034, size * 0.026);
  });
  reliefs.set(key, (t = reliefMap(c, size, size, 3.4)));
  return t;
}
