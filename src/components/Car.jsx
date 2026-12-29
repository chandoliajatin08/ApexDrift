import { useMemo, useRef, useEffect, useState } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import {
  game, keys, pts, N, HW, ALT_HW, RACE_LAPS, SECTORS,
  tangentAt, normalAt, nearestIdx, nearestIdxNear, hwAt, edgeAt, bankAt, wallAt, mapKey, pushToast, saveGhost, setQuality,
  altPts, altN, altTangentAt, altNormalAt, altNearest, altSeg, JUNCTION,
} from '../game/state'
import { updateAudio, toggleMute } from '../game/audio'
import { stepVehicle, newDrivetrain, prepare } from '../game/physics'
import { updateCheckpoint, allCheckpoints } from '../game/race'
import CarModel, { ProceduralCar } from './CarModel'

const fmt = (ms) => {
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  const t = Math.floor(ms % 1000)
  return `${m}:${String(s).padStart(2, '0')}.${String(t).padStart(3, '0')}`
}

/* frame-rate-independent exponential smoothing factor */
const damp = (k, dt) => 1 - Math.exp(-k * dt)
const ringDist = (a, b) => Math.min(Math.abs(a - b), N - Math.abs(a - b))

/* scratch objects — no per-frame allocation */
const camTarget = new THREE.Vector3()
const _dayCol = new THREE.Color()
const _sunDay = new THREE.Color(0xffd9a0)
const _sunDusk = new THREE.Color(0xff8146)
const _sunNight = new THREE.Color(0x36507c)
const _fogDay = new THREE.Color(0xd8b48f)
const _fogNight = new THREE.Color(0x1d2434)

/* ---------- particle helpers ---------- */

/* generic Points sim: dust (tan, sinks) & tire smoke (grey, grows over 1 s) */
function makePointsSim(count) {
  return {
    pos: new Float32Array(count * 3),
    life: new Float32Array(count),
    vel: new Float32Array(count * 3),
    next: 0, acc: 0, count,
  }
}
function pointsGeo(sim) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(sim.pos, 3))
  g.setAttribute('aLife', new THREE.BufferAttribute(sim.life, 1))
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  return g
}
const pointsVert = (growth) => /* glsl */`
  attribute float aLife;
  varying float vLife;
  void main() {
    vLife = aLife;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = (${growth} / max(1.0, -mv.z)) * (1.9 - aLife);
    gl_Position = projectionMatrix * mv;
  }`
const pointsFrag = (r, g2, b, a) => /* glsl */`
  varying float vLife;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    gl_FragColor = vec4(${r}, ${g2}, ${b}, smoothstep(0.5, 0.1, d) * vLife * ${a});
  }`

function stepSim(sim, dt, gravity) {
  for (let i = 0; i < sim.count; i++) {
    if (sim.life[i] <= 0) continue
    sim.life[i] = Math.max(0, sim.life[i] - dt * sim.decay)
    sim.pos[i * 3] += sim.vel[i * 3] * dt
    sim.pos[i * 3 + 1] += sim.vel[i * 3 + 1] * dt
    sim.pos[i * 3 + 2] += sim.vel[i * 3 + 2] * dt
    sim.vel[i * 3 + 1] += gravity * dt
  }
}
function spawnAt(sim, x, y, z, vx, vy, vz) {
  const i = sim.next
  sim.next = (sim.next + 1) % sim.count
  sim.pos[i * 3] = x; sim.pos[i * 3 + 1] = y; sim.pos[i * 3 + 2] = z
  sim.vel[i * 3] = vx; sim.vel[i * 3 + 1] = vy; sim.vel[i * 3 + 2] = vz
  sim.life[i] = 1
}

/* dust kicked up on grass */
function Dust() {
  const sim = useMemo(() => { const s = makePointsSim(64); s.decay = 1 / 1.1; return s }, [])
  const geo = useMemo(() => pointsGeo(sim), [sim])
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: pointsVert('160.0'),
    fragmentShader: pointsFrag('0.63', '0.56', '0.44', '0.5'),
  }), [])
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    const g = game
    if (!g.onTrack && g.kmh > 18 && g.seg === 'ground') {
      sim.acc += dt * Math.min(48, g.kmh * 0.4)
      const sinH = Math.sin(g.heading), cosH = Math.cos(g.heading)
      while (sim.acc >= 1) {
        sim.acc -= 1
        const lat = (Math.random() - 0.5) * 2.2
        spawnAt(sim,
          g.pos.x - sinH * 1.9 + cosH * lat, g.y + 0.15, g.pos.z - cosH * 1.9 - sinH * lat,
          -sinH * 2 + (Math.random() - 0.5) * 2.5, 1.2 + Math.random() * 1.6, -cosH * 2 + (Math.random() - 0.5) * 2.5)
      }
    } else sim.acc = 0
    stepSim(sim, dt, -1.4)
    geo.attributes.position.needsUpdate = true
    geo.attributes.aLife.needsUpdate = true
  })
  return <points geometry={geo} material={mat} frustumCulled={false} />
}

/* grey tire smoke while drifting — billboards grow and fade over ~1 s */
function Smoke() {
  const sim = useMemo(() => { const s = makePointsSim(96); s.decay = 1; return s }, [])
  const geo = useMemo(() => pointsGeo(sim), [sim])
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: pointsVert('300.0'),
    fragmentShader: pointsFrag('0.72', '0.72', '0.74', '0.4'),
  }), [])
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    const g = game
    if (g.drift.active && g.onTrack) {
      sim.acc += dt * 55
      const sinH = Math.sin(g.heading), cosH = Math.cos(g.heading)
      while (sim.acc >= 1) {
        sim.acc -= 1
        const lat = (Math.random() < 0.5 ? -0.85 : 0.85) + (Math.random() - 0.5) * 0.3
        spawnAt(sim,
          g.pos.x - sinH * 1.5 + cosH * lat, g.y + 0.3, g.pos.z - cosH * 1.5 - sinH * lat,
          (Math.random() - 0.5) * 1.6, 0.9 + Math.random(), (Math.random() - 0.5) * 1.6)
      }
    } else sim.acc = 0
    stepSim(sim, dt, 0.6) // smoke rises
    geo.attributes.position.needsUpdate = true
    geo.attributes.aLife.needsUpdate = true
  })
  return <points geometry={geo} material={mat} frustumCulled={false} />
}

/* rubber laid behind the rear tires while drifting — 600-quad ring buffer */
const SKID_N = 600
const SKID_LAT = [-0.85, 0.85] // hoisted: was re-allocated every skid-pair spawn
const _m4 = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _v = new THREE.Vector3()
const _s = new THREE.Vector3(1, 1, 1)
function SkidMarks() {
  const ref = useRef()
  const alphas = useMemo(() => new Float32Array(SKID_N), [])
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(0.34, 1.4)
    g.rotateX(-Math.PI / 2)
    g.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(alphas, 1))
    return g
  }, [alphas])
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: /* glsl */`
      attribute float aAlpha;
      varying float vA;
      void main() {
        vA = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main() { gl_FragColor = vec4(0.02, 0.02, 0.025, vA); }`,
  }), [])
  const st = useRef({ next: 0, acc: 0 })
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    const m = ref.current
    if (!m) return
    const g = game
    if (g.drift.active && g.onTrack) {
      st.current.acc += dt
      const sinH = Math.sin(g.heading), cosH = Math.cos(g.heading)
      while (st.current.acc >= 0.045) {
        st.current.acc -= 0.045
        for (const lat of SKID_LAT) {
          const i = st.current.next
          st.current.next = (st.current.next + 1) % SKID_N
          _q.setFromEuler(_e.set(0, g.heading, 0))
          _v.set(g.pos.x - sinH * 1.45 + cosH * lat, g.y + 0.03, g.pos.z - cosH * 1.45 - sinH * lat)
          _m4.compose(_v, _q, _s)
          m.setMatrixAt(i, _m4)
          alphas[i] = 0.75
        }
      }
      m.instanceMatrix.needsUpdate = true
    } else st.current.acc = 0
    for (let i = 0; i < SKID_N; i++) if (alphas[i] > 0) alphas[i] = Math.max(0, alphas[i] - dt * 0.1)
    geo.attributes.aAlpha.needsUpdate = true
  })
  return <instancedMesh ref={ref} args={[geo, mat, SKID_N]} frustumCulled={false} />
}

/* translucent replay of the best lap */
function GhostCar() {
  const ref = useRef()
  useFrame(() => {
    const o = ref.current
    if (!o) return
    const gh = game.ghost
    const show = gh && gh.length > 10 && game.raceOn && game.route === 'main'
    o.visible = !!show
    if (!show) return
    const t = (performance.now() - game.lapStart) / 100
    const i = Math.floor(t)
    if (i >= gh.length - 1) { o.visible = false; return }
    const f = t - i, a = gh[i], b = gh[i + 1]
    const gx = a[0] + (b[0] - a[0]) * f, gz = a[1] + (b[1] - a[1]) * f
    // ride the road surface — Sepang has real elevation (flat maps: y=0 anyway)
    const gi = nearestIdx(gx, gz)
    o.position.set(gx, pts[gi.idx].y + 0.02, gz)
    let dh = b[2] - a[2]
    if (dh > Math.PI) dh -= Math.PI * 2
    if (dh < -Math.PI) dh += Math.PI * 2
    o.rotation.y = a[2] + dh * f
  })
  return <group ref={ref} visible={false}><ProceduralCar ghost /></group>
}

export default function Car() {
  const group = useRef()
  const bob = useRef()
  const sunRef = useRef()
  const ambRef = useRef()
  const flameL = useRef()
  const flameR = useRef()
  const { scene } = useThree()
  const carRefs = useRef(null)
  const [carId, setCarId] = useState(game.spec.id)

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
  const prevKeys = useRef({ r: false, m: false, c: false, g: false, t: false, e: false, q: false })
  const sim = useRef({ wt: 0, fov: 62, lastRec: 0, sectors: [0, 0], roll: 0 })

  useFrame(({ camera, clock }, delta) => {
    const dt = Math.min(delta, 0.05)
    const g = game
    const now = clock.elapsedTime
    if (g.spec.id !== carId) setCarId(g.spec.id)

    const throttleKey = (keys.KeyW || keys.ArrowUp) ? 1 : 0
    const throttle = g.started && !g.raceOver ? throttleKey : 0 // countdown lockout
    const brake = g.started && (keys.KeyS || keys.ArrowDown) ? 1 : 0
    const steerIn = ((keys.KeyA || keys.ArrowLeft) ? 1 : 0) - ((keys.KeyD || keys.ArrowRight) ? 1 : 0)
    const hand = keys.Space ? 1 : 0

    if (keys.KeyM && !prevKeys.current.m) toggleMute()
    prevKeys.current.m = !!keys.KeyM

    /* nitro — hold N, 3 s of boost, refilled by drifting */
    g.nitroOn = !!keys.KeyN && g.nitro > 0.02 && g.started && !g.raceOver && throttle > 0
    if (g.nitroOn) g.nitro = Math.max(0, g.nitro - dt / 3)

    /* nearest point on both routes — 3D distance so the flyover crossing
       over the main straight never confuses route detection. The windowed
       lookup anchors on last frame's index so Sepang's two near-parallel
       straights can never steal the car's spline index mid-lap. */
    const main = nearestIdxNear(g.pos.x, g.pos.z, g.navIdx)
    g.navIdx = main.idx
    const alt = altNearest(g.pos.x, g.pos.z, g.y)
    const mainD3 = Math.hypot(main.dist, g.y - (pts[main.idx].y || 0))

    if (g.route === 'main') {
      const nearA = ringDist(main.idx, JUNCTION.iA) < JUNCTION.win
      const nearB = ringDist(main.idx, JUNCTION.iB) < JUNCTION.win
      // must actually be ON the ramp (within its width, at its height) — being
      // merely near an elevated deck must not teleport the car up onto it
      if ((nearA || nearB) && alt.dist < mainD3 - 0.4
          && alt.dist < ALT_HW + 1.5 && Math.abs(altPts[alt.idx].y - g.y) < 2.5) {
        g.route = 'alt'
        g.lapDirty = true // this lap's ghost recording now has a hole in it
        pushToast(nearA ? '↗ FLYOVER → RIVER TUNNEL' : '↘ TUNNEL → FLYOVER')
      }
    } else if ((alt.idx < 36 || alt.idx > altN - 36) && mainD3 < alt.dist - 0.4) {
      g.route = 'main'
      g.prevIdx = main.idx // resync — stale from before the alt detour would fake a lap
      pushToast('BACK ON THE CIRCUIT')
    }

    let idx = main.idx
    if (g.route === 'alt') {
      idx = alt.idx
      g.altIdx = idx
      g.seg = altSeg[idx]
      g.onTrack = alt.dist <= ALT_HW + 1.2
      g.y += (altPts[idx].y - g.y) * damp(9, dt)
    } else {
      g.seg = 'ground'
      // CONTINUOUS road height: project the car onto the local spline segment
      // and lerp the two sample heights, then add the lateral bank. A stepped
      // per-sample target + soft damping is exactly what made the car float
      // over crests and sink into climbs at speed on the real circuit.
      const a = pts[idx]
      const nxt = pts[(idx + 1) % N]
      const prv = pts[(idx - 1 + N) % N]
      const dxF = nxt.x - a.x, dzF = nxt.z - a.z
      const tF = ((g.pos.x - a.x) * dxF + (g.pos.z - a.z) * dzF) / (dxF * dxF + dzF * dzF || 1)
      let yLine
      if (tF >= 0) yLine = a.y + (nxt.y - a.y) * Math.min(1, tF)
      else {
        const dxB = prv.x - a.x, dzB = prv.z - a.z
        const tB = ((g.pos.x - a.x) * dxB + (g.pos.z - a.z) * dzB) / (dxB * dxB + dzB * dzB || 1)
        yLine = a.y + (prv.y - a.y) * Math.min(1, Math.max(0, tB))
      }
      const nrm = normalAt(idx)
      const sideNow = (g.pos.x - a.x) * nrm.x + (g.pos.z - a.z) * nrm.z
      const yRoad = yLine + bankAt(idx) * sideNow
      // real tracks (per-point width) end at the painted edge; the city keeps
      // its wider shoulder feel
      g.onTrack = Math.abs(sideNow) <= edgeAt(idx, sideNow) + (game.track.hw ? 0.6 : 1.4)
      // tight follow — the target is continuous so it can be stiff without pops
      g.y += (yRoad - g.y) * damp(16, dt)
    }
    const underground = g.seg === 'tunnel' || g.seg === 'glass'

    /* ---------- vehicle dynamics: tires, weight transfer, engine, gearbox ---------- */
    const topSpeed = g.spec.topKmh / 3.6
    const speedFrac = THREE.MathUtils.clamp(Math.abs(g.vf) / topSpeed, 0, 1)
    const c = g.car
    if (keys.KeyG && !prevKeys.current.g) { c.auto = !c.auto; pushToast(c.auto ? 'GEARBOX — AUTO' : 'GEARBOX — MANUAL (E up · Q down)') }
    if (keys.KeyT && !prevKeys.current.t) { c.tc = !c.tc; pushToast(c.tc ? 'TRACTION CONTROL ON' : 'TRACTION CONTROL OFF') }
    const up = !!keys.KeyE && !prevKeys.current.e
    const down = !!keys.KeyQ && !prevKeys.current.q
    if ((up || down) && c.auto) { c.auto = false; pushToast('GEARBOX — MANUAL') }
    prevKeys.current.g = !!keys.KeyG; prevKeys.current.t = !!keys.KeyT
    prevKeys.current.e = !!keys.KeyE; prevKeys.current.q = !!keys.KeyQ

    g.steer += (steerIn - g.steer) * damp(8, dt)
    g.heading += stepVehicle(g, {
      throttle, brake, steer: g.steer, hand, nitro: g.nitroOn, up, down,
    }, g.spec, { surface: g.onTrack ? 1 : 0.5, offroad: !g.onTrack, pitch: g.pitch }, dt)
    const slip = Math.atan2(g.vr, Math.abs(g.vf) + 2) // body slip, for drift scoring

    const sinH = Math.sin(g.heading)
    const cosH = Math.cos(g.heading)
    g.pos.x += (sinH * g.vf + cosH * g.vr) * dt
    g.pos.z += (cosH * g.vf - sinH * g.vr) * dt
    g.kmh = Math.abs(g.vf) * 3.6

    /* ---------- drift scoring ---------- */
    {
      const d = g.drift
      d.angle = Math.abs(slip) * 57.296
      const drifting = d.angle > 12 && g.kmh > 60 && g.started && !g.raceOver
      if (drifting) {
        d.active = true
        d.time = (d.time || 0) + dt
        d.combo = Math.min(5, 1 + Math.floor(d.time / 2)) // +1× every 2 s held
        d.score += g.kmh * d.angle * dt * 0.02 * d.combo
        d.end = 0
        g.nitro = Math.min(1, g.nitro + dt / 6) // drifting refills nitro
      } else if (d.active) {
        d.end = (d.end || 0) + dt
        if (d.end > 0.6) {
          if (d.score >= 100) {
            d.banked += Math.round(d.score)
            d.popup = { text: `+${Math.round(d.score)} DRIFT!${d.combo > 1 ? ` ×${d.combo}` : ''}`, id: ++d.popupId }
            if (d.combo > d.bestCombo) {
              d.bestCombo = d.combo
              try { localStorage.setItem('apex-drift-combo', String(d.combo)) } catch { /* private mode */ }
            }
          }
          d.active = false; d.score = 0; d.time = 0; d.combo = 1
        }
      }
    }

    /* guardrail collision — slide along the wall instead of leaving the road.
       Real tracks (per-point width) wall at the barrier just off the painted
       edge; the city keeps its wider shoulder. */
    g.onCurb = false
    {
      const n = g.route === 'alt' ? altNormalAt(idx) : normalAt(idx)
      const c = g.route === 'alt' ? altPts[idx] : pts[idx]
      const side = (g.pos.x - c.x) * n.x + (g.pos.z - c.z) * n.z
      const realTrack = !!game.track.hw
      const hwHere = realTrack ? edgeAt(idx, side) : HW // widened edge on this side
      // where the map model has its own wall close to the edge (Sepang pit wall,
      // pit-exit nose) stop the car body (~1.1 m half width) at THAT wall
      const wOff = realTrack ? wallAt(idx, side) : 0
      const LIM = g.route === 'alt' ? ALT_HW - 0.35
        : hwHere + (realTrack ? (wOff ? Math.min(0.9, hwAt(idx) + wOff - 1.1 - hwHere) : 0.9) : 1.9)
      if (g.route === 'main') {
        g.onCurb = realTrack
          ? Math.abs(side) > hwHere - 0.9 && Math.abs(side) < LIM // kerb band at the (widened) edge
          : Math.abs(side) > HW - 0.3 && Math.abs(side) < HW + 1.5
      }
      let open = false
      if (g.route === 'main') {
        const dA = ringDist(idx, JUNCTION.iA)
        const dB = ringDist(idx, JUNCTION.iB)
        open = (dA < JUNCTION.win && Math.sign(side) === JUNCTION.sideA)
            || (dB < JUNCTION.win && Math.sign(side) === JUNCTION.sideB)
      }
      if (!open && Math.abs(side) > LIM) {
        const excess = Math.abs(side) - LIM
        g.pos.x -= n.x * excess * Math.sign(side)
        g.pos.z -= n.z * excess * Math.sign(side)
        g.vr *= 0.35
        g.vf *= 0.965
        g.car.r *= 0.5 // the wall kills most of the spin
        if (excess > 0.3) g.bump = Math.min(1, g.bump + excess * 0.2) // wall thump → camera kick
      }
    }

    /* slope pitch + bank roll from the route */
    let targetPitch = 0
    let targetRoll = 0
    if (g.route === 'alt') {
      const t3 = altTangentAt(idx)
      // with 'YXZ' order, +rotation.x pitches the nose DOWN — negate so climbs lift it
      targetPitch = -Math.asin(THREE.MathUtils.clamp(t3.y, -1, 1))
      const fwd = Math.sign(t3.x * sinH + t3.z * cosH) || 1
      targetPitch *= fwd
    } else if (game.track.hw) {
      // real circuit: pitch with the road gradient, roll with the lateral bank
      const aP = pts[(idx - 1 + N) % N], bP = pts[(idx + 1) % N]
      const ds = Math.hypot(bP.x - aP.x, bP.z - aP.z) || 1
      const slope = (bP.y - aP.y) / ds
      const tng = tangentAt(idx)
      const fwd = Math.sign(tng.x * sinH + tng.z * cosH) || 1
      targetPitch = -Math.atan(slope) * fwd
      targetRoll = -Math.atan(bankAt(idx)) * fwd
    }
    g.pitch += (targetPitch - g.pitch) * damp(6, dt)
    sim.current.roll += (targetRoll - sim.current.roll) * damp(6, dt)

    /* body pitch/roll from the model's own load transfer — braking dives the
       nose (+x), acceleration squats it (-x), cornering rolls it outward */
    const wtTarget = THREE.MathUtils.clamp(-c.ax * 0.0028, -0.04, 0.05)
    sim.current.wt += (wtTarget - sim.current.wt) * damp(10, dt)

    const grp = group.current
    grp.position.set(g.pos.x, g.y, g.pos.z)
    grp.rotation.y = g.heading
    grp.rotation.x = g.pitch + sim.current.wt
    grp.rotation.z = THREE.MathUtils.clamp(c.ay * (g.spec.roll ?? 0.004), -0.07, 0.07) + sim.current.roll

    /* wheels + suspension bob (guarded — GLB may still be resolving) */
    const car = carRefs.current
    const P = prepare(g.spec)
    // locked wheels (handbrake) stop turning; spinning drive wheels over-rotate
    const wheelW = g.vf / P.wheelR * (hand && Math.abs(g.vf) > 1 ? 0 : 1 + 0.25 * c.spin)
    g.wheelSpin = (g.wheelSpin + wheelW * dt) % (Math.PI * 2)
    if (car) {
      for (const w of car.wheels) w.rotation.x = g.wheelSpin
      // road wheel angle from the physics (speed-limited lock), nudged toward the
      // driver's input so steering reads at speed too; Ackermann: inside wheel
      // turns tighter than the outside one, like real steering geometry
      const ang = c.delta + (g.steer * P.lock - c.delta) * 0.35
      const tn = Math.tan(ang)
      for (const w of car.frontWheels) {
        const inner = Math.sign(w.position.x) === Math.sign(ang) ? -1 : 1
        w.rotation.y = Math.atan(P.L * tn / (P.L + inner * 0.5 * P.track * Math.abs(tn)))
      }
    }
    if (bob.current) {
      const bobAmp = (g.onTrack ? 0.018 : 0.045) * THREE.MathUtils.clamp(Math.abs(g.vf) / 18, 0, 1)
      bob.current.position.y = (Math.sin(now * 13.7) + Math.sin(now * 8.9) * 0.6) * bobAmp
    }

    /* nitro exhaust flames */
    if (flameL.current) {
      const on = g.nitroOn
      flameL.current.visible = on
      flameR.current.visible = on
      if (on) {
        const pulse = 1 + Math.sin(now * 70) * 0.25
        flameL.current.scale.set(1, pulse, 1)
        flameR.current.scale.set(1, 1 / pulse, 1)
      }
    }

    /* wrong-way detection */
    if (g.raceOn && g.route === 'main' && g.kmh > 20) {
      const tng = tangentAt(idx)
      const along = (sinH * tng.x + cosH * tng.z) * Math.sign(g.vf || 1)
      g.wrongTime = along < -0.35 ? g.wrongTime + dt : 0
    } else g.wrongTime = 0
    g.wrongWay = g.wrongTime > 2

    /* reset to track — edge-triggered so it fires once per press */
    if (keys.KeyR && !prevKeys.current.r) {
      if (g.route === 'alt') {
        const t = altTangentAt(idx)
        g.pos.x = altPts[idx].x; g.pos.z = altPts[idx].z
        g.y = altPts[idx].y
        g.heading = Math.atan2(t.x, t.z)
      } else {
        const t = tangentAt(idx)
        g.pos.copy(pts[idx])
        g.y = pts[idx].y // road height (0 on city, real elevation on Sepang)
        g.heading = Math.atan2(t.x, t.z)
        g.navIdx = idx
      }
      g.vf = 0; g.vr = 0; g.pitch = 0
      g.car = newDrivetrain(g.spec)
      sim.current.wt = 0
      camPos.current.set(
        g.pos.x - Math.sin(g.heading) * 6.2,
        g.y + 2.35,
        g.pos.z - Math.cos(g.heading) * 6.2,
      )
    }
    prevKeys.current.r = !!keys.KeyR

    /* ---------- lap / sector / ghost bookkeeping ---------- */
    if (g.raceOn && g.route === 'main') {
      // ghost recording — phase-correct 10 Hz: snapping the anchor to frame time
      // would stretch every interval by a frame remainder and make replays run fast
      if (now - sim.current.lastRec > 1) sim.current.lastRec = now // resync after lap start / stalls
      while (now - sim.current.lastRec >= 0.1 && g.ghostRec.length < 3600) {
        sim.current.lastRec += 0.1
        g.ghostRec.push([+g.pos.x.toFixed(2), +g.pos.z.toFixed(2), +g.heading.toFixed(3)])
      }
      // sector splits
      for (let s = 0; s < SECTORS.length; s++) {
        if (g.sector === s && g.prevIdx < SECTORS[s] && idx >= SECTORS[s]) {
          g.sector = s + 1
          const t = performance.now() - g.lapStart
          sim.current.sectors[s] = t
          if (g.bestSectors && g.bestSectors[s]) {
            g.sectorFlash = { delta: t - g.bestSectors[s], id: (g.sectorFlash?.id || 0) + 1 }
          }
        }
      }
      updateCheckpoint(g, idx)
      const crossedLine = g.prevIdx > N * 0.9 && idx < N * 0.1
      // crossing with gates missing (cut, or leaving the grid) doesn't count
      if (crossedLine && !allCheckpoints(g) && g.cp > 0) {
        pushToast(`⚠ MISSED CHECKPOINT ${g.cp + 1}`)
      }
      if (crossedLine && allCheckpoints(g)) {
        const t = performance.now() - g.lapStart
        g.lapStart = performance.now()
        g.lap += 1
        g.cp = 0
        g.sector = 0
        g.lastLap = t
        g.lapTimes.push(t)
        if (!g.best || t < g.best) {
          g.best = t
          try { localStorage.setItem(mapKey('apex-best'), String(Math.round(t))) } catch { /* private mode */ }
          // a lap that detoured through the alt route has a hole in its recording —
          // keep the previous coherent ghost rather than saving a teleporting one
          if (!g.lapDirty) saveGhost(g.ghostRec.slice(), sim.current.sectors.slice())
          pushToast('★ NEW BEST LAP! ' + fmt(t))
        } else {
          pushToast(`Lap ${g.lap - 1} — ${fmt(t)}`)
        }
        g.lapDirty = false
        g.ghostRec.length = 0
        sim.current.lastRec = now
        // race over after RACE_LAPS
        if (g.lapTimes.length >= RACE_LAPS) {
          g.raceOn = false
          g.raceOver = true
          g.totalTime = g.lapTimes.reduce((a, b) => a + b, 0)
        }
      }
      g.prevIdx = idx
    }

    /* ---------- cameras: C cycles BACK · CLOSE BACK · FRONT ---------- */
    if (keys.KeyV && !prevKeys.current.v) {
      setQuality(g.quality === 'low' ? 'high' : 'low')
      pushToast(g.quality === 'low' ? 'GRAPHICS — LOW (faster)' : 'GRAPHICS — HIGH')
    }
    prevKeys.current.v = !!keys.KeyV
    if (keys.KeyC && !prevKeys.current.c) {
      g.cam = (g.cam + 1) % 3
      pushToast(['◉ CAMERA — BACK', '◉ CAMERA — CLOSE BACK', '◉ CAMERA — FRONT'][g.cam])
    }
    prevKeys.current.c = !!keys.KeyC
    if (g.cam === 2) {
      // FRONT: ahead of the car looking back at it — you watch the nose work
      const ahead = 7.4 + Math.abs(g.vf) * 0.006
      camTarget.set(g.pos.x + sinH * ahead, g.y + 2.0, g.pos.z + cosH * ahead)
    } else if (g.cam === 1) {
      // CLOSE BACK: tight bumper-hugging chase
      const back = (underground ? 4.2 : 4.5) + Math.abs(g.vf) * 0.009
      camTarget.set(g.pos.x - sinH * back, g.y + 1.7 + Math.abs(g.vf) * 0.004, g.pos.z - cosH * back)
    } else {
      // BACK: the classic chase
      const back = (underground ? 5.4 : 6.2) + Math.abs(g.vf) * 0.016
      camTarget.set(
        g.pos.x - sinH * back,
        g.y + (underground ? 1.9 : 2.35) + Math.abs(g.vf) * 0.008,
        g.pos.z - cosH * back,
      )
    }
    camPos.current.lerp(camTarget, damp(g.cam === 1 ? 32 : 25, dt))
    camera.position.copy(camPos.current)
    g.bump = (g.bump || 0) * Math.exp(-3 * dt) // collision impulse decays
    let shake = 0.05 * speedFrac + (!g.onTrack && g.kmh > 20 ? 0.05 : 0) + g.bump * 0.35
    if (g.onCurb && g.kmh > 30) shake += 0.035 // curb rumble
    if (shake > 0.002) {
      const rumble = g.onCurb ? Math.sin(now * 90) * 0.4 : 0
      camera.position.x += (Math.sin(now * 37.1) + Math.sin(now * 59.3) * 0.5 + rumble) * shake * 0.5
      camera.position.y += (Math.sin(now * 43.7) + Math.sin(now * 71.9) * 0.5 + rumble) * shake * 0.5
    }
    if (g.cam === 2) camera.lookAt(g.pos.x - sinH * 2.5, g.y + 0.8, g.pos.z - cosH * 2.5)
    else camera.lookAt(g.pos.x + sinH * 5, g.y + 1.0, g.pos.z + cosH * 5)
    const fovTarget = 55 + 13 * Math.pow(speedFrac, 1.3) + (g.nitroOn ? 4 : 0)
    sim.current.fov += (fovTarget - sim.current.fov) * damp(6, dt)
    camera.fov = sim.current.fov
    camera.updateProjectionMatrix()

    /* ---------- 8-minute day-night cycle: sun, ambient, fog, windows ----------
       City only. Sepang is a fixed clean midday (plain sky set in App.jsx), so
       we hold the sun high and never tint its flat-colour fog. */
    const isCity = game.map === 'city'
    const cyc = (now % 480) / 480
    const elev = isCity ? 0.55 + 0.45 * Math.sin(cyc * Math.PI * 2) : 0.92
    g.night = isCity ? THREE.MathUtils.clamp((0.45 - elev) / 0.35, 0, 1) : 0
    const sun = sunRef.current
    if (sun) {
      const az = cyc * Math.PI * 2 + 0.6 // full revolution per cycle — continuous across the wrap
      const snap = 8
      const ax = Math.round(g.pos.x / snap) * snap
      const az2 = Math.round(g.pos.z / snap) * snap
      sun.position.set(ax + Math.cos(az) * 140, 30 + 90 * elev, az2 + Math.sin(az) * 140)
      sun.target.position.set(ax, 0, az2)
      sun.target.updateMatrixWorld()
      sun.intensity = 0.25 + 1.9 * elev
      if (elev > 0.45) _dayCol.lerpColors(_sunDusk, _sunDay, (elev - 0.45) / 0.55)
      else _dayCol.lerpColors(_sunNight, _sunDusk, elev / 0.45)
      sun.color.copy(_dayCol)
    }
    if (ambRef.current) ambRef.current.intensity = 0.18 + 0.42 * elev
    if (scene.fog && isCity) scene.fog.color.lerpColors(_fogDay, _fogNight, g.night)

    /* headlights matter underground and at night */
    if (headRef.current) {
      const want = underground ? 22 : g.night * 14
      headRef.current.intensity += (want - headRef.current.intensity) * damp(6, dt)
    }

    /* engine / wind / screech / tunnel audio */
    updateAudio({
      spec: g.spec,
      rpmAbs: c.rpm,
      dt,
      rpm: c.rpm / P.redline,
      kmh: g.kmh,
      throttle: c.shift > 0 ? 0 : throttle,
      screech: g.drift.active || (c.spin > 0 && g.kmh > 15) || (!!hand && Math.abs(g.vr) > 2.5 && g.kmh > 30),
      tunnel: underground,
    })
  })

  return (
    <>
      <ambientLight ref={ambRef} color={0x445566} intensity={0.5} />
      <directionalLight
        ref={sunRef}
        color={0xffd9a0}
        intensity={1.9}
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
      {/* YXZ: pitch/roll apply in the car's own frame after yaw */}
      <group ref={group} rotation-order="YXZ">
        <group ref={bob}>
          <CarModel id={carId} refs={carRefs} />
          {/* nitro exhaust flames */}
          <mesh ref={flameL} visible={false} position={[-0.4, 0.42, -2.5]} rotation-x={-Math.PI / 2}>
            <coneGeometry args={[0.13, 0.9, 8]} />
            <meshBasicMaterial color={0x63b3ff} transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
          <mesh ref={flameR} visible={false} position={[0.4, 0.42, -2.5]} rotation-x={-Math.PI / 2}>
            <coneGeometry args={[0.13, 0.9, 8]} />
            <meshBasicMaterial color={0x63b3ff} transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
        </group>
        {/* headlight pool — underground + night */}
        <pointLight ref={headRef} position={[0, 1.2, 3.4]} color={0xfff2d0} intensity={0} distance={38} decay={1.6} />
      </group>
      <Dust />
      <Smoke />
      <SkidMarks />
      <GhostCar />
    </>
  )
}
