import type { CanvasTexture } from 'three';
import type { KitColors, Team } from '../gameplay/teams';
import { colorTexture } from '../rendering/textures';
import { Rng } from '../utils/rng';

/** Original club emblems, drawn as vectors so the HUD and the shirts share one source. */
export function drawEmblem(g: CanvasRenderingContext2D, team: Team, x: number, y: number, s: number): void {
  const { primary, accent, text } = team.kit;
  g.save();
  g.translate(x, y);
  g.scale(s / 100, s / 100);
  if (team.emblem === 'comet') {
    g.beginPath();
    g.arc(0, 0, 48, 0, Math.PI * 2);
    g.fillStyle = accent;
    g.fill();
    g.beginPath();
    g.arc(0, 0, 43, 0, Math.PI * 2);
    g.fillStyle = primary;
    g.fill();
    g.save();
    g.clip();
    g.strokeStyle = accent;
    g.lineWidth = 5;
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      g.moveTo(-50, 18 + i * 12);
      g.quadraticCurveTo(-22, 8 + i * 12, 0, 18 + i * 12);
      g.quadraticCurveTo(22, 28 + i * 12, 50, 18 + i * 12);
      g.stroke();
    }
    g.fillStyle = text;
    g.beginPath();
    g.moveTo(-38, 6);
    g.quadraticCurveTo(-8, -6, 10, -22);
    g.lineTo(20, -10);
    g.quadraticCurveTo(-4, 2, -38, 6);
    g.fill();
    g.beginPath();
    g.arc(17, -18, 10, 0, Math.PI * 2);
    g.fill();
    g.restore();
  } else if (team.emblem === 'beacon') {
    // A lighthouse over two waves, in a round shield.
    g.beginPath();
    g.arc(0, 0, 48, 0, Math.PI * 2);
    g.fillStyle = text;
    g.fill();
    g.beginPath();
    g.arc(0, 0, 42, 0, Math.PI * 2);
    g.fillStyle = primary;
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = accent;
    g.globalAlpha = 0.45;
    for (const d of [-1, 1]) {
      g.beginPath();
      g.moveTo(0, -20);
      g.lineTo(d * 60, -36);
      g.lineTo(d * 60, -8);
      g.fill();
    }
    g.globalAlpha = 1;
    g.beginPath();
    g.moveTo(-6, -12);
    g.lineTo(6, -12);
    g.lineTo(12, 26);
    g.lineTo(-12, 26);
    g.fill();
    g.fillRect(-7, -27, 14, 12);
    g.beginPath();
    g.moveTo(-10, -27);
    g.lineTo(0, -37);
    g.lineTo(10, -27);
    g.fill();
    g.strokeStyle = accent;
    g.lineWidth = 5;
    for (const y of [24, 34]) {
      g.beginPath();
      g.moveTo(-50, y);
      for (let x = -50; x < 50; x += 25) g.quadraticCurveTo(x + 12.5, y + (x % 50 ? 8 : -8), x + 25, y);
      g.stroke();
    }
    g.restore();
  } else if (team.emblem === 'arch') {
    // A triple arch on a striped shield.
    const shield = (k: number) => {
      g.beginPath();
      g.moveTo(-42 * k, -46 * k);
      g.lineTo(42 * k, -46 * k);
      g.lineTo(42 * k, 6 * k);
      g.quadraticCurveTo(38 * k, 38 * k, 0, 50 * k);
      g.quadraticCurveTo(-38 * k, 38 * k, -42 * k, 6 * k);
      g.closePath();
    };
    shield(1);
    g.fillStyle = text;
    g.fill();
    shield(0.9);
    g.fillStyle = primary;
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = team.kit.secondary;
    g.fillRect(-50, 20, 100, 40);
    g.fillStyle = text;
    g.fillRect(-28, -28, 56, 44);
    g.fillStyle = primary;
    for (const x of [-18, 0, 18]) {
      g.beginPath();
      g.arc(x, -8, 6.5, Math.PI, 0);
      g.lineTo(x + 6.5, 16);
      g.lineTo(x - 6.5, 16);
      g.fill();
    }
    g.restore();
  } else {
    g.beginPath();
    g.moveTo(0, -50);
    g.lineTo(42, -26);
    g.lineTo(42, 20);
    g.lineTo(0, 50);
    g.lineTo(-42, 20);
    g.lineTo(-42, -26);
    g.closePath();
    g.fillStyle = accent;
    g.fill();
    g.fillStyle = primary;
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i - 2) * 0.52;
      g.beginPath();
      g.moveTo(Math.cos(a - 0.12) * 14, 16 + Math.sin(a - 0.12) * 14);
      g.lineTo(Math.cos(a) * (i === 2 ? 52 : 42), 16 + Math.sin(a) * (i === 2 ? 52 : 42));
      g.lineTo(Math.cos(a + 0.12) * 14, 16 + Math.sin(a + 0.12) * 14);
      g.fill();
    }
    g.beginPath();
    g.arc(0, 18, 11, Math.PI, 0);
    g.fill();
    g.fillRect(-26, 22, 52, 4);
  }
  g.restore();
}

function weave(g: CanvasRenderingContext2D, w: number, h: number, amount: number): void {
  const rng = new Rng(11);
  g.save();
  for (let i = 0; i < (w * h) / 260; i++) {
    g.fillStyle = rng.next() > 0.5 ? `rgba(255,255,255,${amount})` : `rgba(0,0,0,${amount})`;
    g.fillRect(rng.next() * w, rng.next() * h, 1 + rng.next() * 3, 1);
  }
  g.restore();
}

/** Jersey sheet: left half is the front, right half the back. `box` = [halfWidth, bottomY, topY] in metres. */
export function jerseyTexture(team: Team, kit: KitColors, name: string, number: number, box: [number, number, number], collar = true): CanvasTexture {
  const [half, y0, y1] = box;
  return colorTexture(2048, 1024, (g, W, H) => {
    const sx = W / (4 * half);
    const sy = H / (y1 - y0);
    const px = (x: number, back = false) => (back ? 0.75 * W - x * sx : 0.25 * W + x * sx);
    const py = (y: number) => (y1 - y) * sy;
    g.fillStyle = kit.primary;
    g.fillRect(0, 0, W, H);
    if (kit.pattern === 'fade') {
      const f = g.createLinearGradient(0, 0, 0, H);
      f.addColorStop(0.15, kit.primary);
      f.addColorStop(1, kit.secondary);
      g.fillStyle = f;
      g.fillRect(0, 0, W, H);
      g.fillStyle = kit.accent;
      g.globalAlpha = 0.16;
      for (let r = 0; r < 22; r++)
        for (let c = 0; c < 64; c++) {
          const s = 10 * Math.max(0, (r - 5) / 16);
          g.save();
          g.translate((c + (r % 2) / 2) * (W / 64), H * 0.25 + r * 36);
          g.rotate(Math.PI / 4);
          g.fillRect(-s / 2, -s / 2, s, s);
          g.restore();
        }
      g.globalAlpha = 1;
    } else if (kit.pattern === 'pinstripe') {
      for (let i = -14; i <= 14; i++)
        for (const b of [false, true]) {
          g.fillStyle = i % 2 ? kit.secondary : kit.accent;
          g.globalAlpha = i % 2 ? 1 : 0.85;
          g.fillRect(px(i * 0.034, b) - (i % 2 ? 9 : 2), 0, i % 2 ? 18 : 4, H);
        }
      g.globalAlpha = 1;
    } else if (kit.pattern === 'sash') {
      for (const b of [false, true]) {
        g.save();
        g.beginPath();
        g.rect(b ? W / 2 : 0, 0, W / 2, H);
        g.clip();
        const s = b ? -1 : 1;
        for (const [o, wd, col] of [[0, 0.085, kit.secondary], [0.062, 0.012, kit.accent], [-0.062, 0.012, kit.accent]] as const) {
          g.strokeStyle = col;
          g.lineWidth = wd * sx;
          g.beginPath();
          g.moveTo(px(-0.32 * s, b), py(1.62 + o));
          g.lineTo(px(0.32 * s, b), py(0.86 + o));
          g.stroke();
        }
        g.restore();
      }
    } else if (kit.pattern === 'chevron') {
      // Tonal chevrons that open out toward the hem.
      for (const b of [false, true])
        for (let i = 0; i < 9; i++) {
          const y = 1.34 - i * 0.062;
          const h = 0.012 + i * 0.0036;
          g.globalAlpha = 0.35 + 0.07 * i;
          g.fillStyle = kit.secondary;
          g.beginPath();
          g.moveTo(px(-0.36, b), py(y + 0.13));
          g.lineTo(px(0, b), py(y - 0.02));
          g.lineTo(px(0.36, b), py(y + 0.13));
          g.lineTo(px(0.36, b), py(y + 0.13 - h));
          g.lineTo(px(0, b), py(y - 0.02 - h));
          g.lineTo(px(-0.36, b), py(y + 0.13 - h));
          g.fill();
        }
      g.globalAlpha = 1;
    } else if (kit.pattern === 'arcade') {
      // Rows of small arches, like the club's emblem, fading up into the plain cloth.
      g.strokeStyle = kit.secondary;
      for (const b of [false, true])
        for (let r = 0; r < 12; r++) {
          g.globalAlpha = Math.min(0.85, 0.16 + r * 0.07);
          g.lineWidth = 4 + r * 0.35;
          for (let c = -9; c <= 9; c++) {
            const x = (c + (r % 2) / 2) * 0.042;
            const y = 1.36 - r * 0.052;
            g.beginPath();
            g.moveTo(px(x - 0.015, b), py(y - 0.036));
            g.lineTo(px(x - 0.015, b), py(y - 0.012));
            g.bezierCurveTo(px(x - 0.015, b), py(y + 0.008), px(x + 0.015, b), py(y + 0.008), px(x + 0.015, b), py(y - 0.012));
            g.lineTo(px(x + 0.015, b), py(y - 0.036));
            g.stroke();
          }
        }
      g.globalAlpha = 1;
    }
    // A collar is drawn only on shirts that do not have a sewn one.
    for (const b of collar ? [false, true] : []) {
      g.strokeStyle = kit.accent;
      g.lineWidth = 0.02 * sx;
      g.beginPath();
      g.ellipse(px(0, b), py(y1 - (b ? 0.015 : 0.02)), 0.082 * sx, (b ? 0.03 : 0.07) * sy, 0, 0, Math.PI);
      g.stroke();
    }
    // Texels are not square in metres; undo that so type and emblems keep their proportions.
    const at = (x: number, y: number, back: boolean, draw: () => void) => {
      g.save();
      g.translate(px(x, back), py(y));
      g.scale(sx / sy, 1);
      draw();
      g.restore();
    };
    at(0.088, 1.36, false, () => drawEmblem(g, team, 0, 0, 0.08 * sy));
    g.fillStyle = kit.text;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // Original maker's mark: three rising dots.
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      g.arc(px(-0.1 + i * 0.013), py(1.355 + i * 0.008), 0.0045 * sx, 0, 7);
      g.fill();
    }
    g.font = `800 ${0.09 * sy}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    const digits = number ? String(number) : '';
    if (kit.sponsor) {
      g.font = `800 ${0.066 * sy}px "Helvetica Neue", Arial, sans-serif`;
      at(0, 1.235, false, () => g.fillText(kit.sponsor!, 0, 0, 0.27 * sy));
    } else at(0, 1.27, false, () => g.fillText(digits, 0, 0));
    g.font = `800 ${0.27 * sy}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    at(0, 1.2, true, () => g.fillText(digits, 0, 0));
    g.font = `700 ${0.058 * sy}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    const last = (name.split(' ').pop() ?? name).toUpperCase();
    at(0, 1.405, true, () => g.fillText(last, 0, 0, 0.27 * sy));
    // Stitching
    g.strokeStyle = 'rgba(0,0,0,0.28)';
    g.lineWidth = 1.4;
    g.setLineDash([5, 4]);
    for (const o of [0.018, 0.024]) {
      g.beginPath();
      g.moveTo(0, H - o * sy);
      g.lineTo(W, H - o * sy);
      g.stroke();
    }
    g.setLineDash([]);
    weave(g, W, H, 0.035);
  });
}

export function shortsTexture(kit: KitColors, number: number, stripes = true): CanvasTexture {
  return colorTexture(1024, 512, (g, W, H) => {
    g.fillStyle = kit.shorts;
    g.fillRect(0, 0, W, H);
    g.fillStyle = kit.accent === kit.shorts ? kit.primary : kit.accent;
    if (stripes) for (const x of [0, 0.5, 1]) g.fillRect(x * W - 12, 0, 24, H);
    // Without a side stripe the hem carries the club's colour.
    else g.fillRect(0, H * 0.965, W, H * 0.02);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(0, 0, W, 26);
    g.fillStyle = kit.shorts === '#d5482a' ? kit.primary : kit.text;
    g.font = '800 74px "Barlow Condensed", "Arial Narrow", sans-serif';
    g.textAlign = 'center';
    if (number) g.fillText(String(number), W * 0.13, H * 0.72);
    g.strokeStyle = 'rgba(0,0,0,0.3)';
    g.setLineDash([5, 4]);
    g.strokeRect(-4, -4, W + 8, H - 10);
    weave(g, W, H, 0.04);
  });
}

export function socksTexture(kit: KitColors): CanvasTexture {
  return colorTexture(512, 512, (g, W, H) => {
    g.fillStyle = kit.socks;
    g.fillRect(0, 0, W, H);
    const stripe = kit.accent;
    g.fillStyle = stripe;
    g.fillRect(0, H * 0.03, W, H * 0.05);
    g.fillRect(0, H * 0.105, W, H * 0.018);
    g.fillStyle = 'rgba(0,0,0,0.1)';
    for (let x = 0; x < W; x += 6) g.fillRect(x, 0, 2, H);
    weave(g, W, H, 0.05);
  });
}

/** Original boot artwork painted onto the shoe's UV layout (upper is the wedge, sole the strip on top). */
export function bootsTexture(kit: KitColors): CanvasTexture {
  return colorTexture(1024, 1024, (g) => {
    g.fillStyle = kit.boots;
    g.fillRect(0, 0, 1024, 1024);
    const sh = g.createLinearGradient(0, 480, 0, 1000);
    sh.addColorStop(0, 'rgba(0,0,0,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = sh;
    g.fillRect(0, 0, 1024, 1024);
    // Sole plate
    g.fillStyle = kit.bootsAccent;
    g.fillRect(240, 0, 784, 292);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 0; i < 9; i++) g.fillRect(300 + i * 78, 30, 10, 230);
    // Knitted collar
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(210, 292, 590, 205);
    // A single swept wing on each flank: our own mark.
    g.fillStyle = kit.bootsAccent;
    for (const s of [-1, 1]) {
      const X = (x: number) => 505 + s * x;
      g.beginPath();
      g.moveTo(X(130), 742);
      g.quadraticCurveTo(X(220), 660, X(395), 470);
      g.quadraticCurveTo(X(300), 640, X(165), 775);
      g.fill();
    }
    // Rand where upper meets plate
    g.strokeStyle = kit.bootsAccent;
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(60, 380);
    g.lineTo(290, 868);
    g.quadraticCurveTo(505, 1010, 740, 868);
    g.lineTo(965, 380);
    g.stroke();
    // Laces
    g.strokeStyle = kit.boots === '#e9ece8' || kit.boots === '#f0f0f0' ? '#c9cdc9' : '#3a3d42';
    g.lineWidth = 13;
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.moveTo(425, 555 + i * 38);
      g.lineTo(590, 570 + i * 38);
      g.stroke();
    }
    g.strokeStyle = 'rgba(0,0,0,0.2)';
    g.lineWidth = 2;
    for (let i = 0; i < 12; i++) {
      g.beginPath();
      g.arc(505, 1080, 200 + i * 9, Math.PI * 1.2, Math.PI * 1.8);
      g.stroke();
    }
  });
}

/** Colours that turn any of the drawings above into a height map: cloth mid grey, print slightly raised. */
const FLAT = '#808080';
const RAISED = '#b8b8b8';
const reliefKit = (over: Partial<KitColors> = {}): KitColors => ({ ...({} as KitColors), primary: FLAT, secondary: FLAT, accent: RAISED, text: RAISED, shorts: FLAT, socks: FLAT, boots: FLAT, bootsAccent: '#989898', pattern: 'plain' as KitColors['pattern'], ...over });

/**
 * Soft creases: long curved strokes, each a ridge with a valley beside it. Drawn small and enlarged,
 * which softens them for free; canvas blur filters are slow and missing in Safari.
 */
function creases(g: CanvasRenderingContext2D, seed: number, list: [x: number, y: number, dx: number, dy: number, width: number, depth: number][]): void {
  const rng = new Rng(seed);
  const { width: W, height: H } = g.canvas;
  const k = 1 / 8;
  const small = document.createElement('canvas');
  small.width = Math.ceil(W * k);
  small.height = Math.ceil(H * k);
  const s = small.getContext('2d', { willReadFrequently: true })!;
  s.scale(k, k);
  s.lineCap = 'round';
  for (const [x, y, dx, dy, w, depth] of list) {
    const bend = (rng.next() - 0.5) * 0.6;
    const l = Math.hypot(dx, dy) || 1;
    for (const [o, c] of [[-w * 0.5, '255,255,255'], [w * 0.5, '0,0,0']] as const) {
      s.strokeStyle = `rgba(${c},${depth})`;
      s.lineWidth = w;
      s.beginPath();
      const ox = (-dy / l) * o;
      const oy = (dx / l) * o;
      s.moveTo(x + ox, y + oy);
      s.quadraticCurveTo(x + dx / 2 - dy * bend + ox, y + dy / 2 + dx * bend + oy, x + dx + ox, y + dy + oy);
      s.stroke();
    }
  }
  g.save();
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(small, 0, 0, W, H);
  g.restore();
}

export function jerseyRelief(team: Team, name: string, number: number, box: [number, number, number]): HTMLCanvasElement {
  const kit = reliefKit();
  const t = jerseyTexture({ ...team, kit, keeperKit: kit }, kit, name, number, box, !!name);
  const c = t.image as HTMLCanvasElement;
  t.dispose();
  const g = c.getContext('2d')!;
  const rng = new Rng(number * 7 + 3);
  const W = c.width;
  const H = c.height;
  const sx = W / (4 * box[0]);
  const sy = H / (box[2] - box[1]);
  const list: Parameters<typeof creases>[2] = [];
  for (const mid of [0.25 * W, 0.75 * W]) {
    for (const s of [-1, 1]) {
      // Pulled from the armpit toward the chest and the waist.
      for (let i = 0; i < 5; i++) list.push([mid + s * 0.17 * sx, (0.27 + i * 0.018) * sy, -s * (0.05 + rng.next() * 0.07) * sx, (0.02 + i * 0.03) * sy, 9 + rng.next() * 8, 0.22]);
      // Gathered at the sleeve.
      for (let i = 0; i < 4; i++) list.push([mid + s * (0.2 + i * 0.03) * sx, 0.12 * sy, s * 0.012 * sx, 0.1 * sy, 8 + rng.next() * 6, 0.18]);
    }
    // Loose cloth over the waistband.
    for (let i = 0; i < 9; i++) list.push([mid + (rng.next() - 0.5) * 0.3 * sx, H - (0.05 + rng.next() * 0.16) * sy, (rng.next() - 0.5) * 0.12 * sx, -(0.04 + rng.next() * 0.1) * sy, 11 + rng.next() * 12, 0.16 + rng.next() * 0.1]);
    for (let i = 0; i < 4; i++) list.push([mid + (rng.next() - 0.5) * 0.22 * sx, (0.42 + i * 0.045) * sy, (rng.next() - 0.5) * 0.2 * sx, 0.012 * sy, 10 + rng.next() * 8, 0.15]);
  }
  creases(g, number + 90, list);
  // Sewn seams: a groove with thread standing up along it.
  const seam = (x0: number, y0: number, x1: number, y1: number) => {
    for (const [o, col, wd, dash] of [[0, 'rgba(0,0,0,0.55)', 4, []], [6, 'rgba(255,255,255,0.6)', 2.5, [7, 5]]] as const) {
      g.strokeStyle = col;
      g.lineWidth = wd;
      g.setLineDash([...dash]);
      g.beginPath();
      g.moveTo(x0 + (y1 === y0 ? 0 : o), y0 + (y1 === y0 ? o : 0));
      g.lineTo(x1 + (y1 === y0 ? 0 : o), y1 + (y1 === y0 ? o : 0));
      g.stroke();
    }
    g.setLineDash([]);
  };
  seam(0, H - 0.026 * sy, W, H - 0.026 * sy);
  for (const mid of [0.25 * W, 0.75 * W]) for (const s of [-1, 1]) seam(mid + s * 0.185 * sx, 0.07 * sy, mid + s * 0.165 * sx, 0.27 * sy);
  return c;
}

export function shortsRelief(number: number): HTMLCanvasElement {
  const t = shortsTexture(reliefKit({ primary: RAISED }), number);
  const c = t.image as HTMLCanvasElement;
  t.dispose();
  const g = c.getContext('2d')!;
  const { width: W, height: H } = c;
  const rng = new Rng(number + 40);
  const list: Parameters<typeof creases>[2] = [];
  for (let i = 0; i < 26; i++) list.push([rng.next() * W, H * (0.12 + rng.next() * 0.5), (rng.next() - 0.5) * 70, H * (0.12 + rng.next() * 0.3), 8 + rng.next() * 9, 0.16]);
  // Gathers under the elastic waist.
  for (let x = 0; x < W; x += 15) list.push([x, 8, 3, 40, 5, 0.2]);
  creases(g, number, list);
  return c;
}

export function bootsRelief(): HTMLCanvasElement {
  const t = bootsTexture(reliefKit());
  const c = t.image as HTMLCanvasElement;
  t.dispose();
  const g = c.getContext('2d')!;
  // Raised strike zone, sewn panel edges and laces that stand proud and cast into each other.
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(255,255,255,0.45)';
  g.lineWidth = 7;
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    g.arc(505, 1080, 215 + i * 17, Math.PI * 1.22, Math.PI * 1.78);
    g.stroke();
  }
  for (const [y, side] of Array.from({ length: 6 }, (_, i) => [555 + i * 38, i % 2] as const)) {
    for (const [w, col] of [[24, 'rgba(0,0,0,0.7)'], [16, '#e8e8e8'], [7, '#ffffff']] as const) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(425, y + (side ? 15 : 0));
      g.lineTo(590, y + (side ? 0 : 15));
      g.stroke();
    }
  }
  g.strokeStyle = 'rgba(255,255,255,0.7)';
  g.lineWidth = 3;
  g.setLineDash([9, 7]);
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(505 + s * 100, 520);
    g.quadraticCurveTo(505 + s * 140, 720, 505 + s * 60, 830);
    g.stroke();
  }
  g.setLineDash([]);
  return c;
}
