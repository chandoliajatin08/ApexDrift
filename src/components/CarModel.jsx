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

const WHEEL_RE = /wheel|tyre|tire|rim/i
const FRONT_RE = /(_|\b)(f[lr]?|front)(_|\b)|fl|fr/i

/* force-flip a model whose nose the heuristic gets wrong: { lambo: true } */
const NOSE_OVERRIDE = {}

/* scan a loaded scene: collect wheels (split front/rear) */
function analyse(root) {
  const wheels = [], frontWheels = []
  root.traverse((o) => {
    if (!o.isMesh) return
    const name = `${o.name} ${o.parent?.name || ''}`
    if (WHEEL_RE.test(name)) {
      o.rotation.order = 'YXZ'
      wheels.push(o)
    }
  })
  // fronts = wheel pivots on the nose half (+Z after normalize)
  if (wheels.length) {
    const zs = wheels.map((w) => new THREE.Vector3().setFromMatrixPosition(w.matrixWorld).z)
    const mid = (Math.min(...zs) + Math.max(...zs)) / 2
    wheels.forEach((w, i) => {
      if (zs[i] > mid + 0.01 || FRONT_RE.test(w.name)) frontWheels.push(w)
    })
  }
  return { wheels, frontWheels }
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

function GLBCar({ id, refs }) {
  const gltf = useGLTF(`/assets/cars/${id}.glb`, true) // true → DRACO decoding
  const built = useMemo(() => {
    const root = gltf.scene.clone(true)
    normalise(root, id)
    const { wheels, frontWheels } = analyse(root)
    // keep the model's authored materials — a downloaded hypercar's paint beats a
    // flat recolor; just push the env reflections so it sits in the sunset lighting
    root.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = true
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
    return { root, wheels, frontWheels }
  }, [gltf, id])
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
