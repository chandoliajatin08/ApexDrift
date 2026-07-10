/* Offline GLB inspector — no rendering, no Three.js. Reads the Sepang GLB,
   lists node/mesh/material names, per-mesh bbox + triangle counts, and the
   overall bounds. Dev-only; used to identify the road mesh for racing-line
   extraction. Run: node scripts/inspect-glb.mjs */
import fs from 'fs'

const PATH = 'public/assets/map/sepang_international_circuit_2025_layout_compressed.glb'
const buf = fs.readFileSync(PATH)

// GLB container: magic(4) version(4) length(4), then chunks [len(4) type(4) data]
const jsonLen = buf.readUInt32LE(12)
const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'))

const acc = json.accessors || []
const meshes = json.meshes || []
const nodes = json.nodes || []
const mats = json.materials || []

// map mesh -> node name (nodes reference meshes by index)
const meshToNode = {}
nodes.forEach((n) => { if (n.mesh != null) meshToNode[n.mesh] = n.name || '(unnamed node)' })

console.log('=== TOTALS ===')
console.log(`nodes=${nodes.length} meshes=${meshes.length} materials=${mats.length} accessors=${acc.length}`)

// overall bbox from POSITION accessor min/max
let MN = [1e9, 1e9, 1e9], MX = [-1e9, -1e9, -1e9]
for (const a of acc) {
  if (a.type === 'VEC3' && a.min && a.max && a.min.length === 3) {
    for (let k = 0; k < 3; k++) { MN[k] = Math.min(MN[k], a.min[k]); MX[k] = Math.max(MX[k], a.max[k]) }
  }
}
console.log('overall bbox min:', MN.map((v) => v.toFixed(1)).join(', '))
console.log('overall bbox max:', MX.map((v) => v.toFixed(1)).join(', '))
console.log('overall size:', MX.map((v, k) => (v - MN[k]).toFixed(1)).join(', '), '(x,y,z)')

console.log('\n=== PER-MESH (sorted by triangles desc) ===')
const rows = []
meshes.forEach((m, mi) => {
  let tris = 0
  let bmn = [1e9, 1e9, 1e9], bmx = [-1e9, -1e9, -1e9]
  for (const p of (m.primitives || [])) {
    if (p.indices != null && acc[p.indices]) tris += acc[p.indices].count / 3
    const pa = p.attributes && p.attributes.POSITION != null ? acc[p.attributes.POSITION] : null
    if (pa && pa.min && pa.max) for (let k = 0; k < 3; k++) { bmn[k] = Math.min(bmn[k], pa.min[k]); bmx[k] = Math.max(bmx[k], pa.max[k]) }
  }
  const size = bmx.map((v, k) => v - bmn[k])
  rows.push({
    mi,
    name: m.name || meshToNode[mi] || '(unnamed)',
    tris: Math.round(tris),
    size,
    footprint: size[0] * size[2], // XZ area — the road/ground will be large & flat
    flat: size[1], // low Y extent hints at a ground/track surface
  })
})
rows.sort((a, b) => b.tris - a.tris)
for (const r of rows.slice(0, 40)) {
  console.log(
    `#${r.mi} tris=${r.tris.toString().padStart(7)}  ` +
    `size=${r.size.map((v) => v.toFixed(0)).join('x')}  ` +
    `XZarea=${Math.round(r.footprint).toString().padStart(9)}  Yspan=${r.flat.toFixed(1)}  ${r.name}`
  )
}

console.log('\n=== NODE NAMES ===')
console.log(nodes.map((n) => n.name || '?').join(' | '))
console.log('\n=== MATERIAL NAMES ===')
console.log(mats.map((m) => m.name || '?').join(' | '))
