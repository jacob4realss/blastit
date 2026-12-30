// How far a planted boot moves at each pace, and in which part of the stride.
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { Clips } from '../../src/animation/clips';
import { OutfieldMotion } from '../../src/animation/outfieldMotion';
import { Footballer } from '../../src/football/footballer';
import { CLUBS } from '../../src/football/squads';
export function main() {
  const b = readFileSync('public/assets/motion/clips.glb');
  const clips = new Clips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  const rig = JSON.parse(readFileSync('public/assets/characters/striker_a.rig.json', 'utf8'));
  for (const v of [1.5, 3.4, 5, 6, 8.5]) {
    const info = CLUBS[0].squad[6]!;
    const p = new Footballer(0, 6, info, { role: info.role, side: 0, depth: 0 } as never);
    p.place(0, 20, 0);
    const m = new OutfieldMotion(rig, 1, 6, clips, info) as any;
    const w = { ball: new Vector3(0, 0.11, 90), ballVel: new Vector3(), time: 0, dive: null, hands: false, live: true, owner: false, meant: false, alert: false };
    const was = new Vector3(); let down = false; const bins: Record<string, number[]> = {}; let start = new Vector3(), max = 0;
    for (let i = 0; i < 960; i++) {
      p.toward(p.x, p.z + 5, v); p.move(1 / 120); w.time += 1 / 120; m.update(1 / 120, p, w);
      const at = m.rig.pos[m.rig.b.L.toe]; const pin = m.pose.foot.L.pin === 1;
      if (pin && down && i > 300) { const s = Math.hypot(at.x - was.x, at.z - was.z) * 120; (bins[(p.stride * 20 | 0) / 20] ??= []).push(s); max = Math.max(max, start.distanceTo(at)); }
      if (pin && !down) start.copy(at);
      down = pin; was.copy(at);
    }
    console.log(v, 'furthest from landing', (max * 100).toFixed(1), 'cm |', Object.entries(bins).sort((a, b) => +a[0] - +b[0]).map(([k, a]) => `${k}:${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2)}`).join(' '));
  }
}
