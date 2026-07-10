/* Extract the EXACT Sepang racing track from the GLB.
 *
 * Source of truth: mesh #87 — the clean closed asphalt ribbon of the circuit
 * (found by scripts/analyze-road.mjs; ~15.5 m wide, matches the real layout).
 * Mesh #23 additionally contains the pit lane, used only to find the pit side
 * so the start/finish + race direction match the real circuit (cars exit the
 * final hairpin where the two straights converge, then head down the pit
 * straight past the start line — clockwise, like the real Malaysian GP).
 *
 * Pipeline: rasterize road triangles @1 m → close + largest component →
 * Zhang-Suen thin → prune spurs → walk the loop → resample ~5 m → re-center
 * laterally → true elevation + lateral bank from barycentric triangle lookup →
 * per-point half-width from the mask → orient + rotate to start → bake.
 *
 * Output: src/game/maps/sepangTrack.data.js  +  debug/track_extract.png
 * Run: node scripts/extract-track.mjs */
import fs from 'fs'
import zlib from 'zlib'

const PATH = 'public/assets/map/sepang_international_circuit_2025_layout_compressed.glb'
const ROAD_MESH = 87
const PIT_MESH = 23
const CELL = 1

/* ---------------- GLB decode (same as analyze-road) ---------------- */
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
function meshWorldTris(target) {
  const scene = json.scenes[json.scene || 0]
  const tris = []
  function walk(ni, par) {
    const n = json.nodes[ni], w = mul(par, nm(n))
    if (n.mesh === target) {
      for (const pr of (json.meshes[n.mesh].primitives || [])) {
        if (pr.attributes.POSITION == null) continue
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
          for (let t = 0; t < idx.length; t += 3) for (const vi of [idx[t], idx[t + 1], idx[t + 2]]) tris.push(world[vi * 3], world[vi * 3 + 1], world[vi * 3 + 2])
        } else for (let k = 0; k < pos.count; k++) tris.push(world[k * 3], world[k * 3 + 1], world[k * 3 + 2])
      }
    }
    for (const c of (n.children || [])) walk(c, w)
  }
  for (const r of scene.nodes) walk(r, ident())
  return Float64Array.from(tris)
}

const roadTris = meshWorldTris(ROAD_MESH)
const pitTris = meshWorldTris(PIT_MESH)
console.log(`road tris: ${roadTris.length / 9}, pit-mesh tris: ${pitTris.length / 9}`)

/* world grid over the road mesh footprint */
let mnX = 1e9, mnZ = 1e9, mxX = -1e9, mxZ = -1e9
for (let i = 0; i < roadTris.length; i += 3) { mnX = Math.min(mnX, roadTris[i]); mxX = Math.max(mxX, roadTris[i]); mnZ = Math.min(mnZ, roadTris[i + 2]); mxZ = Math.max(mxZ, roadTris[i + 2]) }
mnX -= 4; mnZ -= 4; mxX += 4; mxZ += 4
const GW = Math.ceil((mxX - mnX) / CELL), GH = Math.ceil((mxZ - mnZ) / CELL)
console.log(`grid ${GW}x${GH} @ ${CELL} m, x ${mnX.toFixed(0)}..${mxX.toFixed(0)} z ${mnZ.toFixed(0)}..${mxZ.toFixed(0)}`)
const W2C = (x, z) => [((x - mnX) / CELL), ((z - mnZ) / CELL)]
const C2W = (cx, cz) => [mnX + (cx + 0.5) * CELL, mnZ + (cz + 0.5) * CELL]

function rasterize(tris) {
  const g = new Uint8Array(GW * GH)
  for (let i = 0; i < tris.length; i += 9) {
    const [x1, z1] = W2C(tris[i], tris[i + 2])
    const [x2, z2] = W2C(tris[i + 3], tris[i + 5])
    const [x3, z3] = W2C(tris[i + 6], tris[i + 8])
    const bx0 = Math.max(0, Math.floor(Math.min(x1, x2, x3))), bx1 = Math.min(GW - 1, Math.ceil(Math.max(x1, x2, x3)))
    const bz0 = Math.max(0, Math.floor(Math.min(z1, z2, z3))), bz1 = Math.min(GH - 1, Math.ceil(Math.max(z1, z2, z3)))
    const d = (x2 - x1) * (z3 - z1) - (x3 - x1) * (z2 - z1)
    if (Math.abs(d) < 1e-12) continue
    for (let cz = bz0; cz <= bz1; cz++) for (let cx = bx0; cx <= bx1; cx++) {
      const px = cx + 0.5, pz = cz + 0.5
      const w1 = ((x2 - px) * (z3 - pz) - (x3 - px) * (z2 - pz)) / d
      const w2 = ((x3 - px) * (z1 - pz) - (x1 - px) * (z3 - pz)) / d
      if (w1 >= -0.02 && w2 >= -0.02 && 1 - w1 - w2 >= -0.02) g[cz * GW + cx] = 1
    }
  }
  return g
}
const dil = (g) => { const o = new Uint8Array(GW * GH); for (let z = 0; z < GH; z++) for (let x = 0; x < GW; x++) { let s = 0; for (let dz = -1; dz <= 1 && !s; dz++) for (let dx = -1; dx <= 1 && !s; dx++) { const nx = x + dx, nz = z + dz; if (nx >= 0 && nz >= 0 && nx < GW && nz < GH) s |= g[nz * GW + nx] } o[z * GW + x] = s } return o }
const ero = (g) => { const o = new Uint8Array(GW * GH); for (let z = 0; z < GH; z++) for (let x = 0; x < GW; x++) { let s = 1; for (let dz = -1; dz <= 1 && s; dz++) for (let dx = -1; dx <= 1 && s; dx++) { const nx = x + dx, nz = z + dz; if (nx < 0 || nz < 0 || nx >= GW || nz >= GH || !g[nz * GW + nx]) s = 0 } o[z * GW + x] = s } return o }

let mask = rasterize(roadTris)
mask = ero(dil(mask)) // close 1: seal tessellation seams
/* largest connected component only */
{
  const lab = new Int32Array(GW * GH).fill(-1)
  let best = -1, bestSz = 0
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || lab[s] >= 0) continue
    const st = [s]; lab[s] = s; let sz = 0
    while (st.length) {
      const c = st.pop(); sz++
      const cx = c % GW, cz = (c / GW) | 0
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, nz = cz + dz
        if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue
        const ni = nz * GW + nx
        if (mask[ni] && lab[ni] < 0) { lab[ni] = s; st.push(ni) }
      }
    }
    if (sz > bestSz) { bestSz = sz; best = s }
  }
  for (let i = 0; i < mask.length; i++) if (mask[i] && lab[i] !== best) mask[i] = 0
  console.log(`largest road component: ${bestSz} cells (~${(bestSz * CELL * CELL / 1e3).toFixed(0)}k m²)`)
}

/* pit lane mask = pit-mesh raster minus (dilated) road — locates the pit straight */
const pitOnly = (() => {
  const praw = rasterize(pitTris)
  const roadFat = dil(dil(dil(mask)))
  const g = new Uint8Array(GW * GH)
  for (let i = 0; i < g.length; i++) g[i] = praw[i] && !roadFat[i] ? 1 : 0
  // largest component = the pit lane itself (drops stray paint lines)
  const lab = new Int32Array(GW * GH).fill(-1)
  let best = -1, bestSz = 0
  for (let s = 0; s < g.length; s++) {
    if (!g[s] || lab[s] >= 0) continue
    const st = [s]; lab[s] = s; let sz = 0
    while (st.length) {
      const c = st.pop(); sz++
      const cx = c % GW, cz = (c / GW) | 0
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, nz = cz + dz
        if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue
        const ni = nz * GW + nx
        if (g[ni] && lab[ni] < 0) { lab[ni] = s; st.push(ni) }
      }
    }
    if (sz > bestSz) { bestSz = sz; best = s }
  }
  const cells = []
  for (let i = 0; i < g.length; i++) if (g[i] && lab[i] === best) cells.push(i)
  console.log(`pit lane cells: ${cells.length}`)
  return cells
})()
let pitCX = 0, pitCZ = 0
for (const i of pitOnly) { pitCX += i % GW; pitCZ += (i / GW) | 0 }
pitCX /= Math.max(1, pitOnly.length); pitCZ /= Math.max(1, pitOnly.length)
const [pitWX, pitWZ] = C2W(pitCX, pitCZ)
console.log(`pit centroid world (${pitWX.toFixed(0)}, ${pitWZ.toFixed(0)})`)

/* ---------------- skeletonize (Zhang-Suen) ---------------- */
const skel = Uint8Array.from(mask)
{
  const at = (x, y) => (x < 0 || y < 0 || x >= GW || y >= GH) ? 0 : skel[y * GW + x]
  let changed = true
  while (changed) {
    changed = false
    for (const step of [0, 1]) {
      const del = []
      for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) {
        if (!skel[y * GW + x]) continue
        const P = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)]
        const B = P.reduce((a, b) => a + b, 0)
        if (B < 2 || B > 6) continue
        let A = 0; for (let i = 0; i < 8; i++) if (P[i] === 0 && P[(i + 1) % 8] === 1) A++
        if (A !== 1) continue
        const [p2, , p4, , p6, , p8] = [P[0], P[1], P[2], P[3], P[4], P[5], P[6], P[7]]
        if (step === 0) { if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue }
        else { if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue }
        del.push(y * GW + x)
      }
      if (del.length) { changed = true; for (const i of del) skel[i] = 0 }
    }
  }
}

/* prune spurs: repeatedly remove endpoints (degree-1 cells) → only the cycle survives */
{
  const deg = (i) => {
    const cx = i % GW, cz = (i / GW) | 0
    let d = 0
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue
      const nx = cx + dx, nz = cz + dz
      if (nx >= 0 && nz >= 0 && nx < GW && nz < GH && skel[nz * GW + nx]) d++
    }
    return d
  }
  let removed = 1
  while (removed) {
    removed = 0
    for (let i = 0; i < skel.length; i++) if (skel[i] && deg(i) <= 1) { skel[i] = 0; removed++ }
  }
  let count = 0; for (const v of skel) count += v
  console.log(`skeleton cycle cells: ${count}`)
}

/* walk the cycle into an ordered path */
const path = (() => {
  let startI = -1
  for (let i = 0; i < skel.length; i++) if (skel[i]) { startI = i; break }
  if (startI < 0) throw new Error('no skeleton')
  const visited = new Uint8Array(GW * GH)
  const order = [startI]
  visited[startI] = 1
  let cur = startI, prev = -1
  for (;;) {
    const cx = cur % GW, cz = (cur / GW) | 0
    let next = -1
    // prefer 4-neighbors (tighter path), fall back to diagonals
    const nbrs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    for (const [dx, dz] of nbrs) {
      const nx = cx + dx, nz = cz + dz
      if (nx < 0 || nz < 0 || nx >= GW || nz >= GH) continue
      const ni = nz * GW + nx
      if (!skel[ni] || visited[ni] || ni === prev) continue
      next = ni; break
    }
    if (next < 0) break
    visited[next] = 1
    order.push(next)
    prev = cur; cur = next
  }
  console.log(`ordered path: ${order.length} cells`)
  return order
})()

/* cells → world XZ, light smoothing, arc-length resample */
let raw = path.map((i) => C2W(i % GW, (i / GW) | 0))
/* close the loop for filtering */
const smoothLoop = (arr, win) => {
  const n = arr.length, out = new Array(n)
  for (let i = 0; i < n; i++) {
    let sx = 0, sz = 0, cnt = 0
    for (let k = -win; k <= win; k++) { const j = (i + k + n) % n; sx += arr[j][0]; sz += arr[j][1]; cnt++ }
    out[i] = [sx / cnt, sz / cnt]
  }
  return out
}
raw = smoothLoop(raw, 6)
const resample = (arr, step) => {
  const n = arr.length
  let total = 0
  const segs = []
  for (let i = 0; i < n; i++) {
    const a = arr[i], b = arr[(i + 1) % n]
    const d = Math.hypot(b[0] - a[0], b[1] - a[1])
    segs.push(d); total += d
  }
  const count = Math.round(total / step)
  const out = []
  let target = 0, acc = 0, i = 0
  for (let k = 0; k < count; k++) {
    target = (k * total) / count
    while (acc + segs[i] < target) { acc += segs[i]; i = (i + 1) % n }
    const a = arr[i], b = arr[(i + 1) % n]
    const f = segs[i] ? (target - acc) / segs[i] : 0
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])
  }
  return { pts: out, total }
}
let { pts: line, total: lapLen } = resample(raw, 5)
line = smoothLoop(line, 2)
console.log(`lap length ≈ ${lapLen.toFixed(0)} m, samples: ${line.length}`)

/* ---------------- orientation + start ---------------- */
const NP = line.length
const tang = (i) => {
  const a = line[(i - 2 + NP) % NP], b = line[(i + 2) % NP]
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1
  return [dx / l, dz / l]
}
/* curvature per sample */
const curv = new Float64Array(NP)
for (let i = 0; i < NP; i++) {
  const t0 = tang((i - 3 + NP) % NP), t1 = tang((i + 3) % NP)
  const cross = t0[0] * t1[1] - t0[1] * t1[0]
  curv[i] = Math.asin(Math.max(-1, Math.min(1, cross))) / 30 // per meter over ~30 m
}
/* straight runs: |κ| < 1/900 sustained */
const runs = []
{
  const isStr = (i) => Math.abs(curv[i]) < 1 / 900
  let s = -1
  for (let i = 0; i < NP * 2; i++) {
    const ii = i % NP
    if (isStr(ii)) { if (s < 0) s = i }
    else if (s >= 0) { if (i - s >= 40) runs.push([s % NP, (i - 1) % NP, i - s]); s = -1 }
    if (i === NP * 2 - 1 && s >= 0 && i - s >= 40) runs.push([s % NP, (i - 1) % NP, i - s])
  }
  runs.sort((a, b) => b[2] - a[2])
  // de-dup overlapping runs from the doubled scan
  for (let i = runs.length - 1; i > 0; i--) for (let j = 0; j < i; j++) {
    if (Math.abs(runs[i][0] - runs[j][0]) < 30 || Math.abs(((runs[i][0] - runs[j][0]) % NP + NP) % NP) < 30) { runs.splice(i, 1); break }
  }
}
console.log('longest straights (startIdx, endIdx, samples≈5m):', runs.slice(0, 4).map(r => `[${r[0]}..${r[1]}] ${r[2] * 5}m`).join('  '))
if (runs.length < 2) throw new Error('need two straights')
const [runA, runB] = runs
const midOf = (r) => line[(r[0] + Math.floor(((r[1] - r[0] + NP) % NP) / 2)) % NP]
const dPit = (r) => { const m = midOf(r); return Math.hypot(m[0] - pitWX, m[1] - pitWZ) }
const mainRun = dPit(runA) < dPit(runB) ? runA : runB
const backRun = mainRun === runA ? runB : runA
console.log(`pit straight: [${mainRun[0]}..${mainRun[1]}] (d=${dPit(mainRun).toFixed(0)} m), back straight d=${dPit(backRun).toFixed(0)} m`)

/* convergence tip: which end of the main straight is closest to an end of the back straight */
const endPts = (r) => [line[r[0]], line[r[1]]]
const [mA, mB] = endPts(mainRun) // mA = run start (in current array order), mB = run end
const dTip = (pnt) => Math.min(...endPts(backRun).map(q => Math.hypot(pnt[0] - q[0], pnt[1] - q[1])))
/* cars must travel ALONG the main straight AWAY from the tip (tip = final hairpin).
   In array order the run goes start→end; if the tip is at the END, reverse the loop. */
const tipAtEnd = dTip(mB) < dTip(mA)
console.log(`tip distances: start ${dTip(mA).toFixed(0)} m, end ${dTip(mB).toFixed(0)} m → ${tipAtEnd ? 'REVERSE loop' : 'keep order'}`)
if (tipAtEnd) line.reverse()

/* start/finish: the sample on the pit straight closest to the pit centroid
   (the real S/F line sits mid-pit-building). Recompute the run after reversal. */
let startIdx = 0, bestD = 1e18
for (let i = 0; i < NP; i++) {
  if (Math.abs(curv[i]) > 1 / 700) continue // recompute below anyway; cheap prefilter
  const d = Math.hypot(line[i][0] - pitWX, line[i][1] - pitWZ)
  if (d < bestD) { bestD = d; startIdx = i }
}
line = [...line.slice(startIdx), ...line.slice(0, startIdx)]
console.log(`start idx rotated to 0 (was ${startIdx}), dist to pit centroid ${bestD.toFixed(0)} m`)

/* ---------------- lateral re-centering + width from the mask ---------------- */
const maskAt = (x, z) => {
  const cx = Math.floor((x - mnX) / CELL), cz = Math.floor((z - mnZ) / CELL)
  return cx >= 0 && cz >= 0 && cx < GW && cz < GH && mask[cz * GW + cx]
}
const marchEdge = (x, z, nx, nz, maxD = 26) => {
  let d = 0
  while (d < maxD && maskAt(x + nx * (d + 0.25), z + nz * (d + 0.25))) d += 0.25
  return d
}
const nrm = (i) => { const t = tangCur(i); return [-t[1], t[0]] }
let tangCur = (i) => {
  const a = line[(i - 2 + NP) % NP], b = line[(i + 2) % NP]
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1
  return [dx / l, dz / l]
}
const hwArr = new Float64Array(NP)
for (let pass = 0; pass < 2; pass++) {
  for (let i = 0; i < NP; i++) {
    const [nx, nz] = nrm(i)
    const [x, z] = line[i]
    const dR = marchEdge(x, z, nx, nz)
    const dL = marchEdge(x, z, -nx, -nz)
    const shift = (dR - dL) / 2
    line[i] = [x + nx * Math.max(-4, Math.min(4, shift)), z + nz * Math.max(-4, Math.min(4, shift))]
    hwArr[i] = (dR + dL) / 2
  }
}
/* median-of-5 then smooth the widths; clamp to sane racing width */
const med5 = (arr) => arr.map((_, i, a) => {
  const w = [0, 1, 2, 3, 4].map(k => a[(i + k - 2 + a.length) % a.length]).sort((x, y) => x - y)
  return w[2]
})
let hw = med5([...hwArr])
for (let s = 0; s < 3; s++) hw = hw.map((v, i) => (hw[(i - 1 + NP) % NP] + v * 2 + hw[(i + 1) % NP]) / 4)
hw = hw.map(v => Math.max(5.5, Math.min(11, v - 0.4))) // pull in off the painted edge a touch
/* smooth the recentered line once more */
line = smoothLoop(line, 2)

/* ---------------- elevation + bank from road triangles ---------------- */
/* spatial hash of road triangles (XZ), barycentric Y lookup */
const BIN = 16
const BW = Math.ceil((mxX - mnX) / BIN), BH = Math.ceil((mxZ - mnZ) / BIN)
const bins = Array.from({ length: BW * BH }, () => [])
for (let i = 0; i < roadTris.length; i += 9) {
  const xs = [roadTris[i], roadTris[i + 3], roadTris[i + 6]]
  const zs = [roadTris[i + 2], roadTris[i + 5], roadTris[i + 8]]
  const bx0 = Math.max(0, Math.floor((Math.min(...xs) - mnX) / BIN)), bx1 = Math.min(BW - 1, Math.floor((Math.max(...xs) - mnX) / BIN))
  const bz0 = Math.max(0, Math.floor((Math.min(...zs) - mnZ) / BIN)), bz1 = Math.min(BH - 1, Math.floor((Math.max(...zs) - mnZ) / BIN))
  for (let bz = bz0; bz <= bz1; bz++) for (let bx = bx0; bx <= bx1; bx++) bins[bz * BW + bx].push(i)
}
function roadY(x, z) {
  const bx = Math.floor((x - mnX) / BIN), bz = Math.floor((z - mnZ) / BIN)
  if (bx < 0 || bz < 0 || bx >= BW || bz >= BH) return null
  const hits = []
  for (const i of bins[bz * BW + bx]) {
    const x1 = roadTris[i], y1 = roadTris[i + 1], z1 = roadTris[i + 2]
    const x2 = roadTris[i + 3], y2 = roadTris[i + 4], z2 = roadTris[i + 5]
    const x3 = roadTris[i + 6], y3 = roadTris[i + 7], z3 = roadTris[i + 8]
    const d = (x2 - x1) * (z3 - z1) - (x3 - x1) * (z2 - z1)
    if (Math.abs(d) < 1e-12) continue
    const w1 = ((x2 - x) * (z3 - z) - (x3 - x) * (z2 - z)) / d
    const w2 = ((x3 - x) * (z1 - z) - (x1 - x) * (z3 - z)) / d
    const w3 = 1 - w1 - w2
    if (w1 >= -0.02 && w2 >= -0.02 && w3 >= -0.02) hits.push(y1 * w1 + y2 * w2 + y3 * w3)
  }
  if (!hits.length) return null
  hits.sort((a, b) => a - b)
  return hits[Math.floor(hits.length / 2)]
}
let ys = new Float64Array(NP)
let bank = new Float64Array(NP)
let misses = 0
for (let i = 0; i < NP; i++) {
  const [x, z] = line[i]
  const yc = roadY(x, z)
  const [nx, nz] = nrm(i)
  const off = Math.max(2.5, hw[i] * 0.55)
  const yr = roadY(x + nx * off, z + nz * off)
  const yl = roadY(x - nx * off, z - nz * off)
  ys[i] = yc ?? NaN
  bank[i] = (yr != null && yl != null) ? (yr - yl) / (2 * off) : NaN
  if (yc == null) misses++
}
console.log(`height misses: ${misses}/${NP}`)
/* fill gaps by neighbors, median, smooth */
const fillNaN = (arr) => {
  for (let i = 0; i < NP; i++) if (Number.isNaN(arr[i])) {
    for (let k = 1; k < NP; k++) {
      const a = arr[(i - k + NP) % NP], b = arr[(i + k) % NP]
      if (!Number.isNaN(a)) { arr[i] = a; break }
      if (!Number.isNaN(b)) { arr[i] = b; break }
    }
  }
  return arr
}
ys = Float64Array.from(med5([...fillNaN(ys)]))
bank = Float64Array.from(med5([...fillNaN(bank)]))
const gauss = (arr, win) => {
  const out = new Float64Array(NP)
  for (let i = 0; i < NP; i++) {
    let s = 0, wsum = 0
    for (let k = -win; k <= win; k++) {
      const w = Math.exp(-(k * k) / (2 * (win / 2) * (win / 2)))
      s += arr[(i + k + NP) % NP] * w; wsum += w
    }
    out[i] = s / wsum
  }
  return out
}
ys = gauss(ys, 6)
bank = gauss(bank, 8)
let yMin = 1e9, yMax = -1e9, bkMax = 0
for (let i = 0; i < NP; i++) { yMin = Math.min(yMin, ys[i]); yMax = Math.max(yMax, ys[i]); bkMax = Math.max(bkMax, Math.abs(bank[i])) }
console.log(`elevation ${yMin.toFixed(1)}..${yMax.toFixed(1)} m (range ${(yMax - yMin).toFixed(1)}), max bank slope ${bkMax.toFixed(3)}`)
const DROP = Math.floor(yMin - 0.4)

/* start heading (array order = race direction) */
const t0 = tangCur(0)
const startHeading = Math.atan2(t0[0], t0[1]) // engine: heading 0 → +z, atan2(x, z)

/* ---------------- bake ---------------- */
const fmt2 = (v) => Math.round(v * 100) / 100
const fmt3 = (v) => Math.round(v * 1000) / 1000
const data = {
  n: NP,
  lapLen: Math.round(lapLen),
  drop: DROP,
  startHeading: fmt3(startHeading),
  pit: [fmt2(pitWX), fmt2(pitWZ)],
  pts: line.map((p, i) => [fmt2(p[0]), fmt2(ys[i] - DROP), fmt2(p[1])]),
  hw: hw.map(fmt2),
  bank: [...bank].map(fmt3),
}
const out = `/* AUTO-GENERATED by scripts/extract-track.mjs — do not edit.
 * The EXACT Sepang International Circuit racing line, extracted from the road
 * mesh (#${ROAD_MESH}) of the uploaded GLB: ${NP} samples (~5 m apart, ${Math.round(lapLen)} m lap),
 * true world meters (SCALE 1). y is road elevation with drop ${DROP} applied —
 * SepangWorld positions the GLB at y=-drop so the visual asphalt and this line
 * coincide. hw = half-width to the real painted edge; bank = lateral slope. */
export const SEPANG_TRACK = ${JSON.stringify(data)}
`
fs.writeFileSync('src/game/maps/sepangTrack.data.js', out)
console.log(`wrote src/game/maps/sepangTrack.data.js (${(out.length / 1024).toFixed(0)} KB)`)

/* ---------------- verification PNG ---------------- */
{
  const img = new Uint8Array(GW * GH)
  for (let i = 0; i < mask.length; i++) img[i] = mask[i] ? 70 : 0
  for (const i of pitOnly) img[i] = 40
  const plot = (x, z, v) => {
    const cx = Math.floor((x - mnX) / CELL), cz = Math.floor((z - mnZ) / CELL)
    if (cx >= 0 && cz >= 0 && cx < GW && cz < GH) img[cz * GW + cx] = v
  }
  for (let i = 0; i < NP; i++) {
    const [x, z] = line[i]
    plot(x, z, 255)
    const [nx, nz] = nrm(i)
    plot(x + nx * hw[i], z + nz * hw[i], 160)
    plot(x - nx * hw[i], z - nz * hw[i], 160)
    if (i % 40 === 0) { // direction ticks: brighter ahead
      const t = tangCur(i)
      for (let d = 0; d < 12; d++) plot(x + t[0] * d, z + t[1] * d, 220)
    }
  }
  // start cross
  for (let d = -14; d <= 14; d++) { plot(line[0][0] + d, line[0][1], 255); plot(line[0][0], line[0][1] + d, 255) }
  // png
  const raw2 = Buffer.alloc(GH * (GW + 1))
  for (let y = 0; y < GH; y++) { raw2[y * (GW + 1)] = 0; for (let x = 0; x < GW; x++) raw2[y * (GW + 1) + 1 + x] = img[y * GW + x] }
  const crcTable = []
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0 }
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data2) => { const len = Buffer.alloc(4); len.writeUInt32BE(data2.length); const td = Buffer.concat([Buffer.from(type), data2]); const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cc]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(GW, 0); ihdr.writeUInt32BE(GH, 4); ihdr[8] = 8; ihdr[9] = 0
  fs.writeFileSync('debug/track_extract.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw2)), chunk('IEND', Buffer.alloc(0))]))
  console.log('wrote debug/track_extract.png')
}
