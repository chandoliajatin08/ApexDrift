/* CarModel — real GLB hypercars with a procedural fallback.
 *
 * WHERE TO GET FREE MODELS
 * ------------------------
 * sketchfab.com → filter: Downloadable + CC license, then search:
 *   "Bugatti Veyron low poly"        → save as public/assets/cars/bugatti.glb
 *   "McLaren P1 low poly"            → save as public/assets/cars/mclaren.glb
 *   "Lamborghini Terzo Millennio low poly" → save as public/assets/cars/lambo.glb
 * Compress before shipping (DRACO + WebP):
 *   gltf-transform optimize input.glb output.glb --compress draco --texture-compress webp
 *
 * Anything loaded is auto-normalized (4.6 m long, grounded at y=0, facing the
 * game's +Z travel axis) so any download "just works". If a file is missing the
 * per-model ErrorBoundary drops to the procedural hypercar below.
 */
import { Component, Suspense, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { useGLTF } from '@react-three/drei'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/* per-car paint specs */
const PAINT = {
  bugatti: { color: 0x0a1a4f, two: 0x06122e },
  mclaren: { color: 0xff8000 },
  lambo: { color: 0x2c2f33, accent: 0x00e5ff },
  mercedes: { color: 0xc7ccd1 },
  spark: { color: 0xe10600 },
}

export function makePaint(id) {
  const p = PAINT[id] || PAINT.lambo
  return new THREE.MeshPhysicalMaterial({
    color: p.color, metalness: 0.9, roughness: 0.25,
    clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.5,
    ...(id === 'lambo' ? { emissive: p.accent, emissiveIntensity: 0.08 } : {}),
  })
}

/* ---------- wheel rig ----------
   Downloaded models rarely have usable wheel pivots: some merge both wheels of
   an axle into one mesh (Bugatti, Mercedes), others bake the wheel off-origin
   (McLaren), so rotating "the wheel mesh" swings it around the car. Instead we
   split every triangle inside each tire's cylinder into its own mesh, parented
   to a pivot AT the wheel centre. Pivots use 'YXZ' order, like the procedural
   car's hubs: rotation.y steers, rotation.x spins.
   Tire positions are measured per model in normalised car space (nose +Z,
   metres): x = |lateral centre|, y = hub height, z = axle, R radius, half =
   half the tire width. debug/wheels.mjs shoots each car on full lock. */
const WHEELS = {
  lambo:    { f: { x: 0.88, y: 0.33, z: 1.33, R: 0.33, half: 0.17 }, r: { x: 0.87, y: 0.34, z: -1.37, R: 0.35, half: 0.22 } },
  mclaren:  { f: { x: 0.75, y: 0.57, z: 1.21, R: 0.37, half: 0.2 },  r: { x: 0.76, y: 0.57, z: -1.48, R: 0.37, half: 0.22 } },
  bugatti:  { f: { x: 0.92, y: 0.47, z: 1.28, R: 0.4, half: 0.15 },  r: { x: 0.92, y: 0.47, z: -1.37, R: 0.4, half: 0.17 } },
  mercedes: { f: { x: 1.22, y: 0.47, z: 1.47, R: 0.44, half: 0.32 }, r: { x: 1.16, y: 0.43, z: -1.78, R: 0.4, half: 0.32 } },
  spark:    { f: { x: 0.81, y: 0.38, z: 1.55, R: 0.35, half: 0.15 }, r: { x: 0.78, y: 0.38, z: -1.87, R: 0.37, half: 0.19 } },
}

function rigWheels(root, id) {
  const cfg = WHEELS[id]
  if (!cfg) return { wheels: [], frontWheels: [] }
  root.updateMatrixWorld(true)
  const found = []
  for (const [w, front] of [[cfg.f, true], [cfg.r, false]]) {
    for (const sx of [-1, 1]) found.push({ ...w, x: w.x * sx, front })
  }
  const pivots = found.map((w) => {
    const g = new THREE.Group()
    g.position.copy(root.worldToLocal(new THREE.Vector3(w.x, w.y, w.z)))
    g.rotation.order = 'YXZ'
    return g
  })
  const meshes = []
  root.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && o.geometry.attributes.position) meshes.push(o) })
  for (const p of pivots) root.add(p) // before attach(): pivots need their world matrix
  root.updateMatrixWorld(true)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  const inside = (v, w) => Math.abs(v.x - w.x) <= w.half + 0.04
    && (v.y - w.y) ** 2 + (v.z - w.z) ** 2 <= (w.R * 1.04) ** 2
  for (const mesh of meshes) {
    const geo = mesh.geometry, pos = geo.attributes.position
    const index = geo.index ? geo.index.array : null
    const triCount = (index ? index.length : pos.count) / 3
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: triCount * 3, materialIndex: 0 }]
    const keep = [], parts = found.map(() => [])
    const keepGroups = [], partGroups = found.map(() => [])
    for (const gr of groups) {
      const k0 = keep.length, p0 = parts.map((p) => p.length)
      for (let t = gr.start; t < gr.start + gr.count; t += 3) {
        const i0 = index ? index[t] : t, i1 = index ? index[t + 1] : t + 1, i2 = index ? index[t + 2] : t + 2
        a.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld)
        b.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld)
        c.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld)
        const wi = found.findIndex((w) => inside(a, w) && inside(b, w) && inside(c, w))
        ;(wi < 0 ? keep : parts[wi]).push(i0, i1, i2)
      }
      keepGroups.push({ start: k0, count: keep.length - k0, materialIndex: gr.materialIndex })
      parts.forEach((p, w) => partGroups[w].push({ start: p0[w], count: p.length - p0[w], materialIndex: gr.materialIndex }))
    }
    if (keep.length === triCount * 3) continue // nothing of a wheel in this mesh
    const sub = (idx, grs) => {
      const g = new THREE.BufferGeometry()
      for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]) // shared, uploaded once
      g.setIndex(idx)
      if (geo.groups.length) for (const gr of grs) if (gr.count) g.addGroup(gr.start, gr.count, gr.materialIndex)
      g.computeBoundingSphere(); g.computeBoundingBox()
      return g
    }
    parts.forEach((idx, w) => {
      if (!idx.length) return
      const m = new THREE.Mesh(sub(idx, partGroups[w]), mesh.material)
      m.castShadow = true
      m.matrixAutoUpdate = true
      mesh.matrixWorld.decompose(m.position, m.quaternion, m.scale)
      pivots[w].attach(m) // keep its world placement, now relative to the wheel centre
    })
    mesh.geometry = sub(keep, keepGroups)
  }
  // sit the car on its tires — some models carry stray geometry below them
  // (the McLaren floated ~20 cm because its lowest vertex wasn't a tire)
  root.position.y -= Math.min(...found.map((w) => w.y - w.R))
  root.updateMatrixWorld(true)
  return { wheels: pivots, frontWheels: pivots.filter((_, i) => found[i].front) }
}

/* force-flip a model whose nose the heuristic gets wrong: { lambo: true } */
const NOSE_OVERRIDE = {}

/* ---------- draw-call diet ----------
   A downloaded hypercar is hundreds of tiny meshes (the McLaren: 261 after the
   wheel split) and each one is a draw call — twice, with the shadow pass. That
   was the single biggest per-frame cost in the game. Bake every mesh under
   `container` (except other pivots) into one mesh per material. */
/* always a fresh copy: attributes are shared (glTF cache, wheel split) and
   baking a matrix into a shared one would move every mesh that uses it */
function toFloat(attr) {
  const n = attr.count, k = attr.itemSize, out = new Float32Array(n * k)
  for (let i = 0; i < n; i++) for (let c = 0; c < k; c++) out[i * k + c] = attr.getComponent(i, c)
  return new THREE.BufferAttribute(out, k)
}
function mergeByMaterial(container, skip) {
  container.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(container.matrixWorld).invert()
  const buckets = new Map()
  const visit = (o) => {
    for (const ch of [...o.children]) {
      if (skip.has(ch)) continue
      visit(ch)
      if (!ch.isMesh || ch.isSkinnedMesh || Array.isArray(ch.material) || ch.geometry.morphAttributes.position) continue
      const g = new THREE.BufferGeometry()
      const names = Object.keys(ch.geometry.attributes).sort()
      for (const k of names) g.setAttribute(k, toFloat(ch.geometry.attributes[k]))
      const idx = ch.geometry.index ? Array.from(ch.geometry.index.array) : [...Array(ch.geometry.attributes.position.count).keys()]
      const mx = new THREE.Matrix4().multiplyMatrices(inv, ch.matrixWorld)
      // mirrored halves (negative scale): baking the matrix flips the winding,
      // which would back-face-cull the whole panel — swap two corners back
      if (mx.determinant() < 0) for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]]
      g.setIndex(idx)
      g.applyMatrix4(mx)
      const key = ch.material.uuid + '|' + names.map((k) => k + ch.geometry.attributes[k].itemSize).join()
      if (!buckets.has(key)) buckets.set(key, { mat: ch.material, geos: [], src: [] })
      buckets.get(key).geos.push(g)
      buckets.get(key).src.push(ch)
    }
  }
  visit(container)
  for (const { mat, geos, src } of buckets.values()) {
    if (src.length < 2) continue
    const merged = mergeGeometries(geos)
    if (!merged) continue
    const m = new THREE.Mesh(merged, mat)
    m.castShadow = src.some((o) => o.castShadow)
    for (const o of src) o.removeFromParent()
    container.add(m)
  }
}

/* per-model target length (m). F1 single-seaters are longer than road cars. */
const CAR_LEN = { spark: 5.6 }

/* normalize: to CAR_LEN (default 4.6 m) long, centered, grounded at y=0, nose along +Z */
function normalise(root, id) {
  root.updateMatrixWorld(true)
  let box = new THREE.Box3().setFromObject(root)
  let size = box.getSize(new THREE.Vector3())
  // most cars are longer than wide; if the long axis is X, yaw 90°
  if (size.x > size.z) { root.rotation.y = Math.PI / 2; root.updateMatrixWorld(true) }
  box = new THREE.Box3().setFromObject(root)
  size = box.getSize(new THREE.Vector3())
  const s = (CAR_LEN[id] || 4.6) / Math.max(size.z, 0.001)
  root.scale.setScalar(s)
  root.updateMatrixWorld(true)

  // nose disambiguation: a hypercar's nose is low, its rear deck/wing is tall.
  // Compare peak heights of the two end quarters; the taller end is the rear.
  box = new THREE.Box3().setFromObject(root)
  const zc = (box.min.z + box.max.z) / 2
  const quarter = (box.max.z - box.min.z) * 0.22
  const v = new THREE.Vector3()
  let frontMax = -Infinity, rearMax = -Infinity
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.position) return
    const pos = o.geometry.attributes.position
    const step = Math.max(1, Math.floor(pos.count / 4000))
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
      if (v.z > zc + quarter) frontMax = Math.max(frontMax, v.y)
      else if (v.z < zc - quarter) rearMax = Math.max(rearMax, v.y)
    }
  })
  let flip = Number.isFinite(frontMax) && Number.isFinite(rearMax) && frontMax > rearMax + 0.02
  if (NOSE_OVERRIDE[id]) flip = !flip
  if (flip) { root.rotation.y += Math.PI; root.updateMatrixWorld(true) }

  box = new THREE.Box3().setFromObject(root)
  const c = box.getCenter(new THREE.Vector3())
  root.position.x -= c.x
  root.position.z -= c.z
  root.position.y -= box.min.y // wheels on the deck
  root.updateMatrixWorld(true)
}

const rigCache = new Map()

/* the normalised, wheel-rigged, draw-call-merged model of one car — built once
   per id and shared: the player's car uses it, rivals clone it (clones share
   geometry and materials, so a rival costs draw calls, not memory) */
function carRig(id, gltf) {
  if (rigCache.has(id)) return rigCache.get(id)
  const root = gltf.scene.clone(true)
  normalise(root, id)
  const { wheels, frontWheels } = rigWheels(root, id)
  // keep the model's authored materials — a downloaded hypercar's paint beats a
  // flat recolor; just push the env reflections so it sits in the sunset lighting
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = false // a low-poly proxy casts the shadow instead (below)
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    for (const m of mats) {
      if (!m) continue
      if ('envMapIntensity' in m) m.envMapIntensity = 1.35
      // transmission forces a full extra scene render every frame — swap the
      // refractive glass for plain tinted transparency (looks near-identical here)
      if (m.transmission > 0) {
        m.transmission = 0
        m.transparent = true
        m.opacity = Math.min(m.opacity ?? 1, 0.45)
        m.depthWrite = false
        m.needsUpdate = true
      }
    }
  })
  const pivots = new Set(wheels)
  for (const p of pivots) mergeByMaterial(p, new Set())
  mergeByMaterial(root, pivots)
  // shadow proxy: the full model in the shadow pass doubled its 50k-330k
  // triangles every frame; the procedural silhouette fitted to its bounds
  // throws a near-identical shadow for a few hundred
  const box = new THREE.Box3().setFromObject(root)
  const size = box.getSize(new THREE.Vector3())
  const pg = bodyGeometry()
  pg.computeBoundingBox()
  const ps = pg.boundingBox.getSize(new THREE.Vector3())
  pg.scale(size.x / ps.x, size.y / ps.y, size.z / ps.z)
  pg.computeBoundingBox()
  pg.translate(0, box.min.y + 0.08 - pg.boundingBox.min.y, 0)
  const proxy = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }))
  proxy.castShadow = true
  root.attach(proxy)
  const out = { root, wheels, frontWheels }
  // child slots of the wheel pivots, to find them again in a clone
  out.wheelIdx = wheels.map((w) => root.children.indexOf(w))
  out.frontIdx = frontWheels.map((w) => root.children.indexOf(w))
  rigCache.set(id, out)
  return out
}

/* a separate instance for a rival car (same id may be on track twice) */
export function cloneRig(rig) {
  const root = rig.root.clone(true)
  return {
    root,
    wheels: rig.wheelIdx.map((i) => root.children[i]),
    frontWheels: rig.frontIdx.map((i) => root.children[i]),
  }
}

function GLBCar({ id, refs }) {
  const gltf = useGLTF(`/assets/cars/${id}.glb`, true) // true → DRACO decoding
  const built = useMemo(() => carRig(id, gltf), [gltf, id])
  // commit-phase assignment: thrown-away render passes must not leave refs
  // pointing at a build that never reached the scene
  useLayoutEffect(() => {
    refs.current = built
    return () => { if (refs.current === built) refs.current = null }
  }, [built, refs])
  return <primitive object={built.root} />
}

/* ---------- improved procedural hypercar (fallback + ghost + traffic base) ---------- */

/* side-profile silhouette: low nose → cab-forward canopy → rear haunch */
function bodyGeometry() {
  const s = new THREE.Shape()
  s.moveTo(-2.3, 0.12)          // nose tip, near the deck
  s.lineTo(-2.3, 0.34)
  s.quadraticCurveTo(-1.9, 0.52, -1.2, 0.58)   // hood rise
  s.quadraticCurveTo(-0.7, 0.95, 0.1, 1.02)    // windshield → roof
  s.quadraticCurveTo(0.8, 1.0, 1.3, 0.78)      // fastback
  s.quadraticCurveTo(1.9, 0.72, 2.3, 0.66)     // rear haunch
  s.lineTo(2.3, 0.18)
  s.quadraticCurveTo(1.6, 0.06, 0, 0.06)       // floor
  s.quadraticCurveTo(-1.6, 0.06, -2.3, 0.12)
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.9, bevelEnabled: true, bevelSize: 0.14, bevelThickness: 0.12, bevelSegments: 3 })
  // extruded along +Z of the shape plane → rotate so length runs along Z with the
  // drawn nose (shape x=-2.3) landing at +Z, the game's forward axis
  g.rotateY(Math.PI / 2)
  g.center()
  g.computeBoundingBox()
  g.translate(0, -g.boundingBox.min.y + 0.12, 0) // sit above wheel centers
  return g
}

function canopyGeometry() {
  const g = new THREE.SphereGeometry(0.78, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)
  g.scale(0.95, 0.62, 1.45)
  g.translate(0, 0.72, 0.25)
  return g
}

export function ProceduralCar({ id = 'lambo', ghost = false, refs }) {
  const built = useMemo(() => {
    const group = new THREE.Group()
    const paint = ghost
      ? new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.28, depthWrite: false })
      : makePaint(id)
    const dark = ghost ? paint : new THREE.MeshStandardMaterial({ color: 0x0d0f13, metalness: 0.5, roughness: 0.5 })

    const body = new THREE.Mesh(bodyGeometry(), paint)
    body.castShadow = !ghost
    group.add(body)

    const canopy = new THREE.Mesh(canopyGeometry(), ghost ? paint : new THREE.MeshPhysicalMaterial({
      color: 0x06080c, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.85,
    }))
    group.add(canopy)

    // light strips
    if (!ghost) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 0.06),
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6d8, emissiveIntensity: 3 }))
      head.position.set(0, 0.52, 2.28)
      const tail = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.07, 0.06),
        new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff1a1a, emissiveIntensity: 2.4 }))
      tail.position.set(0, 0.7, -2.28)
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.05, 0.42), dark)
      wing.position.set(0, 1.02, -2.0)
      wing.castShadow = true
      group.add(head, tail, wing)
    }

    // wheels: tyre + brake disc + caliper
    const wheels = [], frontWheels = []
    const tyreGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 18)
    tyreGeo.rotateZ(Math.PI / 2)
    const discGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12)
    discGeo.rotateZ(Math.PI / 2)
    const calGeo = new THREE.BoxGeometry(0.05, 0.16, 0.12)
    const tyreMat = ghost ? paint : new THREE.MeshStandardMaterial({ color: 0x131417, roughness: 0.92 })
    const discMat = ghost ? paint : new THREE.MeshStandardMaterial({ color: 0x8d939c, metalness: 0.9, roughness: 0.35 })
    const calMat = ghost ? paint : new THREE.MeshStandardMaterial({ color: 0xd42a2a, roughness: 0.5 })
    for (const [x, z, front] of [[-0.86, 1.45, 1], [0.86, 1.45, 1], [-0.86, -1.45, 0], [0.86, -1.45, 0]]) {
      const hub = new THREE.Group()
      hub.position.set(x, 0.36, z)
      hub.rotation.order = 'YXZ'
      const tyre = new THREE.Mesh(tyreGeo, tyreMat)
      tyre.castShadow = !ghost
      hub.add(tyre)
      if (!ghost) {
        const disc = new THREE.Mesh(discGeo, discMat)
        const cal = new THREE.Mesh(calGeo, calMat)
        cal.position.set(x > 0 ? -0.1 : 0.1, 0.14, 0)
        hub.add(disc, cal)
      }
      group.add(hub)
      wheels.push(hub)
      if (front) frontWheels.push(hub)
    }
    return { root: group, wheels, frontWheels, paint }
  }, [id, ghost])
  useLayoutEffect(() => {
    if (refs) refs.current = built
    return () => {
      if (refs && refs.current === built) refs.current = null
      // everything here was created fresh in the useMemo — release it all
      const disposed = new Set()
      built.root.traverse((o) => {
        if (!o.isMesh) return
        if (o.geometry && !disposed.has(o.geometry)) { disposed.add(o.geometry); o.geometry.dispose() }
        if (o.material && !disposed.has(o.material)) { disposed.add(o.material); o.material.dispose() }
      })
    }
  }, [built, refs])
  return <primitive object={built.root} />
}

/* per-model error boundary: broken GLB → procedural fallback */
class ModelBoundary extends Component {
  constructor(p) { super(p); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { /* expected when /assets/cars/*.glb isn't downloaded yet */ }
  render() {
    if (this.state.failed) return this.props.fallback
    return this.props.children
  }
}

/* probe for the GLB before letting useGLTF touch it — a missing file would
   otherwise poison the global LoadingManager (Vite serves index.html for
   unknown paths, so the loader "succeeds" then fails to parse, and the app
   loader never resolves). HEAD + content-type check avoids all of that. */
const probes = new Map()
function probe(id) {
  if (!probes.has(id)) {
    probes.set(id, fetch(`/assets/cars/${id}.glb`, { method: 'HEAD' })
      .then((r) => r.ok && !(r.headers.get('content-type') || '').includes('text/html'))
      .catch(() => false))
  }
  return probes.get(id)
}

/* warm the cache for every car that exists, so picking one swaps in instantly */
if (typeof window !== 'undefined') {
  for (const id of ['bugatti', 'mclaren', 'lambo', 'mercedes', 'spark']) {
    probe(id).then((ok) => { if (ok) useGLTF.preload(`/assets/cars/${id}.glb`, true) })
  }
}

/* a rival's real model (used up close; Rivals.jsx swaps to the procedural car
   when far away or on LOW graphics) */
function RivalGLBInner({ id, refs }) {
  const gltf = useGLTF(`/assets/cars/${id}.glb`, true)
  const inst = useMemo(() => cloneRig(carRig(id, gltf)), [gltf, id])
  useLayoutEffect(() => {
    refs.current = inst
    return () => { if (refs.current === inst) refs.current = null }
  }, [inst, refs])
  return <primitive object={inst.root} />
}
export function RivalGLB({ id, refs }) {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    probe(id).then((v) => { if (live && v) setOk(true) })
    return () => { live = false }
  }, [id])
  if (!ok) return null
  return (
    <ModelBoundary fallback={null}>
      <Suspense fallback={null}>
        <RivalGLBInner id={id} refs={refs} />
      </Suspense>
    </ModelBoundary>
  )
}

/* the drivable car body — swap-in replacement for the old inline GLTF handling.
   `refs` receives { root, wheels, frontWheels, paint } once the model resolves.
   Renders the procedural car immediately; swaps to the GLB if the probe passes. */
export default function CarModel({ id, refs }) {
  const [hasGlb, setHasGlb] = useState(false)
  // reset synchronously on id change — an effect would leave one render where the
  // NEW id mounts GLBCar under the OLD id's probe verdict, firing useGLTF on a
  // file that may not exist (the exact failure the probe prevents)
  const [prevId, setPrevId] = useState(id)
  if (prevId !== id) {
    setPrevId(id)
    setHasGlb(false)
  }
  useEffect(() => {
    let live = true
    probe(id).then((ok) => { if (live && ok) setHasGlb(true) })
    return () => { live = false }
  }, [id])
  if (!hasGlb) return <ProceduralCar id={id} refs={refs} />
  return (
    <ModelBoundary key={id} fallback={<ProceduralCar id={id} refs={refs} />}>
      <Suspense fallback={<ProceduralCar id={id} refs={refs} />}>
        <GLBCar id={id} refs={refs} />
      </Suspense>
    </ModelBoundary>
  )
}
