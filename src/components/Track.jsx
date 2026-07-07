import { useMemo, useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useTexture, useGLTF } from '@react-three/drei'
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js'
import { pts, N, HW, tangentAt, normalAt, minDistToTrack, RIVER, JUNCTION, ALT_HW, TUN_HW, TUN_H, TUNNEL, altPts, altN, altTangentAt, altNormalAt, altSeg, minDistToAltSurface } from '../game/state'

/* flat ribbon that follows the track loop */
function ribbonGeometry(inner, outer, y, colorFn, vScale = 0.35) {
  const pos = [], idx = [], col = [], uv = []
  for (let i = 0; i < N; i++) {
    const n = normalAt(i), p = pts[i]
    pos.push(p.x + n.x * outer, y, p.z + n.z * outer)
    pos.push(p.x + n.x * inner, y, p.z + n.z * inner)
    uv.push(0, i * vScale, 1, i * vScale)
    if (colorFn) { const c = colorFn(i); col.push(c.r, c.g, c.b, c.r, c.g, c.b) }
    const a = i * 2, b = i * 2 + 1, c2 = ((i + 1) % N) * 2, d = ((i + 1) % N) * 2 + 1
    idx.push(a, b, c2, b, d, c2)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/* vertical strip (guardrail) following the loop at a lateral offset;
   skipQuad(i) leaves openings (e.g. ramp junctions) */
function wallGeometry(off, y0, y1, skipQuad) {
  const pos = [], idx = [], uv = []
  for (let i = 0; i < N; i++) {
    const n = normalAt(i), p = pts[i]
    const x = p.x + n.x * off, z = p.z + n.z * off
    pos.push(x, y1, z, x, y0, z)
    uv.push(i * 0.5, 1, i * 0.5, 0)
    if (skipQuad && skipQuad(i)) continue
    const a = i * 2, b = i * 2 + 1, c2 = ((i + 1) % N) * 2, d = ((i + 1) % N) * 2 + 1
    idx.push(a, b, c2, b, d, c2)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function bannerTexture() {
  const c = document.createElement('canvas')
  c.width = 1024; c.height = 128
  const g = c.getContext('2d')
  g.fillStyle = '#101318'; g.fillRect(0, 0, 1024, 128)
  for (let x = 0; x < 1024; x += 32) {
    for (let y = 0; y < 128; y += 32) {
      if (((x + y) / 32) % 2 === 0) { g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(x, y, 32, 32) }
    }
  }
  g.fillStyle = '#fff'
  g.font = '900 72px Segoe UI, system-ui'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText('GUWAHATI GP', 512, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

const red = new THREE.Color(0xd93025)
const white = new THREE.Color(0xf2f2f2)
const dark = new THREE.Color(0x4a4a50)
const stripe = (i) => (Math.floor(i / 6) % 2 === 0 ? red : white)
const dashes = (i) => (Math.floor(i / 5) % 2 ? dark : white)

/* real photoscanned pine (Poly Haven pine_tree_01, mesh-simplified), instanced near the track */
function PineForest() {
  const { scene } = useGLTF('/assets/pine_tree.glb')

  const { sources, transforms } = useMemo(() => {
    scene.updateMatrixWorld(true)
    const sources = []
    scene.traverse((o) => { if (o.isMesh) sources.push(o) })
    for (const m of sources) {
      m.material.side = THREE.DoubleSide
      if (m.material.transparent) {
        m.material.transparent = false
        m.material.alphaTest = 0.25
        m.material.depthWrite = true
      }
    }
    let seed = 913
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const transforms = []
    for (let k = 0; k < 400 && transforms.length < 6; k++) {
      const x = (rnd() - 0.5) * 900
      const z = (rnd() - 0.5) * 900
      const d = minDistToTrack(x, z)
      if (d < HW + 10 || d > 45) continue // small ring of hero trees near the circuit
      if (minDistToAltSurface(x, z) < TUN_HW + 8) continue
      transforms.push({ x, z, rot: rnd() * Math.PI * 2, s: 0.9 + rnd() * 0.5 })
    }
    return { sources, transforms }
  }, [scene])

  return sources.map((m, mi) => (
    <instancedMesh
      key={mi}
      args={[m.geometry, m.material, transforms.length]}
      ref={(el) => {
        if (!el) return
        const outer = new THREE.Matrix4()
        const q = new THREE.Quaternion()
        const e = new THREE.Euler()
        for (let i = 0; i < transforms.length; i++) {
          const t = transforms[i]
          q.setFromEuler(e.set(0, t.rot, 0))
          outer.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s, t.s))
          outer.multiply(m.matrixWorld)
          el.setMatrixAt(i, outer)
        }
        el.instanceMatrix.needsUpdate = true
      }}
    />
  ))
}

/* facade textures — windows, storefronts, signboards baked into canvases */
function facadeTexture(kind, seedIn) {
  const S = 256
  const c = document.createElement('canvas'); c.width = c.height = S
  const e = document.createElement('canvas'); e.width = e.height = S
  const g = c.getContext('2d'); const ge = e.getContext('2d')
  let seed = seedIn
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  g.fillStyle = '#cfc8ba'; g.fillRect(0, 0, S, S)
  ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S)

  const win = (x, y, w, h) => {
    const lit = rnd() < 0.4
    g.fillStyle = '#4a4038'; g.fillRect(x - 2, y - 2, w + 4, h + 4) // frame
    g.fillStyle = lit ? '#ffd27a' : '#26303d'; g.fillRect(x, y, w, h)
    if (lit) { ge.fillStyle = '#8a6a30'; ge.fillRect(x, y, w, h) }
  }

  if (kind === 'house') {
    for (let r = 0; r < 2; r++) for (let col = 0; col < 3; col++) win(28 + col * 76, 30 + r * 90, 46, 56)
    g.fillStyle = '#5d4634'; g.fillRect(106, 196, 44, 60) // door
  } else if (kind === 'tower') {
    for (let r = 0; r < 6; r++) for (let col = 0; col < 5; col++) win(14 + col * 48, 12 + r * 40, 30, 26)
  } else { // shop
    for (let col = 0; col < 3; col++) win(24 + col * 80, 16, 52, 44) // upper flat
    const signCols = ['#b8302c', '#1b6f9e', '#1f7a3d', '#b8681f']
    g.fillStyle = signCols[Math.floor(rnd() * signCols.length)]
    g.fillRect(0, 78, S, 42) // signboard
    g.fillStyle = '#fff'; g.font = 'bold 26px Segoe UI'; g.textAlign = 'center'
    const names = ['SHARMA STORES', 'CHAI POINT', 'GS ROAD BAZAAR', 'AUTO WORKS', 'HOTEL BRAHMAPUTRA', 'PAN GHAR']
    g.fillText(names[Math.floor(rnd() * names.length)], S / 2, 108)
    for (let s = 0; s < 8; s++) { // awning stripes
      g.fillStyle = s % 2 ? '#e8e4da' : '#b8302c'
      g.fillRect(s * 32, 120, 32, 18)
    }
    g.fillStyle = '#31424f'; g.fillRect(10, 146, S - 20, 100) // glass storefront
    ge.fillStyle = '#5a4a28'; ge.fillRect(10, 146, S - 20, 100)
    g.fillStyle = '#20303c'
    for (let d = 0; d < 4; d++) g.fillRect(18 + d * 60, 146, 4, 100)
  }
  const mk = (cv) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t }
  return { map: mk(c), emissiveMap: mk(e) }
}

/* homes, shops and towers lining the circuit — instanced per type */
function Buildings() {
  const { types, roofs } = useMemo(() => {
    let seed = 501
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const palette = [0xfff2dd, 0xf0d9b8, 0xd8e2ea, 0xead7cf, 0xe2e8d8, 0xf3e3c0]
    const types = {
      house: { tex: facadeTexture('house', 11), list: [] },
      shop: { tex: facadeTexture('shop', 77), list: [] },
      tower: { tex: facadeTexture('tower', 313), list: [] },
    }
    const roofs = []
    for (let i = 0; i < N; i += 4) {
      for (const side of [1, -1]) {
        if (rnd() < 0.45) continue
        const n = normalAt(i), p = pts[i], t = tangentAt(i)
        const off = (HW + 15 + rnd() * 18) * side
        const x = p.x + n.x * off
        const z = p.z + n.z * off
        if (minDistToTrack(x, z) < HW + 13) continue
        if (x > RIVER.xMin - 12 && x < RIVER.xMax + 12 && z < RIVER.zMax) continue // not in the river
        if (minDistToAltSurface(x, z) < TUN_HW + 10) continue // clear of the flyover/tunnel corridor
        const r = rnd()
        const kind = r < 0.28 ? 'shop' : r < 0.42 ? 'tower' : 'house'
        const b = {
          x, z,
          ry: -Math.atan2(t.x, t.z) + (side > 0 ? 0 : Math.PI),
          w: kind === 'shop' ? 12 + rnd() * 5 : kind === 'tower' ? 11 + rnd() * 4 : 8 + rnd() * 4,
          h: kind === 'shop' ? 7 + rnd() * 2 : kind === 'tower' ? 17 + rnd() * 14 : 6 + rnd() * 3,
          d: 8 + rnd() * 4,
          c: palette[Math.floor(rnd() * palette.length)],
        }
        types[kind].list.push(b)
        if (kind !== 'tower') roofs.push(b) // tin pyramid roofs on low buildings
      }
    }
    return { types, roofs }
  }, [])

  const bake = (list, yOf, sOf) => (el) => {
    if (!el) return
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const col = new THREE.Color()
    for (let i = 0; i < list.length; i++) {
      const t = list[i]
      q.setFromEuler(e.set(0, t.ry, 0))
      m4.compose(new THREE.Vector3(t.x, yOf(t), t.z), q, sOf(t))
      el.setMatrixAt(i, m4)
      col.setHex(t.c)
      el.setColorAt(i, col)
    }
    el.instanceMatrix.needsUpdate = true
    if (el.instanceColor) el.instanceColor.needsUpdate = true
  }

  const roofGeo = useMemo(() => {
    const gRoof = new THREE.CylinderGeometry(0.02, Math.SQRT1_2, 1, 4, 1)
    gRoof.rotateY(Math.PI / 4)
    return gRoof
  }, [])

  return (
    <group>
      {Object.values(types).map((ty, k) => (
        <instancedMesh
          key={k}
          args={[undefined, undefined, ty.list.length]}
          castShadow
          ref={bake(ty.list, (t) => t.h / 2, (t) => new THREE.Vector3(t.w, t.h, t.d))}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial
            map={ty.tex.map}
            emissiveMap={ty.tex.emissiveMap}
            emissive={0xffffff}
            emissiveIntensity={0.55}
            roughness={0.85}
          />
        </instancedMesh>
      ))}
      {/* tin roofs */}
      <instancedMesh
        args={[roofGeo, undefined, roofs.length]}
        castShadow
        ref={(el) => {
          if (!el) return
          const m4 = new THREE.Matrix4()
          const q = new THREE.Quaternion()
          const e = new THREE.Euler()
          const col = new THREE.Color()
          const roofCols = [0x8f3b2d, 0x7a4a3a, 0x5f6b72, 0x9c5a30]
          for (let i = 0; i < roofs.length; i++) {
            const t = roofs[i]
            q.setFromEuler(e.set(0, t.ry, 0))
            m4.compose(
              new THREE.Vector3(t.x, t.h + t.w * 0.16, t.z), q,
              new THREE.Vector3(t.w * 1.18, t.w * 0.34, t.d * 1.18),
            )
            el.setMatrixAt(i, m4)
            col.setHex(roofCols[i % roofCols.length])
            el.setColorAt(i, col)
          }
          el.instanceMatrix.needsUpdate = true
          if (el.instanceColor) el.instanceColor.needsUpdate = true
        }}
      >
        <meshStandardMaterial roughness={0.6} metalness={0.35} />
      </instancedMesh>
    </group>
  )
}

/* animated river water — moving waves, fresnel toward the sky, sun glints */
function WaterSurface() {
  const matRef = useRef()
  useFrame(({ clock }) => {
    if (matRef.current) matRef.current.uniforms.uTime.value = clock.elapsedTime
  })
  const shader = useMemo(() => ({
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color(0x0a3540) },
      uShallow: { value: new THREE.Color(0x17606e) },
      uSky: { value: new THREE.Color(0xf0c088) },
      uSunDir: { value: new THREE.Vector3(0.55, 0.6, 0.35).normalize() },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uDeep, uShallow, uSky, uSunDir;
      varying vec3 vWorld;
      float wave(vec2 p, vec2 dir, float freq, float speed) {
        return sin(dot(p, dir) * freq + uTime * speed);
      }
      void main() {
        vec2 p = vWorld.xz;
        // layered directional waves -> perturbed normal
        float h1 = wave(p, vec2(0.02, 0.98), 0.55, 1.4);
        float h2 = wave(p, vec2(0.71, 0.71), 0.23, 0.9);
        float h3 = wave(p, vec2(-0.6, 0.8), 1.15, 2.2);
        vec3 n = normalize(vec3(h1 * 0.06 + h3 * 0.03, 1.0, h2 * 0.06 + h3 * 0.02));
        vec3 view = normalize(cameraPosition - vWorld);
        float facing = abs(dot(view, n));
        float fresnel = pow(1.0 - facing, 3.0);
        float depthMix = smoothstep(-8.0, 60.0, abs(vWorld.z + 300.0)) * 0.4;
        vec3 col = mix(mix(uDeep, uShallow, depthMix), uSky, fresnel * 0.85);
        // sun glints
        vec3 refl = reflect(-view, n);
        float spec = pow(max(dot(refl, uSunDir), 0.0), 220.0);
        col += vec3(1.0, 0.85, 0.6) * spec * 2.0;
        // subtle sparkle
        col += vec3(0.04) * max(h3, 0.0) * fresnel;
        gl_FragColor = vec4(col, 1.0);
      }`,
  }), [])
  return (
    <mesh position={[(RIVER.xMin + RIVER.xMax) / 2, 0.012, -1080]} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[RIVER.xMax - RIVER.xMin, 2040, 1, 1]} />
      <shaderMaterial ref={matRef} args={[shader]} side={THREE.DoubleSide} />
    </mesh>
  )
}

/* river bridge — Saraighat-style truss where the main straight crosses */
function RiverAndBridge() {
  const { deckL, deckR, railL, railR, posts, chord } = useMemo(() => {
    // find the contiguous run of samples on the bridge
    const onBridge = (i) => pts[i].x > RIVER.xMin - 20 && pts[i].x < RIVER.xMax + 20 && pts[i].z < RIVER.zMax
    let i0 = -1, i1 = -1
    for (let i = 0; i < N; i++) {
      if (onBridge(i)) { if (i0 < 0) i0 = i; i1 = i }
      else if (i0 >= 0 && i1 >= 0 && i > i1 + 4) break
    }
    const strip = (off, y0, y1) => {
      const pos = [], idx = [], uv = []
      let v = 0
      for (let i = i0; i <= i1; i++) {
        const n = normalAt(i), p = pts[i]
        const x = p.x + n.x * off, z = p.z + n.z * off
        pos.push(x, y1, z, x, y0, z)
        uv.push(v, 1, v, 0); v += 0.5
        if (i < i1) {
          const a = (i - i0) * 2, b = a + 1, c = a + 2, d = a + 3
          idx.push(a, b, c, b, d, c)
        }
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      g.setIndex(idx)
      g.computeVertexNormals()
      return g
    }
    const posts = []
    for (let i = i0; i <= i1; i += 5) {
      const n = normalAt(i), p = pts[i], t = tangentAt(i)
      posts.push({ x: p.x, z: p.z, nx: n.x, nz: n.z, ry: -Math.atan2(t.x, t.z) })
    }
    // longitudinal top chords connecting the portal tops (straight bridge)
    const first = posts[0], last = posts[posts.length - 1]
    const chordLen = Math.hypot(last.x - first.x, last.z - first.z)
    const chordMid = { x: (first.x + last.x) / 2, z: (first.z + last.z) / 2 }
    const chordRy = -Math.atan2(last.x - first.x, last.z - first.z) + Math.PI / 2
    return {
      deckL: strip(HW + 2.0, -1.6, 1.4), deckR: strip(-(HW + 2.0), -1.6, 1.4),
      railL: strip(HW + 1.95, 2.1, 2.4), railR: strip(-(HW + 1.95), 2.1, 2.4),
      posts, chord: { len: chordLen, mid: chordMid, ry: chordRy },
    }
  }, [])

  const steel = <meshStandardMaterial color={0x86929e} metalness={0.8} roughness={0.35} side={THREE.DoubleSide} />
  return (
    <group>
      {/* side girders + mid rails */}
      <mesh geometry={deckL} castShadow>{steel}</mesh>
      <mesh geometry={deckR} castShadow>{steel}</mesh>
      <mesh geometry={railL}>{steel}</mesh>
      <mesh geometry={railR}>{steel}</mesh>
      {/* truss portals over the deck */}
      {posts.map((p, i) => (
        <group key={i} position={[p.x, 0, p.z]} rotation-y={p.ry}>
          <mesh position={[-(HW + 2.0), 4.0, 0]} castShadow>
            <boxGeometry args={[0.4, 8.0, 0.4]} />
            {steel}
          </mesh>
          <mesh position={[HW + 2.0, 4.0, 0]} castShadow>
            <boxGeometry args={[0.4, 8.0, 0.4]} />
            {steel}
          </mesh>
          <mesh position={[0, 8.0, 0]} castShadow>
            <boxGeometry args={[(HW + 2.2) * 2, 0.4, 0.4]} />
            {steel}
          </mesh>
          {/* diagonal braces on the crossbeam corners */}
          <mesh position={[-(HW + 0.6), 7.2, 0]} rotation-z={0.7}>
            <boxGeometry args={[0.25, 2.6, 0.25]} />
            {steel}
          </mesh>
          <mesh position={[HW + 0.6, 7.2, 0]} rotation-z={-0.7}>
            <boxGeometry args={[0.25, 2.6, 0.25]} />
            {steel}
          </mesh>
        </group>
      ))}
      {/* top chords running the full span */}
      <group position={[chord.mid.x, 0, chord.mid.z]} rotation-y={chord.ry}>
        <mesh position={[0, 8.0, -(HW + 2.0)]} castShadow>
          <boxGeometry args={[chord.len, 0.35, 0.35]} />
          {steel}
        </mesh>
        <mesh position={[0, 8.0, HW + 2.0]} castShadow>
          <boxGeometry args={[chord.len, 0.35, 0.35]} />
          {steel}
        </mesh>
      </group>
    </group>
  )
}

/* coach side texture — ICF windows, doors, livery stripe */
function coachTexture(base, stripeCol) {
  const c = document.createElement('canvas')
  c.width = 512; c.height = 128
  const g = c.getContext('2d')
  g.fillStyle = base; g.fillRect(0, 0, 512, 128)
  g.fillStyle = stripeCol; g.fillRect(0, 46, 512, 26) // livery band
  // doors at each end
  g.fillStyle = 'rgba(0,0,0,.45)'
  g.fillRect(10, 18, 26, 92); g.fillRect(476, 18, 26, 92)
  // window row
  for (let i = 0; i < 9; i++) {
    const x = 58 + i * 44
    g.fillStyle = '#0d1420'
    g.fillRect(x, 34, 30, 30)
    g.fillStyle = 'rgba(150,190,220,.5)' // glass glint
    g.fillRect(x, 34, 30, 9)
    g.strokeStyle = 'rgba(0,0,0,.5)'; g.strokeRect(x - 1, 33, 32, 32)
  }
  // panel seams + grime along the sill
  g.fillStyle = 'rgba(0,0,0,.16)'
  for (let x = 0; x < 512; x += 64) g.fillRect(x, 12, 2, 104)
  g.fillRect(0, 108, 512, 8)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/* rail bridge parallel to the road bridge, with a train crossing it */
function TrainBridge() {
  const trainRef = useRef()
  const wheelRefs = useRef([])
  const DECK = 5.5
  const Z = -430 // just south of the race straight

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    if (trainRef.current) {
      trainRef.current.position.x = ((t * 26) % 1100) - 550
      const spin = (t * 26) / 0.45
      for (const w of wheelRefs.current) if (w) w.rotation.z = -spin
    }
  })

  const coachTex = useMemo(() => coachTexture('#1c4f9c', '#f5d34d'), [])
  const engineTex = useMemo(() => coachTexture('#8a1f1f', '#e8e4da'), [])

  const steel = <meshStandardMaterial color={0x7d8a96} metalness={0.8} roughness={0.4} />
  const piers = []
  for (let x = -280; x <= 280; x += 56) piers.push(x)
  const frames = []
  for (let x = -285; x <= 285; x += 30) frames.push(x)
  const coaches = [0, 1, 2, 3, 4, 5]
  const bogieX = [-5.4, 5.4] // per coach, two bogies
  let wk = 0

  return (
    <group position={[0, 0, Z]}>
      {/* deck */}
      <mesh position={[0, DECK, 0]} castShadow>
        <boxGeometry args={[620, 0.8, 5]} />
        {steel}
      </mesh>
      {/* twin running rails on sleepers */}
      <mesh position={[0, DECK + 0.46, -0.8]}><boxGeometry args={[620, 0.12, 0.12]} /><meshStandardMaterial color={0xb9bec4} metalness={0.95} roughness={0.25} /></mesh>
      <mesh position={[0, DECK + 0.46, 0.8]}><boxGeometry args={[620, 0.12, 0.12]} /><meshStandardMaterial color={0xb9bec4} metalness={0.95} roughness={0.25} /></mesh>
      <instancedMesh
        args={[undefined, undefined, 124]}
        ref={(el) => {
          if (!el) return
          const m4 = new THREE.Matrix4(), q = new THREE.Quaternion()
          for (let i = 0; i < 124; i++) {
            m4.compose(new THREE.Vector3(-307.5 + i * 5, DECK + 0.42, 0), q, new THREE.Vector3(1, 1, 1))
            el.setMatrixAt(i, m4)
          }
          el.instanceMatrix.needsUpdate = true
        }}
      >
        <boxGeometry args={[0.5, 0.1, 2.4]} />
        <meshStandardMaterial color={0x4c4438} roughness={1} />
      </instancedMesh>
      {/* piers */}
      {piers.map((x, i) => (
        <mesh key={i} position={[x, DECK / 2 - 0.8, 0]}>
          <cylinderGeometry args={[1.3, 1.6, DECK + 1.6, 10]} />
          <meshStandardMaterial color={0x9a958c} roughness={0.9} />
        </mesh>
      ))}
      {/* truss portals */}
      {frames.map((x, i) => (
        <group key={i} position={[x, 0, 0]}>
          <mesh position={[0, DECK + 3.2, -2.6]}><boxGeometry args={[0.35, 6.4, 0.35]} />{steel}</mesh>
          <mesh position={[0, DECK + 3.2, 2.6]}><boxGeometry args={[0.35, 6.4, 0.35]} />{steel}</mesh>
          <mesh position={[0, DECK + 6.4, 0]}><boxGeometry args={[0.35, 0.35, 5.6]} />{steel}</mesh>
        </group>
      ))}
      {/* the train — WDM diesel loco + ICF coaches */}
      <group ref={trainRef} position={[0, DECK + 0.52, 0]}>
        {/* locomotive */}
        <group position={[10, 0, 0]}>
          <mesh position={[0, 1.5, 0]} castShadow>
            <boxGeometry args={[9, 2.6, 3.1]} />
            <meshStandardMaterial map={engineTex} roughness={0.5} />
          </mesh>
          <mesh position={[1.2, 3.05, 0]}>
            <boxGeometry args={[6.2, 0.7, 2.9]} />
            <meshStandardMaterial color={0x5a1414} roughness={0.6} />
          </mesh>
          <mesh position={[4.1, 2.2, 0]}>{/* cab */}
            <boxGeometry args={[1.4, 1.9, 3.05]} />
            <meshStandardMaterial color={0xd8d2c4} roughness={0.55} />
          </mesh>
          <mesh position={[4.83, 2.35, 0]}>{/* windshield */}
            <boxGeometry args={[0.06, 0.8, 2.4]} />
            <meshStandardMaterial color={0x101822} roughness={0.1} metalness={0.4} />
          </mesh>
          <mesh position={[4.6, 0.55, 0]}>{/* pilot / cattle guard */}
            <boxGeometry args={[0.8, 0.9, 3.0]} />
            <meshStandardMaterial color={0x23272c} roughness={0.8} />
          </mesh>
          <mesh position={[-1.4, 3.5, 0]}>{/* exhaust */}
            <cylinderGeometry args={[0.16, 0.2, 0.5, 8]} />
            <meshStandardMaterial color={0x1a1a1a} roughness={0.9} />
          </mesh>
          {/* headlight */}
          <mesh position={[4.88, 2.9, 0]}>
            <sphereGeometry args={[0.18, 8, 8]} />
            <meshStandardMaterial color={0xfff2c0} emissive={0xffe9a0} emissiveIntensity={3} />
          </mesh>
        </group>
        {/* coaches */}
        {coaches.map((c) => (
          <group key={c} position={[-(c * 17) - 4, 0, 0]}>
            <mesh position={[0, 1.75, 0]} castShadow>
              <boxGeometry args={[15.5, 2.7, 3]} />
              <meshStandardMaterial map={coachTex} roughness={0.55} />
            </mesh>
            {/* curved ICF roof */}
            <mesh position={[0, 3.12, 0]} rotation-z={Math.PI / 2}>
              <cylinderGeometry args={[1.48, 1.48, 15.4, 12, 1, false, -Math.PI / 2.6, Math.PI / 1.3]} />
              <meshStandardMaterial color={0x9aa0a8} roughness={0.6} />
            </mesh>
            {/* vestibule gangway */}
            <mesh position={[8.2, 1.7, 0]}>
              <boxGeometry args={[1.1, 2.2, 2.2]} />
              <meshStandardMaterial color={0x14161a} roughness={0.95} />
            </mesh>
            {/* bogies + wheels */}
            {bogieX.map((bx, bi) => (
              <group key={bi} position={[bx, 0.15, 0]}>
                <mesh><boxGeometry args={[3.4, 0.5, 2.5]} /><meshStandardMaterial color={0x191c20} roughness={0.9} /></mesh>
                {[-1.1, 1.1].map((wx, wi) => (
                  <mesh key={wi} ref={(el) => { wheelRefs.current[wk++] = el }} position={[wx, -0.18, 0]} rotation-x={Math.PI / 2}>
                    <cylinderGeometry args={[0.45, 0.45, 3.15, 12]} />
                    <meshStandardMaterial color={0x2c2f33} metalness={0.7} roughness={0.45} />
                  </mesh>
                ))}
              </group>
            ))}
          </group>
        ))}
      </group>
    </group>
  )
}

/* a boat cruising the river south of the bridges */
function Boat() {
  const ref = useRef()
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const s = Math.sin(t * 0.045)
    const b = ref.current
    if (!b) return
    b.position.z = -1200 + s * 640 // ping-pong between the bridge and the horizon
    b.position.y = Math.sin(t * 1.3) * 0.1
    b.rotation.y = Math.cos(t * 0.045) > 0 ? 0 : Math.PI
    b.rotation.z = Math.sin(t * 0.9) * 0.02
  })
  return (
    <group ref={ref} position={[38, 0, -1200]}>
      <mesh position={[0, 0.7, 0]} castShadow>
        <boxGeometry args={[4.4, 1.3, 12]} />
        <meshStandardMaterial color={0x7a4b28} roughness={0.7} />
      </mesh>
      <mesh position={[0, 1.35, 5.6]}>
        <coneGeometry args={[2.2, 3, 4]} />
        <meshStandardMaterial color={0x7a4b28} roughness={0.7} />
      </mesh>
      <mesh position={[0, 2.2, -1]} castShadow>
        <boxGeometry args={[3.2, 1.8, 4.5]} />
        <meshStandardMaterial color={0xe8ddc4} roughness={0.8} />
      </mesh>
      <mesh position={[0, 3.3, -1]}>
        <boxGeometry args={[3.6, 0.25, 5]} />
        <meshStandardMaterial color={0x304a56} roughness={0.6} />
      </mesh>
    </group>
  )
}

/* ---------- drivable alt route: flyover ramp → tunnel → underwater glass tube ---------- */

/* quad strip along the alt spline between two (lateral offset, height offset) rails */
function altStrip(off0, y0, off1, y1, i0, i1, vScale = 0.25) {
  const pos = [], idx = [], uv = []
  let k = 0
  for (let i = i0; i <= i1; i++) {
    const n = altNormalAt(i), p = altPts[i]
    pos.push(p.x + n.x * off0, p.y + y0, p.z + n.z * off0)
    pos.push(p.x + n.x * off1, p.y + y1, p.z + n.z * off1)
    uv.push(0, i * vScale, 1, i * vScale)
    if (i < i1) {
      const a = k * 2, b = a + 1, c = a + 2, d = a + 3
      idx.push(a, b, c, b, d, c)
    }
    k++
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/* contiguous runs of one segment kind */
function segRuns() {
  const runs = []
  let s = 0
  for (let i = 1; i <= altN + 1; i++) {
    if (i > altN || altSeg[i] !== altSeg[s]) {
      runs.push({ kind: altSeg[s], i0: s, i1: Math.min(i - 1, altN) })
      s = i
    }
  }
  return runs
}

function AltRoute({ aDiff, aNor, aRough }) {
  const built = useMemo(() => {
    const runs = segRuns()
    const merge = (list) => (list.length ? BufferGeometryUtils.mergeGeometries(list) : null)

    // road surface — whole route (slightly above the main road to avoid z-fighting at junctions)
    const road = altStrip(-ALT_HW, 0.045, ALT_HW, 0.045, 0, altN)
    const edgeL = altStrip(ALT_HW, 0.09, ALT_HW + 0.5, 0.09, 6, altN - 6)
    const edgeR = altStrip(-ALT_HW - 0.5, 0.09, -ALT_HW, 0.09, 6, altN - 6)

    // concrete parapets on the open-air part (flyover + approaches), gap at junctions
    const parap = []
    for (const r of runs) {
      if (r.kind === 'tunnel' || r.kind === 'glass') continue
      const i0 = Math.max(r.i0, 14), i1 = Math.min(r.i1, altN - 14)
      if (i1 - i0 < 2) continue
      for (const s of [1, -1]) {
        parap.push(altStrip(s * (ALT_HW + 0.55), 0, s * (ALT_HW + 0.55), 1.05, i0, i1))
        parap.push(altStrip(s * (ALT_HW + 0.25), 1.05, s * (ALT_HW + 0.85), 1.05, i0, i1))
      }
    }

    // tunnel tube: walls / ceiling / walkways, split into concrete vs glass runs
    const conc = [], glass = [], walk = []
    for (const r of runs) {
      if (r.kind !== 'tunnel' && r.kind !== 'glass') continue
      const out = r.kind === 'glass' ? glass : conc
      for (const s of [1, -1]) {
        out.push(altStrip(s * TUN_HW, -0.4, s * TUN_HW, TUN_H, r.i0, r.i1))
        walk.push(altStrip(s * (ALT_HW + 0.1), 0.28, s * TUN_HW, 0.28, r.i0, r.i1))
        walk.push(altStrip(s * (ALT_HW + 0.1), 0, s * (ALT_HW + 0.1), 0.28, r.i0, r.i1))
      }
      out.push(altStrip(-TUN_HW, TUN_H, TUN_HW, TUN_H, r.i0, r.i1)) // ceiling
      conc.push(altStrip(-TUN_HW, -0.4, TUN_HW, -0.4, r.i0, r.i1)) // slab under the road
    }

    // flyover piers (skip over the main circuit + river)
    const piers = []
    for (let i = 0; i <= altN; i += 9) {
      if (altSeg[i] !== 'fly' || altPts[i].y < 2.2) continue
      const p = altPts[i]
      if (minDistToTrack(p.x, p.z) < HW + 5) continue
      piers.push({ x: p.x, z: p.z, h: p.y - 0.3 })
    }

    // ceiling light fixtures through the tunnel
    const lights = []
    for (let i = TUNNEL.i0 + 4; i < TUNNEL.i1 - 4; i += 6) {
      const p = altPts[i], t = altTangentAt(i)
      lights.push({ x: p.x, y: p.y + TUN_H - 0.22, z: p.z, ry: -Math.atan2(t.x, t.z) })
    }

    // structural ribs holding the glass (and dressing the concrete joints)
    const ribs = []
    for (let i = TUNNEL.i0; i <= TUNNEL.i1; i += 8) {
      const p = altPts[i], t = altTangentAt(i)
      ribs.push({ x: p.x, y: p.y, z: p.z, ry: -Math.atan2(t.x, t.z), glass: altSeg[i] === 'glass' })
    }

    // portal frames at both mouths
    const portals = [TUNNEL.i0, TUNNEL.i1].map((i) => {
      const p = altPts[i], t = altTangentAt(i)
      return { x: p.x, y: p.y, z: p.z, ry: -Math.atan2(t.x, t.z) }
    })

    return {
      road, edgeL, edgeR,
      parap: merge(parap), conc: merge(conc), glass: merge(glass), walk: merge(walk),
      piers, lights, ribs, portals,
    }
  }, [])

  const concreteMat = (
    <meshStandardMaterial color={0x878d96} roughness={0.92} emissive={0x494f58} emissiveIntensity={0.5} side={THREE.DoubleSide} />
  )

  return (
    <group>
      {/* road + white edge lines */}
      <mesh geometry={built.road} receiveShadow>
        <meshStandardMaterial map={aDiff} normalMap={aNor} roughnessMap={aRough} side={THREE.DoubleSide} emissive={0x2a2c30} emissiveIntensity={0.35} />
      </mesh>
      <mesh geometry={built.edgeL}><meshStandardMaterial color={0xe8e8e8} side={THREE.DoubleSide} /></mesh>
      <mesh geometry={built.edgeR}><meshStandardMaterial color={0xe8e8e8} side={THREE.DoubleSide} /></mesh>

      {/* flyover parapets */}
      {built.parap && <mesh geometry={built.parap} castShadow>{concreteMat}</mesh>}

      {/* tunnel shell */}
      {built.conc && <mesh geometry={built.conc}>{concreteMat}</mesh>}
      {built.walk && (
        <mesh geometry={built.walk}>
          <meshStandardMaterial color={0x6f7680} roughness={0.9} emissive={0x3a4048} emissiveIntensity={0.5} side={THREE.DoubleSide} />
        </mesh>
      )}
      {built.glass && (
        <mesh geometry={built.glass}>
          <meshPhysicalMaterial
            color={0xbfe8f2} transparent opacity={0.22} roughness={0.06} metalness={0}
            side={THREE.DoubleSide} depthWrite={false}
          />
        </mesh>
      )}

      {/* piers */}
      <instancedMesh
        args={[undefined, undefined, built.piers.length]}
        castShadow
        ref={(el) => {
          if (!el) return
          const m4 = new THREE.Matrix4(), q = new THREE.Quaternion()
          for (let i = 0; i < built.piers.length; i++) {
            const p = built.piers[i]
            m4.compose(new THREE.Vector3(p.x, p.h / 2, p.z), q, new THREE.Vector3(1, p.h, 1))
            el.setMatrixAt(i, m4)
          }
          el.instanceMatrix.needsUpdate = true
        }}
      >
        <cylinderGeometry args={[1.15, 1.45, 1, 10]} />
        <meshStandardMaterial color={0x9a958c} roughness={0.9} />
      </instancedMesh>

      {/* tunnel light fixtures — emissive strips down the ceiling */}
      <instancedMesh
        args={[undefined, undefined, built.lights.length]}
        ref={(el) => {
          if (!el) return
          const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler()
          for (let i = 0; i < built.lights.length; i++) {
            const L = built.lights[i]
            q.setFromEuler(e.set(0, L.ry, 0))
            m4.compose(new THREE.Vector3(L.x, L.y, L.z), q, new THREE.Vector3(1, 1, 1))
            el.setMatrixAt(i, m4)
          }
          el.instanceMatrix.needsUpdate = true
        }}
      >
        <boxGeometry args={[2.6, 0.14, 0.55]} />
        <meshStandardMaterial color={0xffffff} emissive={0xfff6dd} emissiveIntensity={2.2} />
      </instancedMesh>

      {/* ribs framing the glass panels */}
      <instancedMesh
        args={[undefined, undefined, built.ribs.length * 3]}
        ref={(el) => {
          if (!el) return
          const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler()
          let k = 0
          for (const r of built.ribs) {
            q.setFromEuler(e.set(0, r.ry, 0))
            const place = (lx, ly, sx, sy, sz) => {
              const wx = r.x + Math.cos(r.ry) * lx
              const wz = r.z - Math.sin(r.ry) * lx
              m4.compose(new THREE.Vector3(wx, r.y + ly, wz), q, new THREE.Vector3(sx, sy, sz))
              el.setMatrixAt(k++, m4)
            }
            place(TUN_HW, TUN_H / 2, 0.35, TUN_H + 0.4, 0.35)
            place(-TUN_HW, TUN_H / 2, 0.35, TUN_H + 0.4, 0.35)
            place(0, TUN_H, TUN_HW * 2 + 0.4, 0.35, 0.35)
          }
          el.instanceMatrix.needsUpdate = true
        }}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={0x39424e} metalness={0.65} roughness={0.4} emissive={0x1d232c} emissiveIntensity={0.6} />
      </instancedMesh>

      {/* portal mouths */}
      {built.portals.map((p, i) => (
        <group key={i} position={[p.x, p.y, p.z]} rotation-y={p.ry}>
          <mesh position={[-(TUN_HW + 0.9), TUN_H / 2, 0]} castShadow>
            <boxGeometry args={[1.8, TUN_H + 2.4, 2.4]} />
            {concreteMat}
          </mesh>
          <mesh position={[TUN_HW + 0.9, TUN_H / 2, 0]} castShadow>
            <boxGeometry args={[1.8, TUN_H + 2.4, 2.4]} />
            {concreteMat}
          </mesh>
          <mesh position={[0, TUN_H + 0.9, 0]} castShadow>
            <boxGeometry args={[(TUN_HW + 1.8) * 2, 1.8, 2.4]} />
            {concreteMat}
          </mesh>
        </group>
      ))}
    </group>
  )
}

/* underwater surroundings seen through the glass tube */
function WaterVolume() {
  return (
    <group>
      {/* enclosing water body — seen from inside */}
      <mesh position={[0, RIVER.bed / 2, -180]}>
        <boxGeometry args={[RIVER.xMax - RIVER.xMin, -RIVER.bed, 250]} />
        <meshStandardMaterial
          color={0x0d4c60} side={THREE.BackSide}
          emissive={0x0a3d4e} emissiveIntensity={0.8}
          transparent opacity={0.96} roughness={1}
        />
      </mesh>
      {/* riverbed */}
      <mesh position={[0, RIVER.bed + 0.15, -180]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[RIVER.xMax - RIVER.xMin - 2, 248]} />
        <meshStandardMaterial color={0x39423c} roughness={1} emissive={0x1c2420} emissiveIntensity={0.7} />
      </mesh>
    </group>
  )
}

/* instanced conifer forest — cheap far-field filler */
function ConiferForest() {
  const { trunkGeo, canopyGeo, transforms } = useMemo(() => {
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 7)
    trunkGeo.translate(0, 1.6, 0)

    const layers = []
    const layerSpec = [
      [3.4, 4.2, 2.6], [2.8, 3.8, 4.6], [2.2, 3.4, 6.4], [1.5, 3.0, 8.2],
    ]
    for (const [r, h, y] of layerSpec) {
      const c = new THREE.ConeGeometry(r, h, 8)
      c.translate(0, y + h / 2 - 1.2, 0)
      layers.push(c)
    }
    const canopyGeo = BufferGeometryUtils.mergeGeometries(layers)

    let seed = 77
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const transforms = []
    for (let k = 0; k < 500 && transforms.length < 160; k++) {
      const x = (rnd() - 0.5) * 1900
      const z = (rnd() - 0.5) * 1900
      if (minDistToTrack(x, z) < HW + 34) continue // behind the buildings
      if (x > RIVER.xMin - 10 && x < RIVER.xMax + 10 && z < RIVER.zMax) continue // not in the river
      if (minDistToAltSurface(x, z) < TUN_HW + 8) continue // clear of the flyover/tunnel corridor
      transforms.push({
        x, z,
        rot: rnd() * Math.PI * 2,
        s: 0.7 + rnd() * 0.9,
        hue: 0.75 + rnd() * 0.5, // green variation
      })
    }
    return { trunkGeo, canopyGeo, transforms }
  }, [])

  const setMatrices = (withColor) => (el) => {
    if (!el) return
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const col = new THREE.Color()
    for (let i = 0; i < transforms.length; i++) {
      const t = transforms[i]
      q.setFromEuler(e.set(0, t.rot, 0))
      m4.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + (t.hue - 1) * 0.3), t.s))
      el.setMatrixAt(i, m4)
      if (withColor) {
        col.setRGB(0.12 * t.hue, 0.30 * t.hue, 0.13 * t.hue)
        el.setColorAt(i, col)
      }
    }
    el.instanceMatrix.needsUpdate = true
    if (withColor && el.instanceColor) el.instanceColor.needsUpdate = true
  }

  return (
    <group>
      <instancedMesh args={[trunkGeo, undefined, transforms.length]} ref={setMatrices(false)}>
        <meshStandardMaterial color={0x4a331e} roughness={1} />
      </instancedMesh>
      <instancedMesh args={[canopyGeo, undefined, transforms.length]} ref={setMatrices(true)}>
        <meshStandardMaterial roughness={1} />
      </instancedMesh>
    </group>
  )
}

/* ground plane with rectangular holes where the tunnel descends below grade */
function groundGeometry() {
  const shape = new THREE.Shape()
  const S = 2100
  shape.moveTo(-S, -S); shape.lineTo(S, -S); shape.lineTo(S, S); shape.lineTo(-S, S)
  // clusters of below-grade samples whose ceiling still pokes above ground
  const clusters = []
  let cur = null
  for (let i = TUNNEL.i0; i <= TUNNEL.i1; i++) {
    const p = altPts[i]
    if (p.y > -(TUN_H + 0.6)) {
      if (!cur) { cur = { mnX: 1e9, mxX: -1e9, mnZ: 1e9, mxZ: -1e9 }; clusters.push(cur) }
      cur.mnX = Math.min(cur.mnX, p.x); cur.mxX = Math.max(cur.mxX, p.x)
      cur.mnZ = Math.min(cur.mnZ, p.z); cur.mxZ = Math.max(cur.mxZ, p.z)
    } else cur = null
  }
  for (const c of clusters) {
    const m = TUN_HW + 2.5
    const h = new THREE.Path()
    // note: geometry is rotated -90° about X, so shape (x, y) maps to world (x, -z)
    h.moveTo(c.mnX - m, -(c.mxZ + m))
    h.lineTo(c.mxX + m, -(c.mxZ + m))
    h.lineTo(c.mxX + m, -(c.mnZ - m))
    h.lineTo(c.mnX - m, -(c.mnZ - m))
    shape.holes.push(h)
  }
  const g = new THREE.ShapeGeometry(shape, 1)
  const uvs = g.attributes.position
  const uv = new Float32Array(uvs.count * 2)
  for (let i = 0; i < uvs.count; i++) {
    uv[i * 2] = (uvs.getX(i) + S) / (2 * S) * 380
    uv[i * 2 + 1] = (uvs.getY(i) + S) / (2 * S) * 380
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return g
}

export default function Track() {
  const [aDiff, aNor, aRough, gDiff, gNor, gRough] = useTexture([
    '/assets/tex/asphalt_track_diff_2k.jpg',
    '/assets/tex/asphalt_track_nor_gl_2k.jpg',
    '/assets/tex/asphalt_track_rough_2k.jpg',
    '/assets/tex/aerial_grass_rock_diff_2k.jpg',
    '/assets/tex/aerial_grass_rock_nor_gl_2k.jpg',
    '/assets/tex/aerial_grass_rock_rough_2k.jpg',
  ])

  useEffect(() => {
    for (const t of [aDiff, aNor, aRough]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.anisotropy = 8
    }
    aDiff.colorSpace = THREE.SRGBColorSpace
    for (const t of [gDiff, gNor, gRough]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.repeat.set(380, 380)
      t.anisotropy = 8
    }
    gDiff.colorSpace = THREE.SRGBColorSpace
  }, [aDiff, aNor, aRough, gDiff, gNor, gRough])

  const geo = useMemo(() => {
    // leave guardrail openings where the alt route branches off / rejoins
    const gapA = (i) => Math.min(Math.abs(i - JUNCTION.iA), N - Math.abs(i - JUNCTION.iA)) < JUNCTION.win
    const gapB = (i) => Math.min(Math.abs(i - JUNCTION.iB), N - Math.abs(i - JUNCTION.iB)) < JUNCTION.win
    const skipOut = (i) => (gapA(i) && JUNCTION.sideA > 0) || (gapB(i) && JUNCTION.sideB > 0)
    const skipIn = (i) => (gapA(i) && JUNCTION.sideA < 0) || (gapB(i) && JUNCTION.sideB < 0)
    return {
      asphalt: ribbonGeometry(-HW, HW, 0.02, null, 0.2),
      curbOut: ribbonGeometry(HW, HW + 1.3, 0.06, stripe),
      curbIn: ribbonGeometry(-HW - 1.3, -HW, 0.06, stripe),
      center: ribbonGeometry(-0.25, 0.25, 0.1, dashes),
      railOut: wallGeometry(HW + 2.4, 0.25, 0.85, skipOut),
      railIn: wallGeometry(-HW - 2.4, 0.25, 0.85, skipIn),
      startLine: new THREE.PlaneGeometry(HW * 2, 3),
      ground: groundGeometry(),
    }
  }, [])

  const banner = useMemo(() => bannerTexture(), [])
  const checker = useMemo(() => {
    const cols = 32, rows = 6
    const c = document.createElement('canvas')
    c.width = cols * 8; c.height = rows * 8
    const g = c.getContext('2d')
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows; y++) {
        g.fillStyle = (x + y) % 2 ? '#f2f2f2' : '#101010'
        g.fillRect(x * 8, y * 8, 8, 8)
      }
    }
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.magFilter = THREE.NearestFilter
    return t
  }, [])

  const p0 = pts[0]
  const t0 = tangentAt(0)
  const n0 = normalAt(0)
  const startYaw = -Math.atan2(t0.x, t0.z)
  const gantryPos = [p0.x + t0.x * 8, 0, p0.z + t0.z * 8]

  return (
    <group>
      {/* ground — holes cut where the tunnel dips below grade */}
      <mesh geometry={geo.ground} rotation-x={-Math.PI / 2} receiveShadow>
        <meshStandardMaterial map={gDiff} normalMap={gNor} roughnessMap={gRough} />
      </mesh>

      {/* road */}
      <mesh geometry={geo.asphalt} receiveShadow>
        <meshStandardMaterial
          map={aDiff} normalMap={aNor} roughnessMap={aRough}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh geometry={geo.curbOut} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.7} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geo.curbIn} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.7} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geo.center}>
        <meshStandardMaterial vertexColors roughness={0.6} side={THREE.DoubleSide} />
      </mesh>

      {/* guardrails */}
      <mesh geometry={geo.railOut} castShadow>
        <meshStandardMaterial color={0xd8dbe0} metalness={0.85} roughness={0.35} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geo.railIn} castShadow>
        <meshStandardMaterial color={0xd8dbe0} metalness={0.85} roughness={0.35} side={THREE.DoubleSide} />
      </mesh>

      {/* start / finish line */}
      <mesh geometry={geo.startLine} position={[p0.x, 0.12, p0.z]} rotation={[-Math.PI / 2, 0, startYaw]}>
        <meshStandardMaterial map={checker} side={THREE.DoubleSide} />
      </mesh>

      {/* start gantry */}
      <group position={gantryPos} rotation-y={startYaw}>
        <mesh position={[-(HW + 1.6), 3.25, 0]} castShadow>
          <boxGeometry args={[0.5, 6.5, 0.5]} />
          <meshStandardMaterial color={0x2a2e36} metalness={0.7} roughness={0.35} />
        </mesh>
        <mesh position={[HW + 1.6, 3.25, 0]} castShadow>
          <boxGeometry args={[0.5, 6.5, 0.5]} />
          <meshStandardMaterial color={0x2a2e36} metalness={0.7} roughness={0.35} />
        </mesh>
        <mesh position={[0, 6.1, 0]} castShadow>
          <boxGeometry args={[(HW + 1.85) * 2, 1.3, 0.25]} />
          <meshStandardMaterial map={banner} />
        </mesh>
      </group>

      {/* grandstand */}
      <mesh
        position={[p0.x + n0.x * (HW + 16), 4, p0.z + n0.z * (HW + 16)]}
        rotation-y={startYaw + Math.PI / 2}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[40, 8, 9]} />
        <meshStandardMaterial color={0x8f96a6} metalness={0.3} roughness={0.5} />
      </mesh>

      {/* river + truss bridge on the main straight */}
      <WaterSurface />
      <WaterVolume />
      <RiverAndBridge />
      <TrainBridge />
      <Boat />

      {/* drivable flyover → tunnel → underwater glass route */}
      <AltRoute aDiff={aDiff} aNor={aNor} aRough={aRough} />

      {/* neighborhood along the circuit */}
      <Buildings />

      {/* forest — instanced conifers (photoscan pines cost too much on integrated GPUs) */}
      <ConiferForest />
    </group>
  )
}
