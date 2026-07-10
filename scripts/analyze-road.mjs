/* Per-mesh top-down TRIANGLE rasterization of the Sepang GLB.
 * Goal: identify exactly which Object_N meshes form the asphalt racing ribbon
 * (vs run-off, grass, kerbs, buildings). Writes:
 *   debug/road_mesh_<id>.png   — filled footprint of each big mesh
 *   debug/road_mosaic.png      — 6-across contact sheet of the candidates
 * and prints ribbon metrics (area, est. width, hole count) + material color.
 * Run: node scripts/analyze-road.mjs */
import fs from 'fs'
import zlib from 'zlib'

const PATH = 'public/assets/map/sepang_international_circuit_2025_layout_compressed.glb'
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
  for (let k = 0; k < a.count; k++) {
    const off = base + k * stride
    for (let c = 0; c < nc; c++) out[k * nc + c] = new A(bin.buffer, bin.byteOffset + off + c * bpc, 1)[0]
  }
  return { data: out, count: a.count, nc }
}

/* collect world-space triangles PER MESH */
const scene = json.scenes[json.scene || 0]
const meshTris = new Map() // meshIdx -> Float64Array flat [x,y,z]*3 per tri
const meshMat = new Map()  // meshIdx -> set of material indices
function walk(ni, par) {
  const n = json.nodes[ni], w = mul(par, nm(n))
  if (n.mesh != null) {
    const tris = []
    const mats = new Set()
    for (const pr of (json.meshes[n.mesh].primitives || [])) {
      if (pr.attributes.POSITION == null) continue
      if (pr.material != null) mats.add(pr.material)
      const pos = rd(pr.attributes.POSITION)
      const world = new Float64Array(pos.count * 3)
      for (let k = 0; k < pos.count; k++) {
        const x = pos.data[k * 3], y = pos.data[k * 3 + 1], z = pos.data[k * 3 + 2]
        world[k * 3] = w[0] * x + w[4] * y + w[8] * z + w[12]
        world[k * 3 + 1] = w[1] * x + w[5] * y + w[9] * z + w[13]
        world[k * 3 + 2] = w[2] * x + w[6] * y + w[10] * z + w[14]
      }
      if (pr.indices != null) {
        const idx = rd(pr.indices).data
        for (let t = 0; t < idx.length; t += 3) {
          for (const vi of [idx[t], idx[t + 1], idx[t + 2]]) tris.push(world[vi * 3], world[vi * 3 + 1], world[vi * 3 + 2])
        }
      } else {
        for (let k = 0; k < pos.count; k++) tris.push(world[k * 3], world[k * 3 + 1], world[k * 3 + 2])
      }
    }
    if (tris.length) {
      const prev = meshTris.get(n.mesh)
      meshTris.set(n.mesh, prev ? Float64Array.from([...prev, ...tris]) : Float64Array.from(tris))
      meshMat.set(n.mesh, mats)
    }
  }
  for (const c of (n.children || [])) walk(c, w)
}
for (const r of scene.nodes) walk(r, ident())

/* world bounds over all meshes */
let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
for (const tris of meshTris.values()) for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], tris[i + k]); mx[k] = Math.max(mx[k], tris[i + k]) }
const size = mx.map((v, k) => v - mn[k])
console.log('world bbox', mn.map(v => v.toFixed(1)).join(','), '->', mx.map(v => v.toFixed(1)).join(','), 'size', size.map(v => v.toFixed(1)).join(','))
const up = size.indexOf(Math.min(...size))
const pl = [0, 1, 2].filter(a => a !== up)
console.log('up axis:', 'xyz'[up])

/* --- minimal grayscale PNG writer --- */
function writePNG(path, W, H, gray) {
  const raw = Buffer.alloc(H * (W + 1))
  for (let y = 0; y < H; y++) { raw[y * (W + 1)] = 0; for (let x = 0; x < W; x++) raw[y * (W + 1) + 1 + x] = gray[y * W + x] }
  const crcTable = []
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0 }
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, cc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 0; // gray 8-bit
  fs.writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]))
}

/* rasterize one mesh's triangles into a CELL-m grid (XZ plane) */
const CELL = 2
const GW = Math.ceil(size[pl[0]] / CELL) + 2
const GH = Math.ceil(size[pl[1]] / CELL) + 2
console.log(`grid ${GW}x${GH} @ ${CELL} m`)
function rasterize(tris) {
  const g = new Uint8Array(GW * GH)
  let ymin = 1e9, ymax = -1e9, ysum = 0, yn = 0
  for (let i = 0; i < tris.length; i += 9) {
    const ax = (tris[i + pl[0]] - mn[pl[0]]) / CELL, az = (tris[i + up])
    const x1 = (tris[i + pl[0]] - mn[pl[0]]) / CELL, z1 = (tris[i + pl[1]] - mn[pl[1]]) / CELL
    const x2 = (tris[i + 3 + pl[0]] - mn[pl[0]]) / CELL, z2 = (tris[i + 3 + pl[1]] - mn[pl[1]]) / CELL
    const x3 = (tris[i + 6 + pl[0]] - mn[pl[0]]) / CELL, z3 = (tris[i + 6 + pl[1]] - mn[pl[1]]) / CELL
    ymin = Math.min(ymin, tris[i + up], tris[i + 3 + up], tris[i + 6 + up])
    ymax = Math.max(ymax, tris[i + up], tris[i + 3 + up], tris[i + 6 + up])
    ysum += tris[i + up]; yn++
    const bx0 = Math.max(0, Math.floor(Math.min(x1, x2, x3))), bx1 = Math.min(GW - 1, Math.ceil(Math.max(x1, x2, x3)))
    const bz0 = Math.max(0, Math.floor(Math.min(z1, z2, z3))), bz1 = Math.min(GH - 1, Math.ceil(Math.max(z1, z2, z3)))
    const d = (x2 - x1) * (z3 - z1) - (x3 - x1) * (z2 - z1)
    if (Math.abs(d) < 1e-12) continue
    for (let cz = bz0; cz <= bz1; cz++) for (let cx = bx0; cx <= bx1; cx++) {
      const px = cx + 0.5, pz = cz + 0.5
      const w1 = ((x2 - px) * (z3 - pz) - (x3 - px) * (z2 - pz)) / d
      const w2 = ((x3 - px) * (z1 - pz) - (x1 - px) * (z3 - pz)) / d
      const w3 = 1 - w1 - w2
      if (w1 >= -0.001 && w2 >= -0.001 && w3 >= -0.001) g[cz * GW + cx] = 1
    }
  }
  return { g, ymin, ymax, ymean: ysum / Math.max(1, yn) }
}

/* metrics: filled area, perimeter cells, hole count (complement components not touching border) */
function metrics(g) {
  let area = 0, perim = 0
  for (let z = 0; z < GH; z++) for (let x = 0; x < GW; x++) {
    if (!g[z * GW + x]) continue
    area++
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    for (const [dx, dz] of nb) {
      const nx = x + dx, nz = z + dz
      if (nx < 0 || nz < 0 || nx >= GW || nz >= GH || !g[nz * GW + nx]) { perim++; break }
    }
  }
  // holes: flood the complement from the border; remaining empty components = holes
  const seen = new Uint8Array(GW * GH)
  const q = []
  for (let x = 0; x < GW; x++) { q.push(x, (GH - 1) * GW + x) }
  for (let z = 0; z < GH; z++) { q.push(z * GW, z * GW + GW - 1) }
  for (const i of q) if (!g[i]) seen[i] = 1
  let head = 0
  while (head < q.length) {
    const i = q[head++]
    if (g[i]) continue
    const cx = i % GW, cz = (i / GW) | 0
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, nz = cz + dz
      if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue
      const ni = nz * GW + nx
      if (!g[ni] && !seen[ni]) { seen[ni] = 1; q.push(ni) }
    }
  }
  let holes = 0, holeArea = 0
  const lab = new Uint8Array(GW * GH)
  for (let i = 0; i < g.length; i++) {
    if (g[i] || seen[i] || lab[i]) continue
    holes++
    const st = [i]; lab[i] = 1
    while (st.length) {
      const c = st.pop(); holeArea++
      const cx = c % GW, cz = (c / GW) | 0
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, nz = cz + dz
        if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue
        const ni = nz * GW + nx
        if (!g[ni] && !seen[ni] && !lab[ni]) { lab[ni] = 1; st.push(ni) }
      }
    }
  }
  return { area, perim, holes, holeArea, estWidth: perim ? (2 * area / perim) * CELL : 0 }
}

/* pick candidates: biggest meshes by tri count */
const byTris = [...meshTris.entries()].map(([mi, t]) => ({ mi, tris: t, n: t.length / 9 }))
byTris.sort((a, b) => b.n - a.n)
const top = byTris.slice(0, 30)

const matInfo = (mi) => {
  const mats = [...(meshMat.get(mi) || [])]
  return mats.map((m) => {
    const mat = json.materials[m] || {}
    const pbr = mat.pbrMetallicRoughness || {}
    const c = pbr.baseColorFactor
    const tex = pbr.baseColorTexture != null ? 'tex' : '   '
    return `${mat.name || m}${c ? ` rgb(${c.slice(0, 3).map(v => Math.round(v * 255)).join(',')})` : ''} ${tex}`
  }).join(' | ')
}

console.log('\nmi   tris    area(m²) width(m) holes holeArea  Yspan  Ymean   material')
const shots = []
for (const { mi, tris, n } of top) {
  const { g, ymin, ymax, ymean } = rasterize(tris)
  const m = metrics(g)
  shots.push({ mi, g })
  console.log(
    `#${String(mi).padEnd(3)} ${String(n | 0).padStart(6)} ${String((m.area * CELL * CELL) | 0).padStart(9)} ${m.estWidth.toFixed(1).padStart(7)} ${String(m.holes).padStart(5)} ${String((m.holeArea * CELL * CELL) | 0).padStart(8)} ${(ymax - ymin).toFixed(1).padStart(7)} ${ymean.toFixed(1).padStart(6)}   ${matInfo(mi)}`
  )
  const img = new Uint8Array(GW * GH)
  for (let i = 0; i < g.length; i++) img[i] = g[i] ? 255 : 0
  writePNG(`debug/road_mesh_${mi}.png`, GW, GH, img)
}

/* contact sheet: 6 per row, each downscaled 4x */
const SW = Math.ceil(GW / 4), SH = Math.ceil(GH / 4)
const COLS = 6, ROWS = Math.ceil(shots.length / COLS)
const sheet = new Uint8Array(COLS * SW * ROWS * SH)
shots.forEach(({ g }, i) => {
  const cx = (i % COLS) * SW, cy = ((i / COLS) | 0) * SH
  for (let z = 0; z < SH; z++) for (let x = 0; x < SW; x++) {
    let v = 0
    for (let dz = 0; dz < 4; dz++) for (let dx = 0; dx < 4; dx++) {
      const gx = x * 4 + dx, gz = z * 4 + dz
      if (gx < GW && gz < GH && g[gz * GW + gx]) v = 255
    }
    sheet[(cy + z) * COLS * SW + cx + x] = v
  }
})
writePNG('debug/road_mosaic.png', COLS * SW, ROWS * SH, sheet)
console.log(`\nwrote debug/road_mosaic.png (order row-major: ${shots.map(s => '#' + s.mi).join(' ')})`)
