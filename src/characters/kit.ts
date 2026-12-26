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
export function jerseyTexture(team: Team, kit: KitColors, name: string, number: number, box: [number, number, number]): CanvasTexture {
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
    }
    // Collar
    for (const b of [false, true]) {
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
    at(0, 1.27, false, () => g.fillText(String(number), 0, 0));
    g.font = `800 ${0.27 * sy}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    at(0, 1.2, true, () => g.fillText(String(number), 0, 0));
    g.font = `700 ${0.058 * sy}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    const last = (name.split(' ').pop() ?? name).toUpperCase();
    at(0, 1.405, true, () => g.fillText(last, 0, 0, 0.32 * sy));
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

export function shortsTexture(kit: KitColors, number: number): CanvasTexture {
  return colorTexture(1024, 512, (g, W, H) => {
    g.fillStyle = kit.shorts;
    g.fillRect(0, 0, W, H);
    g.fillStyle = kit.accent === kit.shorts ? kit.primary : kit.accent;
    for (const x of [0, 0.5, 1]) g.fillRect(x * W - 12, 0, 24, H);
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(0, 0, W, 26);
    g.fillStyle = kit.shorts === '#d5482a' ? kit.primary : kit.text;
    g.font = '800 74px "Barlow Condensed", "Arial Narrow", sans-serif';
    g.textAlign = 'center';
    g.fillText(String(number), W * 0.13, H * 0.72);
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
