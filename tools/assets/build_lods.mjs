// Match-distance versions of the four bodies: every part merged into one mesh with one texture sheet, in two
// levels of detail. Input: public/assets/characters/*.glb. Output: *_lod.glb next to them:
// a GLB container (so any host serves it) whose own run table is in the JSON's extras; src/characters/figure.ts reads it.
// Run: node tools/assets/build_lods.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier as S } from 'meshoptimizer';

const DIR = 'public/assets/characters/';
/** Where each part sits on the sheet: u, v, width, height. Keep in step with src/characters/sheet.ts. */
export const SHEET = { jersey: [0, 0, 1, 0.5], shorts: [0, 0.5, 0.5, 0.25], skin: [0.5, 0.5, 0.5, 0.5], socks: [0, 0.75, 0.125, 0.25], boots: [0.125, 0.75, 0.125, 0.25], hair: [0.25, 0.75, 0.125, 0.25], eyes: [0.375, 0.75, 0.125, 0.125], gloves: [0.375, 0.875, 0.0625, 0.125], brows: [0.4375, 0.875, 0.0625, 0.125] };
/** Triangles wanted per part, near and far. */
const WANT = { jersey: [2300, 420], shorts: [900, 180], skin: [3000, 520], socks: [420, 100], boots: [620, 130], hair: [1400, 420], eyes: [260, 0], gloves: [900, 200], brows: [192, 0] };
await S.ready;
S.useExperimentalFeatures = true;

for (const body of ['striker_a', 'striker_b', 'keeper_a', 'keeper_b']) {
  const b = readFileSync(`${DIR}${body}.glb`);
  const n = b.readUInt32LE(12);
  const j = JSON.parse(b.slice(20, 20 + n));
  const bin = b.buffer.slice(b.byteOffset + 28 + n, b.byteOffset + b.length);
  const read = (i) => {
    const a = j.accessors[i];
    const v = j.bufferViews[a.bufferView];
    const T = { 5126: Float32Array, 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
    const k = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    if (v.byteStride && v.byteStride !== k * T.BYTES_PER_ELEMENT) throw new Error('interleaved');
    return new T(bin.slice(at, at + a.count * k * T.BYTES_PER_ELEMENT));
  };
  const levels = [];
  for (const level of [0, 1]) {
    const pos = [], nor = [], uv = [], joints = [], weights = [], index = [];
    for (const m of j.meshes)
      for (const p of m.primitives) {
        const name = j.materials[p.material].name;
        const want = WANT[name]?.[level];
        if (!want) continue;
        const P = read(p.attributes.POSITION), N = read(p.attributes.NORMAL), U = read(p.attributes.TEXCOORD_0), J = read(p.attributes.JOINTS_0), W = read(p.attributes.WEIGHTS_0);
        const I = new Uint32Array(read(p.indices));
        const attr = new Float32Array((P.length / 3) * 5);
        for (let i = 0; i < P.length / 3; i++) attr.set([N[i * 3], N[i * 3 + 1], N[i * 3 + 2], U[i * 2], U[i * 2 + 1]], i * 5);
        let out = I;
        if (I.length / 3 > want) {
          [out] = S.simplifyWithAttributes(I, P, 3, attr, 5, [0.25, 0.25, 0.25, 1, 1], null, want * 3, 1, name === 'hair' ? ['Permissive'] : []);
          if (out.length / 3 > want * 1.3) [out] = S.simplifySloppy(I, P, 3, null, want * 3, 1);
        }
        const box = SHEET[name];
        const map = new Map();
        let lo = [9, 9], hi = [-9, -9];
        for (const v of out) {
          let k = map.get(v);
          if (k === undefined) {
            map.set(v, (k = pos.length / 3));
            pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
            nor.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]);
            const u = [U[v * 2], U[v * 2 + 1]];
            for (const c of [0, 1]) (lo[c] = Math.min(lo[c], u[c])), (hi[c] = Math.max(hi[c], u[c]));
            // Half a texel of margin keeps neighbours on the sheet from bleeding in.
            uv.push(...[0, 1].map((c) => box[c] + (0.004 + Math.min(1, Math.max(0, u[c])) * 0.992) * box[c + 2]));
            joints.push(...J.subarray(v * 4, v * 4 + 4));
            weights.push(...W.subarray(v * 4, v * 4 + 4));
          }
          index.push(k);
        }
        if (lo[0] < -0.01 || lo[1] < -0.01 || hi[0] > 1.01 || hi[1] > 1.01) console.log(`  ${body} ${name}: uv ${lo} .. ${hi}`);
      }
    levels.push({ pos, nor, uv, joints, weights, index });
    console.log(body, level, 'triangles', index.length / 3, 'vertices', pos.length / 3);
  }
  // Positions in 1/8 mm... enough: 16-bit over a 4 m cube. Normals 8-bit, texture coordinates 16-bit.
  const parts = [];
  const head = { extras: j.asset.extras, levels: [] };
  let at = 0;
  const add = (t) => {
    const buf = Buffer.from(t.buffer, t.byteOffset, t.byteLength);
    const pad = (4 - (buf.length % 4)) % 4;
    const from = at;
    parts.push(buf, Buffer.alloc(pad));
    at += buf.length + pad;
    return [from, t.length];
  };
  for (const l of levels)
    head.levels.push({
      position: add(Int16Array.from(l.pos, (v) => Math.round((v / 2) * 32767))),
      normal: add(Int8Array.from(l.nor, (v) => Math.round(v * 127))),
      uv: add(Uint16Array.from(l.uv, (v) => Math.round(v * 65535))),
      joints: add(Uint8Array.from(l.joints)),
      weights: add(Uint8Array.from(l.weights)),
      index: add(Uint16Array.from(l.index)),
    });
  // Bind transforms, so the skeleton is known without the full model.
  const ib = read(j.skins[0].inverseBindMatrices);
  head.inverse = add(ib);
  const data = Buffer.concat(parts);
  const text = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: data.length }], extras: head }));
  const pad = Buffer.alloc((4 - (text.length % 4)) % 4, 32);
  const json = text.length + pad.length;
  const u32 = (...v) => Buffer.from(new Uint32Array(v).buffer);
  // "glTF", version, total; length, "JSON"; length, "BIN\0".
  writeFileSync(`${DIR}${body}_lod.glb`, Buffer.concat([u32(0x46546c67, 2, 28 + json + data.length, json, 0x4e4f534a), text, pad, u32(data.length, 0x004e4942), data]));
}
