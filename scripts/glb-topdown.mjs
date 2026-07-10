/* Offline top-down footprint of the Sepang GLB — decodes vertex positions
 * (handles KHR_mesh_quantization via node world matrices), applies the same
 * normalization SepangWorld.jsx uses, projects to XZ, and prints an ASCII
 * density map. No browser / no WebGL — used to trace the racing line.
 * Run: node scripts/glb-topdown.mjs */
import fs from 'fs'

const PATH = 'public/assets/map/sepang_international_circuit_2025_layout_compressed.glb'
const buf = fs.readFileSync(PATH)

// --- GLB chunks ---
const jsonLen = buf.readUInt32LE(12)
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'))
let p = 20 + jsonLen
let bin = null
while (p < buf.length) {
  const len = buf.readUInt32LE(p), type = buf.readUInt32LE(p + 4)
  if (type === 0x004e4942) { bin = buf.slice(p + 8, p + 8 + len); break } // 'BIN\0'
  p += 8 + len
}

// --- minimal mat4 (column-major, gl style) ---
const mul = (a, b) => {
  const o = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  }
  return o
}
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const fromTRS = (t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) => {
  const [x, y, z, w] = q
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2
  const yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  const [sx, sy, sz] = s
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    t[0], t[1], t[2], 1,
  ]
}
const nodeMatrix = (n) => n.matrix ? n.matrix.slice() : fromTRS(n.translation, n.rotation, n.scale)
const apply = (m, x, y, z) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
]

// --- accessor reader ---
const CT = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] }
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
function readAccessor(i) {
  const a = json.accessors[i]
  const bv = json.bufferViews[a.bufferView]
  const [Arr, bpc] = CT[a.componentType]
  const nc = NC[a.type]
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0)
  const stride = bv.byteStride || bpc * nc
  const out = []
  for (let k = 0; k < a.count; k++) {
    const off = base + k * stride
    const v = []
    for (let c = 0; c < nc; c++) v.push(new Arr(bin.buffer, bin.byteOffset + off + c * bpc, 1)[0])
    out.push(v)
  }
  return out
}

// --- collect world-space vertices from the whole scene graph ---
const scene = json.scenes[json.scene || 0]
const verts = [] // [x,y,z] world (glTF Y-up)
function walk(nodeIdx, parent) {
  const n = json.nodes[nodeIdx]
  const world = mul(parent, nodeMatrix(n))
  if (n.mesh != null) {
    for (const prim of (json.meshes[n.mesh].primitives || [])) {
      if (prim.attributes.POSITION == null) continue
      for (const v of readAccessor(prim.attributes.POSITION)) {
        verts.push(apply(world, v[0], v[1], v[2]))
      }
    }
  }
  for (const c of (n.children || [])) walk(c, world)
}
for (const r of scene.nodes) walk(r, ident())

// --- world bbox ---
let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
for (const v of verts) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]) }
const size = mx.map((v, k) => v - mn[k])
console.log('world verts:', verts.length)
console.log('world bbox min:', mn.map((v) => v.toFixed(1)).join(','), 'max:', mx.map((v) => v.toFixed(1)).join(','))
console.log('world size (x,y,z):', size.map((v) => v.toFixed(1)).join(','))

// The runtime up-axis is whichever world axis is *thinnest* (the track is flat).
const upAxis = size.indexOf(Math.min(...size))
const planar = [0, 1, 2].filter((a) => a !== upAxis)
console.log('detected up-axis =', 'xyz'[upAxis], '-> ground plane axes =', planar.map((a) => 'xyz'[a]).join(','))

// isolate the track surface: keep vertices inside an absolute up-axis band.
// (Sepang's asphalt sits ~Y100-110; foundations at Y0 and grandstands >Y120.)
const bandLo = Number(process.argv[2] ?? 98)
const bandHi = Number(process.argv[3] ?? 112)
const near = verts.filter((v) => v[upAxis] >= bandLo && v[upAxis] <= bandHi)
console.log(`band ${bandLo}..${bandHi} on ${'xyz'[upAxis]}: ${near.length} of ${verts.length} verts`)

// --- ASCII top-down density on the two ground axes ---
const W = 120, H = 60
const a0 = planar[0], a1 = planar[1]
const s0 = size[a0], s1 = size[a1]
const grid = Array.from({ length: H }, () => new Array(W).fill(0))
for (const v of near) {
  const u = Math.floor(((v[a0] - mn[a0]) / s0) * (W - 1))
  const w = Math.floor(((v[a1] - mn[a1]) / s1) * (H - 1))
  grid[w][u]++
}
let maxd = 0
for (const row of grid) for (const c of row) maxd = Math.max(maxd, c)
const thresh = Number(process.argv[4] ?? 0.12) * maxd // only show the densest cells (asphalt)
const ramp = ' .:-=+*#%@'
console.log(`\ntop-down (${'xyz'[a0]} →, ${'xyz'[a1]} ↓), densest=${maxd}, thresh=${thresh.toFixed(0)}:`)
for (const row of grid) {
  console.log(row.map((c) => c < thresh ? ' ' : ramp[Math.min(ramp.length - 1, 1 + Math.floor((c / maxd) * (ramp.length - 2)))]).join(''))
}
