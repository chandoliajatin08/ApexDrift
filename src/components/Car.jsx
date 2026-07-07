import { useMemo, useRef, useEffect } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import {
  game, keys, pts, N, HW, WHEEL_R, ALT_HW,
  tangentAt, normalAt, nearestIdx, pushToast,
  altPts, altN, altTangentAt, altNormalAt, altNearest, altSeg, JUNCTION,
} from '../game/state'

const fmt = (ms) => {
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  const t = Math.floor(ms % 1000)
  return `${m}:${String(s).padStart(2, '0')}.${String(t).padStart(3, '0')}`
}

const camTarget = new THREE.Vector3() // scratch — avoid per-frame allocation

export default function Car() {
  const group = useRef()
  const sunRef = useRef()
  const { scene } = useThree()
  const gltf = useGLTF('/assets/ferrari.glb')

  const { model, wheels, frontWheels, paint, detail, wing, spoiler } = useMemo(() => {
    // clone per mount: attaching the shared cached scene directly breaks under
    // StrictMode remounts (the unmounting copy detaches it from the new parent)
    const model = (gltf.scene.children[0] || gltf.scene).clone(true)
    model.traverse((o) => { if (o.isMesh) o.castShadow = true })

    /* Lamborghini-style Verde Mantis pearl paint */
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x1f9e42, metalness: 0.85, roughness: 0.15,
      clearcoat: 1.0, clearcoatRoughness: 0.04, envMapIntensity: 1.5,
    })
    const detail = new THREE.MeshStandardMaterial({ color: 0x111318, metalness: 1.0, roughness: 0.4 })
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0c0f14, metalness: 0.25, roughness: 0, transmission: 0.6, transparent: true,
    })
    const bodyMesh = model.getObjectByName('body')
    if (bodyMesh) bodyMesh.material = paint
    for (const nm of ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr', 'trim']) {
      const m = model.getObjectByName(nm)
      if (m) m.material = detail
    }
    const gm = model.getObjectByName('glass')
    if (gm) gm.material = glass

    const wheels = []
    const frontWheels = []
    for (const nm of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
      const w = model.getObjectByName(nm)
      if (w) {
        w.rotation.order = 'YXZ'
        wheels.push(w)
        if (nm.includes('_f')) frontWheels.push(w)
      }
    }
    if (frontWheels.length && frontWheels[0].position.z < 0) model.rotation.y = Math.PI
    const rearZ = frontWheels.length && frontWheels[0].position.z < 0 ? 1 : -1

    /* brand-specific aero parts (toggled per selected car) */
    const black = new THREE.MeshStandardMaterial({ color: 0x0c0e12, metalness: 0.6, roughness: 0.35 })
    const wing = new THREE.Group() // McLaren: tall GT wing
    {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.07, 0.5), paint)
      bar.position.set(0, 1.32, rearZ * 2.05)
      const plateL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.55), black)
      plateL.position.set(-0.95, 1.32, rearZ * 2.05)
      const plateR = plateL.clone()
      plateR.position.x = 0.95
      const pylonL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.36, 0.12), black)
      pylonL.position.set(-0.55, 1.12, rearZ * 2.02)
      const pylonR = pylonL.clone()
      pylonR.position.x = 0.55
      wing.add(bar, plateL, plateR, pylonL, pylonR)
      for (const m of wing.children) m.castShadow = true
    }
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.06, 0.34), black) // Bugatti: low lip
    spoiler.position.set(0, 1.02, rearZ * 2.12)
    spoiler.castShadow = true
    model.add(wing, spoiler)

    return { model, wheels, frontWheels, paint, detail, wing, spoiler }
  }, [gltf])

  /* attach the sun's shadow target to the scene */
  useEffect(() => {
    const sun = sunRef.current
    if (sun) scene.add(sun.target)
    return () => { if (sun) scene.remove(sun.target) }
  }, [scene])

  const camPos = useRef(new THREE.Vector3(
    game.pos.x - Math.sin(game.heading) * 12, 6,
    game.pos.z - Math.cos(game.heading) * 12,
  ))
  const headRef = useRef()

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.05)
    const g = game

    /* live restyle when the player picks a car */
    if (paint.userData.carId !== g.spec.id) {
      paint.color.setHex(g.spec.color)
      paint.userData.carId = g.spec.id
      wing.visible = g.spec.id === 'mclaren'
      spoiler.visible = g.spec.id === 'bugatti'
      // rims: polished silver on the Bugatti, gunmetal otherwise
      detail.color.setHex(g.spec.id === 'bugatti' ? 0xc8ccd4 : 0x111318)
      detail.roughness = g.spec.id === 'bugatti' ? 0.25 : 0.4
    }

    const throttle = (keys.KeyW || keys.ArrowUp) ? 1 : 0
    const brake = (keys.KeyS || keys.ArrowDown) ? 1 : 0
    const steerIn = ((keys.KeyA || keys.ArrowLeft) ? 1 : 0) - ((keys.KeyD || keys.ArrowRight) ? 1 : 0)
    const hand = keys.Space ? 1 : 0

    /* nearest point on both routes — 3D distance so the flyover crossing
       over the main straight never confuses route detection */
    const main = nearestIdx(g.pos.x, g.pos.z)
    const alt = altNearest(g.pos.x, g.pos.z, g.y)
    const mainD3 = Math.hypot(main.dist, g.y)

    if (g.route === 'main') {
      const nearA = Math.abs(main.idx - JUNCTION.iA) < JUNCTION.win
      const nearB = Math.abs(main.idx - JUNCTION.iB) < JUNCTION.win
      if ((nearA || nearB) && alt.dist < mainD3 - 0.4) {
        g.route = 'alt'
        pushToast(nearA ? '↗ FLYOVER → RIVER TUNNEL' : '↘ TUNNEL → FLYOVER')
      }
    } else if ((alt.idx < 36 || alt.idx > altN - 36) && mainD3 < alt.dist - 0.4) {
      g.route = 'main'
      pushToast('BACK ON THE CIRCUIT')
    }

    let idx = main.idx
    if (g.route === 'alt') {
      idx = alt.idx
      g.altIdx = idx
      g.seg = altSeg[idx]
      g.onTrack = alt.dist <= ALT_HW + 1.2
      g.y += (altPts[idx].y - g.y) * Math.min(1, dt * 9)
    } else {
      g.seg = 'ground'
      g.onTrack = main.dist <= HW + 1.4
      g.y += (0 - g.y) * Math.min(1, dt * 9)
    }
    const underground = g.seg === 'tunnel' || g.seg === 'glass'

    /* longitudinal — engine and top speed come from the selected car */
    const topSpeed = g.spec.topKmh / 3.6
    const engine = g.spec.engine * (g.onTrack ? 1 : 0.3)
    if (g.started) {
      if (throttle) g.vf += engine * dt
      if (brake) g.vf -= (g.vf > 0.5 ? 46 + topSpeed * 0.25 : 10) * dt
    }
    g.vf -= g.vf * (g.onTrack ? 0.49 : 1.6) * dt
    g.vf = THREE.MathUtils.clamp(g.vf, -12, topSpeed + 0.2)

    /* steering — heavier at speed */
    g.steer += (steerIn - g.steer) * Math.min(1, dt * 8)
    const eff = THREE.MathUtils.clamp(g.vf / 10, -1, 1)
    const steerStrength = (2.4 + hand * 0.9) / (1 + Math.abs(g.vf) * 0.022)
    g.heading += g.steer * steerStrength * eff * dt * 2.2

    /* lateral grip / drift */
    const grip = g.onTrack ? (hand ? 1.7 : 6.5) : 2.5
    g.vr += g.steer * g.vf * 0.5 * dt
    g.vr *= Math.exp(-grip * dt)

    const sinH = Math.sin(g.heading)
    const cosH = Math.cos(g.heading)
    g.pos.x += (sinH * g.vf + cosH * g.vr) * dt
    g.pos.z += (cosH * g.vf - sinH * g.vr) * dt
    g.kmh = Math.abs(g.vf) * 3.6

    /* guardrail collision — slide along the wall instead of leaving the road */
    {
      const n = g.route === 'alt' ? altNormalAt(idx) : normalAt(idx)
      const c = g.route === 'alt' ? altPts[idx] : pts[idx]
      const side = (g.pos.x - c.x) * n.x + (g.pos.z - c.z) * n.z
      const LIM = g.route === 'alt' ? ALT_HW - 0.35 : HW + 1.9
      // junction gaps — let the car leave through the ramp opening
      let open = false
      if (g.route === 'main') {
        const dA = Math.min(Math.abs(idx - JUNCTION.iA), N - Math.abs(idx - JUNCTION.iA))
        const dB = Math.min(Math.abs(idx - JUNCTION.iB), N - Math.abs(idx - JUNCTION.iB))
        open = (dA < JUNCTION.win && Math.sign(side) === JUNCTION.sideA)
            || (dB < JUNCTION.win && Math.sign(side) === JUNCTION.sideB)
      }
      if (!open && Math.abs(side) > LIM) {
        const excess = Math.abs(side) - LIM
        g.pos.x -= n.x * excess * Math.sign(side)
        g.pos.z -= n.z * excess * Math.sign(side)
        g.vr *= 0.35
        g.vf *= 0.965
      }
    }

    /* slope pitch from the route tangent */
    let targetPitch = 0
    if (g.route === 'alt') {
      const t3 = altTangentAt(idx)
      targetPitch = Math.asin(THREE.MathUtils.clamp(t3.y, -1, 1))
      // going backwards along the spline → flip sign
      const fwd = Math.sign(t3.x * Math.sin(g.heading) + t3.z * Math.cos(g.heading)) || 1
      targetPitch *= fwd
    }
    g.pitch += (targetPitch - g.pitch) * Math.min(1, dt * 6)

    const grp = group.current
    grp.position.set(g.pos.x, g.y, g.pos.z)
    grp.rotation.y = g.heading
    grp.rotation.x = g.pitch
    grp.rotation.z = THREE.MathUtils.clamp(-g.vr * 0.018, -0.07, 0.07)
    g.wheelSpin = (g.wheelSpin + (g.vf / WHEEL_R) * dt) % (Math.PI * 2) // wrap: huge values jitter
    for (const w of wheels) w.rotation.x = g.wheelSpin
    for (const w of frontWheels) w.rotation.y = g.steer * 0.42

    /* reset to track */
    if (keys.KeyR) {
      if (g.route === 'alt') {
        const t = altTangentAt(idx)
        g.pos.x = altPts[idx].x; g.pos.z = altPts[idx].z
        g.y = altPts[idx].y
        g.heading = Math.atan2(t.x, t.z)
      } else {
        const t = tangentAt(idx)
        g.pos.copy(pts[idx])
        g.heading = Math.atan2(t.x, t.z)
      }
      g.vf = 0; g.vr = 0
    }

    /* lap logic (main circuit only) */
    if (g.raceOn && g.route === 'main') {
      if (idx > N * 0.45 && idx < N * 0.55) g.passedHalf = true
      if (g.passedHalf && g.prevIdx > N * 0.9 && idx < N * 0.1) {
        const t = performance.now() - g.lapStart
        g.lapStart = performance.now()
        g.lap += 1
        g.passedHalf = false
        g.lastLap = t
        if (!g.best || t < g.best) {
          g.best = t
          localStorage.setItem('apex-best', String(Math.round(t)))
          pushToast('★ NEW BEST LAP! ' + fmt(t))
        } else {
          pushToast(`Lap ${g.lap - 1} — ${fmt(t)}`)
        }
      }
      g.prevIdx = idx
    }

    /* chase camera — close and low, tight follow even at top speed */
    const back = (underground ? 5.4 : 6.2) + Math.abs(g.vf) * 0.016
    camTarget.set(
      g.pos.x - sinH * back,
      g.y + (underground ? 1.9 : 2.35) + Math.abs(g.vf) * 0.008,
      g.pos.z - cosH * back,
    )
    camPos.current.lerp(camTarget, Math.min(1, dt * 25))
    camera.position.copy(camPos.current)
    camera.lookAt(g.pos.x + sinH * 5, g.y + 1.0, g.pos.z + cosH * 5)
    camera.fov = Math.min(80, 60 + Math.abs(g.vf) * 0.14)
    camera.updateProjectionMatrix()

    /* headlights on underground */
    if (headRef.current) {
      const want = underground ? 22 : 0
      headRef.current.intensity += (want - headRef.current.intensity) * Math.min(1, dt * 6)
    }

    /* sun follows the car in 8 m steps — continuous motion makes shadows shimmer */
    const sun = sunRef.current
    if (sun) {
      const snap = 8
      const ax = Math.round(g.pos.x / snap) * snap
      const az = Math.round(g.pos.z / snap) * snap
      sun.position.set(ax + 120, 90, az + 60)
      sun.target.position.set(ax, 0, az)
      sun.target.updateMatrixWorld()
    }
  })

  return (
    <>
      <directionalLight
        ref={sunRef}
        color={0xffd9a0}
        intensity={2.0}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-far={600}
        shadow-bias={-0.0003}
        shadow-normalBias={0.4}
      />
      <group ref={group}>
        <primitive object={model} />
        {/* headlight pool — fades in underground */}
        <pointLight ref={headRef} position={[0, 1.2, 3.4]} color={0xfff2d0} intensity={0} distance={38} decay={1.6} />
      </group>
    </>
  )
}

useGLTF.preload('/assets/ferrari.glb')
