/** Smooth normals from triangles; `weld` holds pairs whose first number is the vertex a seam copy belongs to. */
function normals(pos: Float32Array, index: Uint16Array, weld: Uint16Array): Float32Array {
  const out = new Float32Array(pos.length);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]! * 3;
    const b = index[t + 1]! * 3;
    const c = index[t + 2]! * 3;
    const ux = pos[b]! - pos[a]!;
    const uy = pos[b + 1]! - pos[a + 1]!;
    const uz = pos[b + 2]! - pos[a + 2]!;
    const vx = pos[c]! - pos[a]!;
    const vy = pos[c + 1]! - pos[a + 1]!;
    const vz = pos[c + 2]! - pos[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const v = weld[index[t + k]! * 2]! * 3;
      out[v]! += nx;
      out[v + 1]! += ny;
      out[v + 2]! += nz;
    }
  }
  for (let i = 0; i < out.length / 3; i++) {
    const v = weld[i * 2]! * 3;
    const l = Math.hypot(out[v]!, out[v + 1]!, out[v + 2]!) || 1;
    out[i * 3] = out[v]! / l;
    out[i * 3 + 1] = out[v + 1]! / l;
    out[i * 3 + 2] = out[v + 2]! / l;
  }
  return out;
}

/** The stored fine normals, turned by as much as this person's surface differs from the reference body's. */
export function lifted(fine: Int8Array, flat: Float32Array, pos: Float32Array, index: Uint16Array, weld: Uint16Array): Int8Array {
  const now = normals(pos, index, weld);
  const out = new Int8Array(fine.length);
  for (let i = 0; i < flat.length / 3; i++) {
    const x = fine[i * 4]! / 127 + now[i * 3]! - flat[i * 3]!;
    const y = fine[i * 4 + 1]! / 127 + now[i * 3 + 1]! - flat[i * 3 + 1]!;
    const z = fine[i * 4 + 2]! / 127 + now[i * 3 + 2]! - flat[i * 3 + 2]!;
    const l = 127 / (Math.hypot(x, y, z) || 1);
    out[i * 4] = x * l;
    out[i * 4 + 1] = y * l;
    out[i * 4 + 2] = z * l;
  }
  return out;
}
lifted.normals = normals;
