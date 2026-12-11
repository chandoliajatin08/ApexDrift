/* Bake where the Sepang GLB already has its OWN solid wall (pit wall, armco,
 * pit-exit nose) close to the racing surface, per spline sample and per side,
 * and how far the road may be WIDENED past the painted edge on each side
 * (stopping short of those walls, of other parts of the circuit and of the
 * inside of tight corners).
 *
 * Used by Car.jsx (pull the physics wall in so the car body never clips into
 * the model's wall) and SepangTrackKit.jsx (skip the red/white kit barrier
 * there, which otherwise stacks inside/in front of the model's wall).
 *
 * Output: src/game/maps/sepangWalls.data.js
 * Run: node scripts/bake-sepang-walls.mjs */
import fs from 'fs'
import { SEPANG_TRACK as T } from '../src/game/maps/sepangTrack.data.js'

const PATH = 'public/assets/map/sepang_international_circuit_2025_layout_compressed.glb'
const WIDEN = 4     // extra asphalt past the painted edge, each side (m) — the tunable
const REACH = WIDEN + 4.5 // scan this far past the painted edge (m)
const MIN_H = 0.5   // anything this tall above the road counts as a wall (m)
const STEP = 0.25

/* ---------------- GLB decode (same as extract-track) ---------------- */
const buf = fs.readFileSync(PATH)
const jl = buf.readUInt32LE(12)
const json = JSON.parse(buf.slice(20, 20 + jl).toString('utf8'))
let p = 20 + jl, bin = null
while (p < buf.length) { const len = buf.readUInt32LE(p), t = buf.readUInt32LE(p + 4); if (t === 0x004e4942) { bin = buf.slice(p + 8, p + 8 + len); break } p += 8 + len }
const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o }
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const fromTRS = (t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) => { const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2, [sx, sy, sz] = s; return [(1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0, (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0, (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0, t[0], t[1], t[2], 1] }
const nm = (n) => n.matrix ? n.matrix.slice() : fromTRS(n.translation, n.rotation, n.scale)
const CT = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] }
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
function rd(i) {
  const a = json.accessors[i], bv = json.bufferViews[a.bufferView], [A, bpc] = CT[a.componentType], nc = NC[a.type]
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || bpc * nc
  const out = new Float64Array(a.count * nc)
  for (let k = 0; k < a.count; k++) { const off = base + k * stride; for (let c = 0; c < nc; c++) out[k * nc + c] = new A(bin.buffer, bin.byteOffset + off + c * bpc, 1)[0] }
  return { data: out, count: a.count, nc }
}
/* every triangle of the scene in game space (drop applied), bucketed on a 4 m XZ grid */
const tris = []
function walk(ni, par) {
  const n = json.nodes[ni], w = mul(par, nm(n))
  if (n.mesh != null) for (const pr of json.meshes[n.mesh].primitives) {
    if (pr.attributes.POSITION == null) continue
    const pos = rd(pr.attributes.POSITION)
    const W = new Float64Array(pos.count * 3)
    for (let k = 0; k < pos.count; k++) {
      const x = pos.data[k * 3], y = pos.data[k * 3 + 1], z = pos.data[k * 3 + 2]
      W[k * 3] = w[0] * x + w[4] * y + w[8] * z + w[12]
      W[k * 3 + 1] = w[1] * x + w[5] * y + w[9] * z + w[13] - T.drop
      W[k * 3 + 2] = w[2] * x + w[6] * y + w[10] * z + w[14]
    }
    const idx = pr.indices != null ? rd(pr.indices).data : Array.from({ length: pos.count }, (_, i) => i)
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3
      tris.push([W[a], W[a + 1], W[a + 2], W[b], W[b + 1], W[b + 2], W[c], W[c + 1], W[c + 2]])
    }
  }
  for (const c of (n.children || [])) walk(c, w)
}
for (const r of json.scenes[json.scene || 0].nodes) walk(r, ident())

const C = 4, grid = new Map(), big = []
const key = (cx, cz) => cx * 100000 + cz
tris.forEach((r, t) => {
  const x0 = Math.floor(Math.min(r[0], r[3], r[6]) / C), x1 = Math.floor(Math.max(r[0], r[3], r[6]) / C)
  const z0 = Math.floor(Math.min(r[2], r[5], r[8]) / C), z1 = Math.floor(Math.max(r[2], r[5], r[8]) / C)
  if ((x1 - x0) * (z1 - z0) > 400) { big.push(t); return } // huge terrain tris: always tested
  for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) {
    const k = key(a, b)
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push(t)
  }
})
/* heights of every surface on the vertical line through (x, z) */
function heights(x, z) {
  const out = []
  for (const t of (grid.get(key(Math.floor(x / C), Math.floor(z / C))) || []).concat(big)) {
    const r = tris[t]
    const d = (r[3] - r[0]) * (r[8] - r[2]) - (r[6] - r[0]) * (r[5] - r[2])
    if (Math.abs(d) < 1e-9) continue
    const w1 = ((r[3] - x) * (r[8] - z) - (r[6] - x) * (r[5] - z)) / d
    const w2 = ((r[6] - x) * (r[2] - z) - (r[0] - x) * (r[8] - z)) / d
    const w3 = 1 - w1 - w2
    if (w1 >= -1e-6 && w2 >= -1e-6 && w3 >= -1e-6) out.push(w1 * r[1] + w2 * r[4] + w3 * r[7])
  }
  return out
}

/* ---------------- scan both sides of every sample ---------------- */
const P = T.pts, N = T.n
const pos = new Array(N).fill(0), neg = new Array(N).fill(0)
for (let i = 0; i < N; i++) {
  const a = P[(i - 1 + N) % N], b = P[(i + 1) % N]
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1
  const nx = -(b[2] - a[2]) / l, nz = (b[0] - a[0]) / l // same normal as state.js normalAt
  for (const [side, out] of [[1, pos], [-1, neg]]) {
    for (let s = T.hw[i]; s <= T.hw[i] + REACH; s += STEP) {
      const yRoad = P[i][1] + T.bank[i] * s * side
      const h = heights(P[i][0] + nx * s * side, P[i][2] + nz * s * side)
      if (h.some((y) => y - yRoad > MIN_H && y - yRoad < 4)) { out[i] = +(s - T.hw[i]).toFixed(2); break }
    }
  }
}
/* ---------------- widening per side ---------------- */
const tangent = (i) => {
  const a = P[(i - 1 + N) % N], b = P[(i + 1) % N]
  const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1
  return [(b[0] - a[0]) / l, (b[2] - a[2]) / l]
}
const ext = { pos: new Array(N).fill(WIDEN), neg: new Array(N).fill(WIDEN) }
for (let i = 0; i < N; i++) {
  const [tx, tz] = tangent(i), nx = -tz, nz = tx
  // inside of a corner: keep the new edge well inside the turn radius
  const [px, pz] = tangent((i - 2 + N) % N), [qx, qz] = tangent((i + 2) % N)
  const turn = Math.asin(Math.max(-1, Math.min(1, px * qz - pz * qx))) // + = toward -normal? measured below
  const ds = 4 * 5.0
  const R = Math.abs(turn) > 1e-4 ? ds / Math.abs(turn) : 1e9
  for (const [side, arr, wallArr] of [[1, ext.pos, pos], [-1, ext.neg, neg]]) {
    let e = WIDEN
    if (wallArr[i]) e = Math.min(e, wallArr[i] - 1.6) // stop short of the model's own wall
    // centre of curvature side: the normal side the tangent rotates toward
    const inner = Math.sign(-(px * qz - pz * qx)) === side
    if (inner) e = Math.min(e, 0.7 * R - T.hw[i])
    // never reach toward another stretch of the circuit (parallel straights)
    for (let s = T.hw[i]; s <= T.hw[i] + e + 3; s += 0.5) {
      const x = P[i][0] + nx * s * side, z = P[i][2] + nz * s * side
      let hit = false
      for (let j = 0; j < N; j += 1) {
        const ring = Math.min(Math.abs(i - j), N - Math.abs(i - j))
        if (ring < 30) continue
        const dx = P[j][0] - x, dz = P[j][2] - z
        if (dx * dx + dz * dz < (T.hw[j] + 3) ** 2) { hit = true; break }
      }
      if (hit) { e = Math.min(e, (s - 3) - T.hw[i]); break }
    }
    arr[i] = Math.max(0, e)
  }
}
// smooth: no width steps — local minimum over ±4 samples, then a ±4 average
for (const k of ['pos', 'neg']) {
  const a = ext[k], m = a.map((_, i) => Math.min(...Array.from({ length: 9 }, (_, d) => a[(i + d - 4 + N) % N])))
  ext[k] = m.map((_, i) => +(Array.from({ length: 9 }, (_, d) => m[(i + d - 4 + N) % N]).reduce((x, y) => x + y) / 9).toFixed(2))
}
const avg = (a) => (a.reduce((x, y) => x + y) / a.length).toFixed(2)
console.log(`widening: +side avg ${avg(ext.pos)} m (full on ${ext.pos.filter((v) => v >= WIDEN - 0.01).length}), -side avg ${avg(ext.neg)} m (full on ${ext.neg.filter((v) => v >= WIDEN - 0.01).length}) of ${N}`)

const count = (a) => a.filter((v) => v > 0).length
console.log(`walls within ${REACH} m of the painted edge: +side ${count(pos)}, -side ${count(neg)} samples`)

const OUT = 'src/game/maps/sepangWalls.data.js'
fs.writeFileSync(OUT, `/* AUTO-GENERATED by scripts/bake-sepang-walls.mjs — do not edit.
 * Per spline sample of SEPANG_TRACK: distance (m) from the painted edge to the
 * GLB's own wall on the +normal (pos) / -normal (neg) side, 0 = none within ${REACH} m.
 * SEPANG_EXT: widened asphalt per side (WIDEN = ${WIDEN} m where there is room). */
export const SEPANG_WALLS = ${JSON.stringify({ pos, neg })}
/* extra asphalt (m) past the painted edge on each side — the widened road */
export const SEPANG_EXT = ${JSON.stringify(ext)}
`)
console.log(`wrote ${OUT}`)
