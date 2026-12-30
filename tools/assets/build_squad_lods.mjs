// Second half of tools/assets/build_squad.py: four levels of detail for each family of match bodies, packed.
//   node tools/assets/build_squad_lods.mjs <work dir>
// Writes public/assets/characters/{outfield,keeper}.glb (levels 1 to 3, always loaded) and {outfield,keeper}_near.glb
// (level 0, fetched when a camera first comes close). They are GLB containers whose run table is in the JSON's extras;
// src/characters/body.ts reads them. Every level has its own vertices; the seven body shapes and eleven faces are
// stored as offsets from the reference body, so any mix of them can be made for a player.
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptEncoder as E, MeshoptSimplifier as S } from 'meshoptimizer';

const OUT = 'public/assets/characters/';
const work = process.argv[2];
if (!work) throw new Error('work directory?');
await Promise.all([S.ready, E.ready]);
S.useExperimentalFeatures = true;

/** Triangles wanted per part, closest first. */
const WANT = {
  jersey: [9500, 3400, 1250, 400], shorts: [4200, 1450, 520, 180], socks: [3000, 1000, 340, 110], boots: [9999, 1500, 420, 130], studs: [999, 240, 0, 0],
  eyes: [1000, 260, 72, 0], hair: [9999, 1500, 640, 240], brows: [999, 96, 40, 0], face: [9999, 3400, 1000, 250], skin: [7000, 2300, 720, 230], gloves: [9999, 1900, 560, 170],
};
const SCALE = 16384; // steps per metre
const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);

for (const family of ['outfield', 'keeper']) {
  const h = JSON.parse(readFileSync(`${work}/${family}.json`));
  const raw = readFileSync(`${work}/${family}.bin`);
  const get = (k, T) => new T(raw.buffer.slice(raw.byteOffset + h.arrays[k][0], raw.byteOffset + h.arrays[k][0] + h.arrays[k][1] * T.BYTES_PER_ELEMENT));
  const uv = get('uv', Float32Array), normal = get('normal', Float32Array), joints = get('joints', Uint8Array), weights = get('weights', Uint8Array), aux = get('aux', Uint8Array), weld = get('weld', Uint32Array), index = get('index', Uint32Array);
  const shapes = h.shapes.map((_, i) => get(`shape${i}`, Float32Array));
  const faces = Array.from({ length: h.faces }, (_, i) => get(`face${i}`, Float32Array));
  const ref = shapes[h.shapes.findIndex((s) => s.name === h.ref)];
  const files = [[], []];
  const at = [0, 0];
  const add = (file, enc, count, stride) => {
    const b = pad(Buffer.from(enc));
    files[file].push(b);
    const run = [at[file], enc.length, count, stride];
    at[file] += b.length;
    return run;
  };
  const levels = [];
  for (let level = 0; level < 4; level++) {
    const map = new Map();
    const order = [];
    const idx = [];
    const parts = [];
    for (const p of h.parts) {
      const want = WANT[p.name.split(':')[0]][level];
      if (!want) continue;
      const first = p.first, n = p.vertices;
      const I = Uint32Array.from(index.subarray(p.start * 3, (p.start + p.count) * 3), (v) => v - first);
      let out = I;
      if (p.count > want) {
        const attr = new Float32Array(n * 5);
        for (let i = 0; i < n; i++) attr.set([normal[(first + i) * 3], normal[(first + i) * 3 + 1], normal[(first + i) * 3 + 2], uv[(first + i) * 2], uv[(first + i) * 2 + 1]], i * 5);
        const soft = p.name === 'face' ? 0.5 : 0.25;
        const P = ref.slice(first * 3, (first + n) * 3);
        [out] = S.simplifyWithAttributes(I, P, 3, attr, 5, [soft, soft, soft, 0.6, 0.6], null, want * 3, 1, p.name.startsWith('hair') ? ['Permissive'] : []);
        if (out.length / 3 > want * 1.35) [out] = S.simplifySloppy(I, P, 3, null, want * 3, 1);
      }
      const start = idx.length;
      for (const v of out) {
        let k = map.get(v + first);
        if (k === undefined) map.set(v + first, (k = order.length)), order.push(v + first);
        idx.push(k);
      }
      parts.push({ name: p.name, start, count: out.length });
    }
    const n = order.length;
    if (n > 65535) throw new Error('too many vertices');
    // Cache order inside each part, so parts stay contiguous.
    const near = level === 0 ? 1 : 0;
    const gather = (src, w, T, stride, f = (v) => v) => {
      const a = new T(n * stride);
      order.forEach((v, i) => { for (let c = 0; c < w; c++) a[i * stride + c] = f(src[v * w + c]); });
      return add(near, E.encodeVertexBuffer(new Uint8Array(a.buffer), n, stride * T.BYTES_PER_ELEMENT), n, stride * T.BYTES_PER_ELEMENT);
    };
    const reps = new Map();
    const group = new Uint16Array(n * 2);
    order.forEach((v, i) => { const w = weld[v]; if (!reps.has(w)) reps.set(w, i); group[i * 2] = reps.get(w); });
    const q = (v) => Math.round(v * SCALE);
    const offsets = (list) => list.map((src) => {
      const a = new Int16Array(n * 4);
      let any = 0;
      order.forEach((v, i) => { for (let c = 0; c < 3; c++) { a[i * 4 + c] = q(src === ref || faces.includes(src) ? src[v * 3 + c] : src[v * 3 + c] - ref[v * 3 + c]); any |= a[i * 4 + c]; } });
      return any ? add(near, E.encodeVertexBuffer(new Uint8Array(a.buffer), n, 8), n, 8) : null;
    });
    const head = {
      vertices: n, triangles: idx.length / 3, parts, file: near,
      uv: gather(uv, 2, Uint16Array, 2, (v) => Math.round(v * 65535)), normal: gather(normal, 3, Int8Array, 4, (v) => Math.round(v * 127)),
      joints: gather(joints, 4, Uint8Array, 4), weights: gather(weights, 4, Uint8Array, 4), aux: gather(aux, 4, Uint8Array, 4),
      weld: add(near, E.encodeVertexBuffer(new Uint8Array(group.buffer), n, 4), n, 4),
      shapes: offsets(shapes), faces: offsets(faces),
    };
    const ib = Uint16Array.from(idx);
    head.index = add(near, E.encodeIndexBuffer(new Uint8Array(ib.buffer), ib.length, 2), ib.length, 2);
    levels.push(head);
    const worn = parts.filter((p) => !p.name.startsWith('hair') || p.name === `hair:${h.hairs[0]}`).reduce((s, p) => s + p.count / 3, 0);
    console.log(family, 'level', level, 'triangles worn', worn, 'vertices', n, parts.map((p) => `${p.name} ${p.count / 3}`).join(', '));
  }
  const { arrays, vertices, parts, faces: many, ...rest } = h;
  for (const near of [0, 1]) {
    const data = Buffer.concat(files[near]);
    const extras = near ? {} : { ...rest, faces: many, scale: SCALE, levels };
    const text = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: data.length }], extras }));
    const gap = Buffer.alloc((4 - (text.length % 4)) % 4, 32);
    const json = text.length + gap.length;
    const u32 = (...v) => Buffer.from(new Uint32Array(v).buffer);
    // "glTF", version, total; length, "JSON"; length, "BIN\0".
    const file = Buffer.concat([u32(0x46546c67, 2, 28 + json + data.length, json, 0x4e4f534a), text, gap, u32(data.length, 0x004e4942), data]);
    writeFileSync(`${OUT}${family}${near ? '_near' : ''}.glb`, file);
    console.log(' ', `${family}${near ? '_near' : ''}.glb`, Math.round(file.length / 1024), 'KB');
  }
}
