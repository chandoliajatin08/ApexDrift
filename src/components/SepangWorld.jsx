/* SepangWorld — the imported Sepang International Circuit GLB as a race map.
 *
 * This mounts INSTEAD of the procedural city world (never both at once — the
 * target PC has ~1.6 GB free RAM). It renders the full venue model (true-meter
 * scale, dropped so the asphalt lands on the extracted racing line's y=0
 * reference) plus SepangTrackKit (barriers/kerbs/start gantry) built on that
 * same line. Lighting (sun + ambient) comes from <Car/>, which stays mounted
 * across maps, so we don't duplicate lights here.
 */
import { Component, Suspense, useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { useGLTF, Clouds, Cloud } from '@react-three/drei'
import { SEPANG_TRACK } from '../game/maps/sepangTrack.data'
import SepangTrackKit from './SepangTrackKit'

/* the GLB is TRUE METERS (the venue spans ~2.2 km), so it renders at scale 1
   and is only dropped so the asphalt lands at the extracted racing line's y=0
   reference. The physics spline was extracted from this exact model, so the
   car sits ON the visible road — same coordinates, same elevation. */
export const SEPANG = {
  url: '/assets/map/sepang_international_circuit_2025_layout_compressed.glb',
  roadY: SEPANG_TRACK.drop,
  scale: 1,
}

function placeSepang(root) {
  root.scale.setScalar(SEPANG.scale)
  root.position.y = -SEPANG.roadY * SEPANG.scale
  root.updateMatrixWorld(true)
}

function SepangGLB() {
  const gltf = useGLTF(SEPANG.url, true)
  const root = useMemo(() => {
    const r = gltf.scene.clone(true)
    placeSepang(r)
    r.traverse((o) => {
      if (!o.isMesh) return
      // the circuit is the environment: it RECEIVES the car's shadow but does
      // not CAST (casting 464k tris every frame would sink the UHD 620)
      o.castShadow = false
      o.receiveShadow = true
      // the big merged meshes get mis-culled after the raw transform (bad bounding
      // spheres) → whole track sections vanish. Disable culling so nothing pops out.
      o.frustumCulled = false
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of mats) {
        if (!m) continue
        // render both faces so you never see THROUGH the road/barriers from the
        // low chase-cam angle (single-sided asphalt was disappearing)
        m.side = THREE.DoubleSide
        if ('envMapIntensity' in m) m.envMapIntensity = 1.1
        // transmission forces an extra full scene render each frame — kill it
        if (m.transmission > 0) { m.transmission = 0; m.transparent = true; m.depthWrite = false; m.needsUpdate = true }
      }
    })
    return r
  }, [gltf])
  return <primitive object={root} />
}

/* missing/broken GLB → a plain ground plane so the game still runs */
class MapBoundary extends Component {
  constructor(p) { super(p); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() {}
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

/* probe before useGLTF touches it — a missing file makes Vite serve index.html,
   which the loader "succeeds" on then fails to parse, poisoning the global
   LoadingManager (same pattern CarModel.jsx uses for the car GLBs). */
let sepangOk = null
function probeSepang() {
  if (!sepangOk) {
    sepangOk = fetch(SEPANG.url, { method: 'HEAD' })
      .then((r) => r.ok && !(r.headers.get('content-type') || '').includes('text/html'))
      .catch(() => false)
  }
  return sepangOk
}
if (typeof window !== 'undefined') {
  probeSepang().then((ok) => { if (ok) useGLTF.preload(SEPANG.url, true) })
}

function GroundPlane() {
  // horizon floor well BELOW the venue model (whose terrain skirt reaches ~-88
  // after the drop) — it only fills the far distance, never pokes through
  return (
    <mesh rotation-x={-Math.PI / 2} position={[-250, -30, 90]} receiveShadow>
      <planeGeometry args={[9000, 9000]} />
      <meshStandardMaterial color={0x3a4d38} roughness={1} />
    </mesh>
  )
}

/* a few soft clouds high over the circuit — instanced billboards, cheap enough
   for the UHD 620 (kept to a low segment budget) */
function SkyClouds() {
  return (
    <Clouds limit={60} range={80}>
      <Cloud seed={1} segments={12} bounds={[700, 50, 700]} volume={160} color="#ffffff" opacity={0.7} position={[-500, 340, -150]} speed={0.06} />
      <Cloud seed={2} segments={12} bounds={[800, 50, 500]} volume={180} color="#eef3f8" opacity={0.6} position={[350, 380, -450]} speed={0.05} />
      <Cloud seed={3} segments={10} bounds={[650, 50, 650]} volume={150} color="#ffffff" opacity={0.55} position={[150, 320, 350]} speed={0.07} />
      <Cloud seed={4} segments={10} bounds={[600, 50, 600]} volume={140} color="#f4f8fc" opacity={0.5} position={[-300, 360, 400]} speed={0.05} />
    </Clouds>
  )
}

export default function SepangWorld() {
  const [hasGlb, setHasGlb] = useState(false)
  useEffect(() => {
    let live = true
    probeSepang().then((ok) => { if (live && ok) setHasGlb(true) })
    return () => { live = false }
  }, [])
  return (
    <group>
      <GroundPlane />
      {/* drei's Clouds pulls its sprite from a CDN at runtime — offline or
          blocked, that throw used to take down the whole Canvas. Isolate it. */}
      <MapBoundary fallback={null}>
        <Suspense fallback={null}>
          <SkyClouds />
        </Suspense>
      </MapBoundary>
      <SepangTrackKit />
      {hasGlb && (
        <MapBoundary fallback={null}>
          <Suspense fallback={null}>
            <SepangGLB />
          </Suspense>
        </MapBoundary>
      )}
    </group>
  )
}
