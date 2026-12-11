/* AI race rivals: cheap procedural cars driven by stepRivals() in race.js.
   Procedural (not GLB) on purpose: five extra GLBs would blow the low-RAM budget. */
import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { game } from '../game/state'
import { RIVAL_COUNT, RIVAL_LOOKS, stepRivals } from '../game/race'
import { ProceduralCar } from './CarModel'

const HIT_R = 2.4 // metres between car centres before they touch

function Rival({ k }) {
  const ref = useRef()
  const wheels = useRef()
  useFrame((_, delta) => {
    const r = game.rivals[k], grp = ref.current
    if (!grp) return
    grp.visible = !!r
    if (!r) return
    grp.position.set(r.x, r.y, r.z)
    grp.rotation.y = r.heading
    const w = wheels.current
    if (w) for (const h of w.wheels) h.rotation.x += (r.v * Math.min(delta, 0.05)) / 0.36
  })
  return (
    <group ref={ref}>
      <ProceduralCar id={RIVAL_LOOKS[k]} refs={wheels} />
    </group>
  )
}

export default function Rivals() {
  const hitAt = useRef(-9)
  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05)
    stepRivals(dt)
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
