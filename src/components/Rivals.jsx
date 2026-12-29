/* AI race rivals driven by stepRivals() in race.js.
   Level of detail: the three nearest rivals within LOD_NEAR metres show their
   real car model (a shared, merged clone — see CarModel.carRig); everyone else,
   and everyone on LOW graphics, is the cheap procedural car. */
import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { game } from '../game/state'
import { RIVAL_COUNT, RIVAL_LOOKS, stepRivals } from '../game/race'
import { ProceduralCar, RivalGLB } from './CarModel'

const HIT_R = 2.4 // metres between car centres before they touch
const LOD_NEAR = 90 // metres: real model inside this range…
const LOD_MAX = 3   // …for at most this many rivals at once

function Rival({ k }) {
  const ref = useRef()
  const near = useRef()
  const far = useRef()
  const glb = useRef()
  const proc = useRef()
  const prevHeading = useRef(null)
  useFrame((_, delta) => {
    const r = game.rivals[k], grp = ref.current
    if (!grp) return
    grp.visible = !!r
    if (!r) return
    const dt = Math.min(delta, 0.05)
    grp.position.set(r.x, r.y, r.z)
    grp.rotation.y = r.heading
    const showGlb = !!r.lod && !!glb.current
    if (near.current) near.current.visible = showGlb
    if (far.current) far.current.visible = !showGlb
    // front wheels follow the path: steer angle = atan(wheelbase · yaw rate / v)
    let dh = prevHeading.current == null ? 0 : r.heading - prevHeading.current
    if (dh > Math.PI) dh -= Math.PI * 2
    if (dh < -Math.PI) dh += Math.PI * 2
    prevHeading.current = r.heading
    const steer = r.v > 1 && dt > 0 ? Math.max(-0.5, Math.min(0.5, Math.atan(2.9 * dh / dt / r.v))) : 0
    const w = showGlb ? glb.current : proc.current
    if (w) {
      for (const h of w.wheels) h.rotation.x += (r.v * dt) / 0.36
      for (const h of w.frontWheels) h.rotation.y += (steer - h.rotation.y) * Math.min(1, dt * 10)
    }
  })
  return (
    <group ref={ref}>
      <group ref={far}><ProceduralCar id={RIVAL_LOOKS[k]} refs={proc} /></group>
      <group ref={near} visible={false}><RivalGLB id={RIVAL_LOOKS[k]} refs={glb} /></group>
    </group>
  )
}

const _d = []
export default function Rivals() {
  const hitAt = useRef(-9)
  useFrame(({ clock, camera }, delta) => {
    const dt = Math.min(delta, 0.05)
    stepRivals(dt)
    // level of detail: nearest LOD_MAX rivals to the camera get the real model
    const rv = game.rivals
    _d.length = 0
    for (let i = 0; i < rv.length; i++) {
      const dx = rv[i].x - camera.position.x, dz = rv[i].z - camera.position.z
      _d.push([dx * dx + dz * dz, i])
      rv[i].lod = false
    }
    if (game.quality !== 'low') {
      _d.sort((a, b) => a[0] - b[0])
      for (let j = 0; j < Math.min(LOD_MAX, _d.length); j++) if (_d[j][0] < LOD_NEAR * LOD_NEAR) rv[_d[j][1]].lod = true
    }
    // soft contact: push the player out of any rival and scrub some speed
    const g = game
    if (g.route !== 'main') return
    for (const r of g.rivals) {
      const dx = g.pos.x - r.x, dz = g.pos.z - r.z
      const d2 = dx * dx + dz * dz
      if (d2 > HIT_R * HIT_R || Math.abs(g.y - r.y) > 2) continue
      const d = Math.sqrt(d2) || 0.01
      const push = HIT_R - d
      g.pos.x += (dx / d) * push
      g.pos.z += (dz / d) * push
      if (clock.elapsedTime - hitAt.current > 0.6 && g.kmh > 15) {
        hitAt.current = clock.elapsedTime
        g.vf *= 0.8
        g.bump = 0.7
      }
    }
  })
  return Array.from({ length: RIVAL_COUNT }, (_, k) => <Rival key={k} k={k} />)
}
