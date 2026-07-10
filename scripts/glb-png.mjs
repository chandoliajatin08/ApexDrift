/* Offline top-down PNG of the Sepang road surface. Decodes vertex positions
 * (KHR_mesh_quantization via node world matrices), keeps the asphalt Y-band,
 * and rasterizes a top-down heatmap to a real PNG — no browser / no GPU — so the
 * racing line can be traced from the image. Run: node scripts/glb-png.mjs [loY hiY] */
import fs from 'fs'
import zlib from 'zlib'

const PATH = 'public/assets/map/sepang_international_circuit_2025_layout_compressed.glb'
const buf = fs.readFileSync(PATH)
const jsonLen = buf.readUInt32LE(12)
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'))
let p = 20 + jsonLen, bin = null
while (p < buf.length) { const len = buf.readUInt32LE(p), t = buf.readUInt32LE(p + 4); if (t === 0x004e4942) { bin = buf.slice(p + 8, p + 8 + len); break } p += 8 + len }

const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o }
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const fromTRS = (t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) => { const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2, [sx, sy, sz] = s; return [(1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0, (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0, (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0, t[0], t[1], t[2], 1] }
const nm = (n) => n.matrix ? n.matrix.slice() : fromTRS(n.translation, n.rotation, n.scale)
const CT = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] }
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
function rd(i) { const a = json.accessors[i], bv = json.bufferViews[a.bufferView], [A, bpc] = CT[a.componentType], nc = NC[a.type], base = (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || bpc * nc, out = []; for (let k = 0; k < a.count; k++) { const off = base + k * stride, v = []; for (let c = 0; c < nc; c++) v.push(new A(bin.buffer, bin.byteOffset + off + c * bpc, 1)[0]); out.push(v) } return out }

const scene = json.scenes[json.scene || 0]
const verts = []
function walk(ni, par) { const n = json.nodes[ni], w = mul(par, nm(n)); if (n.mesh != null) for (const pr of (json.meshes[n.mesh].primitives || [])) { if (pr.attributes.POSITION == null) continue; for (const v of rd(pr.attributes.POSITION)) verts.push([w[0] * v[0] + w[4] * v[1] + w[8] * v[2] + w[12], w[1] * v[0] + w[5] * v[1] + w[9] * v[2] + w[13], w[2] * v[0] + w[6] * v[1] + w[10] * v[2] + w[14]]) } for (const c of (n.children || [])) walk(c, w) }
for (const r of scene.nodes) walk(r, ident())

let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
for (const v of verts) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]) }
const size = mx.map((v, k) => v - mn[k])
const up = size.indexOf(Math.min(...size)), pl = [0, 1, 2].filter((a) => a !== up)
const loY = Number(process.argv[2] ?? 99), hiY = Number(process.argv[3] ?? 111)
const near = verts.filter((v) => v[up] >= loY && v[up] <= hiY)
console.log(`verts=${verts.length} road-band(${loY}..${hiY})=${near.length} ground=${pl.map(a=>'xyz'[a]).join(',')} up=${'xyz'[up]}`)
console.log(`ground extent: ${'xyz'[pl[0]]} ${mn[pl[0]].toFixed(0)}..${mx[pl[0]].toFixed(0)}  ${'xyz'[pl[1]]} ${mn[pl[1]].toFixed(0)}..${mx[pl[1]].toFixed(0)}`)

// rasterize density
const W = 700, H = 540, a0 = pl[0], a1 = pl[1]
const acc = new Float32Array(W * H)
for (const v of near) {
  const u = Math.floor(((v[a0] - mn[a0]) / size[a0]) * (W - 1))
  const w2 = Math.floor(((v[a1] - mn[a1]) / size[a1]) * (H - 1))
  acc[w2 * W + u] += 1
}
// dilate the density a little so the thin ribbon reads as a solid path
const acc2 = Float32Array.from(acc)
for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
  let m = acc[y * W + x]
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.max(m, acc[(y + dy) * W + (x + dx)])
  acc2[y * W + x] = m
}
acc.set(acc2)
let peak = 0; for (const c of acc) peak = Math.max(peak, c)
// grayscale, gamma-boosted so the thin ribbon reads clearly
const px = Buffer.alloc(W * H)
for (let i = 0; i < acc.length; i++) px[i] = acc[i] ? Math.min(255, 90 + Math.round(Math.pow(acc[i] / peak, 0.5) * 165)) : 0

// faint coordinate grid every `gw` world units so control points can be read off
const gw = 200
const wx = (u) => mn[a0] + (u / (W - 1)) * size[a0]
const wz = (w) => mn[a1] + (w / (H - 1)) * size[a1]
const u_of = (x) => Math.round(((x - mn[a0]) / size[a0]) * (W - 1))
const w_of = (z) => Math.round(((z - mn[a1]) / size[a1]) * (H - 1))
for (let gx = Math.ceil(mn[a0] / gw) * gw; gx <= mx[a0]; gx += gw) { const u = u_of(gx); if (u >= 0 && u < W) for (let y = 0; y < H; y++) if (px[y * W + u] < 45) px[y * W + u] = 45 }
for (let gz = Math.ceil(mn[a1] / gw) * gw; gz <= mx[a1]; gz += gw) { const w = w_of(gz); if (w >= 0 && w < H) for (let x = 0; x < W; x++) if (px[w * W + x] < 45) px[w * W + x] = 45 }
// brighter axis lines at world 0
{ const u0 = u_of(0), w0 = w_of(0); if (u0 >= 0 && u0 < W) for (let y = 0; y < H; y++) px[y * W + u0] = Math.max(px[y * W + u0], 90); if (w0 >= 0 && w0 < H) for (let x = 0; x < W; x++) px[w0 * W + x] = Math.max(px[w0 * W + x], 90) }
console.log(`grid every ${gw} units. pixel→world: x = ${mn[a0].toFixed(0)} + (u/${W - 1})*${size[a0].toFixed(0)} ; z = ${mn[a1].toFixed(0)} + (w/${H - 1})*${size[a1].toFixed(0)}`)

// --- minimal grayscale PNG ---
const crcTab = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTab[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const tb = Buffer.from(type); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([tb, data]))); return Buffer.concat([len, tb, data, crc]) }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 0 // 8-bit grayscale
const raw = Buffer.alloc((W + 1) * H)
for (let y = 0; y < H; y++) { raw[y * (W + 1)] = 0; px.copy(raw, y * (W + 1) + 1, y * W, y * W + W) }
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
fs.writeFileSync('debug/sepang_topdown.png', png)
console.log(`wrote debug/sepang_topdown.png (${W}x${H}, peak=${peak})`)
