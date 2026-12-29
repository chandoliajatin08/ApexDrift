/* SepangTrackKit — race furniture built directly on the extracted racing line
 * (src/game/maps/sepangTrack.data.js), so every piece sits EXACTLY on the real
 * circuit: red/white side barriers at the physics wall, raised kerbs through
 * the corners, a checkered start/finish line and an overhead gantry whose
 * start lights follow the 3-2-1-GO countdown. Everything is instanced — a
 * handful of draw calls, safe for the UHD 620. */
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { SEPANG_TRACK } from '../game/maps/sepangTrack.data'
import { SEPANG_WALLS, SEPANG_EXT } from '../game/maps/sepangWalls.data'
import { game } from '../game/state'

const T = SEPANG_TRACK
const N = T.n
const P = T.pts   // [x, y, z] per sample (~5 m apart)
const HWs = T.hw  // half width to the painted edge
const BK = T.bank // lateral slope
/* widened edge on one side (side = sign along the normal) — same as state.edgeAt */
const edge = (i, side) => HWs[i] + (side > 0 ? SEPANG_EXT.pos : SEPANG_EXT.neg)[i]
const wallOf = (i, side) => (side > 0 ? SEPANG_WALLS.pos : SEPANG_WALLS.neg)[i]

const tangentOf = (i) => {
  const a = P[(i - 1 + N) % N], b = P[(i + 1) % N]
  const dx = b[0] - a[0], dz = b[2] - a[2]
  const l = Math.hypot(dx, dz) || 1
  return [dx / l, dz / l]
}
/* signed turn angle over ~10 m — positive = left turn */
const turnOf = (i) => {
  const tp = tangentOf((i - 1 + N) % N), tn = tangentOf((i + 1) % N)
  return Math.asin(THREE.MathUtils.clamp(tp[2] * tn[0] - tp[0] * tn[2], -1, 1))
}

const _m4 = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _v = new THREE.Vector3()
const _s = new THREE.Vector3()
const _red = new THREE.Color(0xc22a20)
const _white = new THREE.Color(0xf4f4f2)

/* BARRIER OFFSET beyond the painted edge — matches Car.jsx's wall LIM (hw+0.9)
   plus the car's half width, so the body never clips through the visual wall */
const BARRIER_OFF = 2.3

function Barriers() {
  const ref = useRef()
  const count = N * 2
  useMemo(() => null, []) // placement happens once the mesh ref exists
  const geo = useMemo(() => new THREE.BoxGeometry(0.45, 0.85, 1), [])
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }), [])
  const placed = useRef(false)
  useFrame(() => {
    const m = ref.current
    if (!m || placed.current) return
    placed.current = true
    let k = 0
    for (let i = 0; i < N; i++) {
      const [tx, tz] = tangentOf(i)
      const nx = -tz, nz = tx
      const segLen = 5.5 // ~sample spacing with a little overlap
      for (const side of [1, -1]) {
        // the GLB already has a wall right here (pit wall etc.) — a kit barrier
        // would stack inside/in front of it, so let the model's wall stand alone
        const off = edge(i, side) + BARRIER_OFF
        const w = wallOf(i, side)
        if (w && HWs[i] + w < off + 0.6) continue
        const x = P[i][0] + nx * off * side
        const z = P[i][2] + nz * off * side
        const y = P[i][1] + BK[i] * off * side
        _q.setFromEuler(_e.set(0, Math.atan2(tx, tz), 0))
        _v.set(x, y + 0.4, z)
        _s.set(1, 1, segLen)
        _m4.compose(_v, _q, _s)
        m.setMatrixAt(k, _m4)
        m.setColorAt(k, (i % 6) < 3 ? _red : _white)
        k++
      }
    }
    m.count = k
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  })
  return (
    <instancedMesh ref={ref} args={[geo, mat, count]} frustumCulled={false} receiveShadow />
  )
}

/* raised red/white kerbs through every corner (inside edge; both edges on hairpins) */
function Kerbs() {
  const ref = useRef()
  const spots = useMemo(() => {
    const zone = new Array(N).fill(0) // 0 none · 1 inside · 2 both
    for (let i = 0; i < N; i++) {
      const t = Math.abs(turnOf(i))
      if (t > 0.062) zone[i] = Math.max(zone[i], t > 0.16 ? 2 : 1)
    }
    // stretch each kerb through entry/exit
    const out = new Array(N).fill(0)
    for (let i = 0; i < N; i++) if (zone[i]) for (let k = -3; k <= 3; k++) out[(i + k + N) % N] = Math.max(out[(i + k + N) % N], zone[i])
    const list = []
    for (let i = 0; i < N; i++) {
      if (!out[i]) continue
      const inside = -Math.sign(turnOf(i)) || 1
      list.push([i, inside])
      if (out[i] === 2) list.push([i, -inside])
    }
    return list
  }, [])
  const geo = useMemo(() => new THREE.BoxGeometry(1.15, 0.07, 1), [])
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.8 }), [])
  const placed = useRef(false)
  useFrame(() => {
    const m = ref.current
    if (!m || placed.current) return
    placed.current = true
    let k = 0
    for (const [i, side] of spots) {
      const [tx, tz] = tangentOf(i)
      const nx = -tz, nz = tx
      // two half-length stripes per sample → 2.7 m red/white rhythm
      for (let h = 0; h < 2; h++) {
        const off = edge(i, side) - 0.62
        const cx = P[i][0] + nx * off * side + tx * (h - 0.5) * 2.7
        const cz = P[i][2] + nz * off * side + tz * (h - 0.5) * 2.7
        const cy = P[i][1] + BK[i] * off * side
        _q.setFromEuler(_e.set(0, Math.atan2(tx, tz), 0))
        _v.set(cx, cy + 0.035, cz)
        _s.set(1, 1, 2.75)
        _m4.compose(_v, _q, _s)
        m.setMatrixAt(k, _m4)
        m.setColorAt(k, (i * 2 + h) % 2 ? _red : _white)
        k++
      }
    }
    m.count = k
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  })
  return <instancedMesh ref={ref} args={[geo, mat, spots.length * 2]} frustumCulled={false} receiveShadow />
}

/* the widened road: an asphalt ribbon on each side from just inside the
   painted edge out to the baked widening. Heights follow the same spline
   height + lateral bank as the physics, so the car drives exactly on it; the
   GLB terrain there sits within a few cm of that plane (measured), and the
   polygon offset keeps the ribbon on top without z-fighting. */
function Widening() {
  const geo = useMemo(() => {
    const pos = [], idx = []
    for (const side of [1, -1]) {
      const base = pos.length / 3
      for (let i = 0; i <= N; i++) {
        const k = i % N
        const [tx, tz] = tangentOf(k)
        const nx = -tz, nz = tx
        for (const off of [HWs[k] - 0.25, edge(k, side)]) {
          pos.push(P[k][0] + nx * off * side, P[k][1] + BK[k] * off * side + 0.03, P[k][2] + nz * off * side)
        }
        if (i === N) continue
        const a = base + i * 2
        if (side > 0) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
        else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
  }, [])
  return (
    <mesh geometry={geo} receiveShadow frustumCulled={false}>
      <meshStandardMaterial color={0x56585c} roughness={0.92} metalness={0} side={THREE.DoubleSide}
        polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  )
}

/* checkered canvas texture (shared by the start line + gantry banner) */
function makeChecker(cols, rows, px = 16) {
  const c = document.createElement('canvas')
  c.width = cols * px; c.height = rows * px
  const g = c.getContext('2d')
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    g.fillStyle = (x + y) % 2 ? '#101010' : '#f5f5f5'
    g.fillRect(x * px, y * px, px, px)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/* start/finish: checkered line, overhead gantry, live start lights */
function StartGantry() {
  const lampRefs = [useRef(), useRef(), useRef()]
  const data = useMemo(() => {
    const [tx, tz] = tangentOf(0)
    const yaw = Math.atan2(tx, tz)
    const hw0 = HWs[0]
    const ep = edge(0, 1), en = edge(0, -1)
    return { x: P[0][0], y: P[0][1], z: P[0][2], tx, tz, yaw, hw0, ep, en }
  }, [])
  const lineTex = useMemo(() => { const t = makeChecker(14, 3); return t }, [])
  const bannerTex = useMemo(() => makeChecker(26, 3), [])
  /* start lights follow the HUD countdown: 3 → 1 red pair, 2 → 2, 1 → 3, GO → green */
  useFrame(() => {
    const step = game.count ?? -1
    for (let i = 0; i < 3; i++) {
      const m = lampRefs[i].current
      if (!m) continue
      if (step === 3) { m.color.setHex(0x1fe05a); m.emissive.setHex(0x1fe05a); m.emissiveIntensity = 2.2 }
      else if (step >= 0 && step < 3 && i <= step) { m.color.setHex(0xe01f1f); m.emissive.setHex(0xe01f1f); m.emissiveIntensity = 2.2 }
      else { m.color.setHex(0x1a1a1a); m.emissive.setHex(0x000000); m.emissiveIntensity = 0 }
    }
  })
  const W = Math.max(data.ep, data.en) + 3.0
  return (
    <group position={[data.x, data.y, data.z]} rotation-y={data.yaw}>
      {/* checkered start line painted across the road */}
      {/* local +x is the -normal side (yaw maps +z to the tangent) */}
      <mesh rotation-x={-Math.PI / 2} position={[(data.en - data.ep) / 2, 0.045, 0]}>
        <planeGeometry args={[data.ep + data.en, 1.7]} />
        <meshBasicMaterial map={lineTex} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
      </mesh>
      {/* columns */}
      <mesh position={[-W, 3.3, 0]} castShadow>
        <boxGeometry args={[0.7, 6.6, 0.7]} />
        <meshStandardMaterial color={0x2b2f36} roughness={0.5} metalness={0.4} />
      </mesh>
      <mesh position={[W, 3.3, 0]} castShadow>
        <boxGeometry args={[0.7, 6.6, 0.7]} />
        <meshStandardMaterial color={0x2b2f36} roughness={0.5} metalness={0.4} />
      </mesh>
      {/* beam with checkered banner */}
      <mesh position={[0, 6.9, 0]} castShadow>
        <boxGeometry args={[W * 2 + 0.7, 1.5, 1.1]} />
        <meshStandardMaterial map={bannerTex} roughness={0.6} />
      </mesh>
      {/* start-light panel facing the grid (cars approach from -z, local frame) */}
      <group position={[0, 5.55, -0.75]}>
        <mesh>
          <boxGeometry args={[3.4, 1.15, 0.18]} />
          <meshStandardMaterial color={0x0c0c0e} roughness={0.35} />
        </mesh>
        {[-1, 0, 1].map((cx, i) => (
          <group key={i} position={[cx * 1.05, 0, -0.11]}>
            <mesh position={[0, 0.26, 0]}>
              <sphereGeometry args={[0.17, 12, 10]} />
              <meshStandardMaterial ref={lampRefs[i]} color={0x1a1a1a} />
            </mesh>
            <mesh position={[0, -0.26, 0]}>
              <sphereGeometry args={[0.17, 12, 10]} />
              <meshStandardMaterial color={0x1a1a1a} />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  )
}

export default function SepangTrackKit() {
  return (
    <group>
      <Widening />
      <Barriers />
      <Kerbs />
      <StartGantry />
    </group>
  )
}
