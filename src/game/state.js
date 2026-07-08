import * as THREE from 'three'

/* ---------- constants ---------- */
export const HW = 8                // half width of road
export const N = 900               // samples along the loop
export const WHEEL_R = 0.34
const SCALE = 2.4                  // world scale — ~2.8 km lap

/* ---------- selectable cars ---------- */
/* engine: peak accel m/s² · cs: cornering stiffness · df: max downforce grip bonus */
export const CARS = [
  {
    id: 'lambo', name: 'Lambo Terzo', trim: 'Grigio Telesto',
    color: 0x2c2f33, topKmh: 250, engine: 34, cs: 300, df: 0.18,
    blurb: 'Balanced grip, easy to drift',
  },
  {
    id: 'mclaren', name: 'McLaren P1', trim: 'Papaya Orange',
    color: 0xff8000, topKmh: 300, engine: 41, cs: 330, df: 0.22,
    blurb: 'Faster straights, sharper steering',
  },
  {
    id: 'bugatti', name: 'Bugatti Veyron', trim: 'Bleu Royal',
    color: 0x0a1a4f, topKmh: 400, engine: 55, cs: 290, df: 0.3,
    blurb: 'Monster speed — brake early!',
  },
]

export const RACE_LAPS = 3
export const SECTORS = [300, 600] // sector boundaries in spline indices (finish = 3rd)

/* ---------- track spline — long bottom straight for top-speed runs ---------- */
const ctrl = [
  [-150, -140], [-75, -140], [0, -140], [75, -140], [150, -140], // ~720 m straight
  [175, -80], [150, 0], [175, 80], [120, 150],
  [40, 170], [-40, 140], [-100, 170], [-160, 120],
  [-185, 30], [-150, -40], [-175, -95],
].map((p) => new THREE.Vector3(p[0] * SCALE, 0, p[1] * SCALE))

export const curve = new THREE.CatmullRomCurve3(ctrl, true, 'catmullrom', 0.6)
export const pts = (() => {
  const p = curve.getSpacedPoints(N)
  p.pop()
  return p
})()

export function tangentAt(i) {
  const a = pts[(i - 1 + N) % N]
  const b = pts[(i + 1) % N]
  return new THREE.Vector3().subVectors(b, a).setY(0).normalize()
}
export function normalAt(i) {
  const t = tangentAt(i)
  return new THREE.Vector3(-t.z, 0, t.x)
}
export function nearestIdx(x, z) {
  let bi = 0
  let bd = Infinity
  for (let i = 0; i < N; i += 2) {
    const dx = pts[i].x - x
    const dz = pts[i].z - z
    const d = dx * dx + dz * dz
    if (d < bd) { bd = d; bi = i }
  }
  return { idx: bi, dist: Math.sqrt(bd) }
}
export function minDistToTrack(x, z) {
  let d = Infinity
  for (let i = 0; i < N; i += 4) {
    const dx = pts[i].x - x
    const dz = pts[i].z - z
    const dd = dx * dx + dz * dz
    if (dd < d) d = dd
  }
  return Math.sqrt(d)
}

/* ---------- alternate route: flyover → tunnel → underwater glass → rejoin ---------- */
export const ALT_HW = 6.5              // half width of the alt road
export const TUN_HW = 9                // tunnel half width (walls)
export const TUN_H = 7                 // tunnel clearance height
export const RIVER = { xMin: -95, xMax: 95, zMax: -60, bed: -13 }

const nearestTrackIdx = (x, z) => {
  let bi = 0, bd = Infinity
  for (let i = 0; i < N; i++) {
    const dx = pts[i].x - x, dz = pts[i].z - z
    const d = dx * dx + dz * dz
    if (d < bd) { bd = d; bi = i }
  }
  return bi
}
const v3 = (x, y, z) => new THREE.Vector3(x, y, z)

/* branch on the east straight (heading north), merge back on the bottom straight (heading east) */
const iA = nearestTrackIdx(412, -120)
const iB = nearestTrackIdx(260, -336)

const altCtrl = [
  pts[(iA - 10 + N) % N].clone(), pts[iA].clone(),
  // flyover — climbs east of the circuit, crosses back OVER it at ~12 m
  v3(470, 3, -40), v3(505, 9, 60), v3(470, 12, 170), v3(400, 12.5, 252),
  v3(312, 10, 262), v3(250, 7, 225), v3(170, 3, 196), v3(95, 0.4, 182),
  // portal + descent inside the tube
  v3(45, -1.5, 174), v3(-15, -7, 158), v3(-55, -10.4, 120),
  // tunnel south under land, then under the river (glass section)
  v3(-70, -10.5, 60), v3(-75, -10.5, -80), v3(-70, -10.5, -180), v3(-40, -10.5, -260),
  // climb out east of the river and merge with the straight
  v3(40, -9.5, -300), v3(120, -6, -304), v3(185, -1.2, -312),
  pts[iB].clone(), pts[(iB + 10) % N].clone(),
]
export const altCurve = new THREE.CatmullRomCurve3(altCtrl, false, 'catmullrom', 0.5)
export const altN = 700
export const altPts = altCurve.getSpacedPoints(altN) // length altN + 1

export function altTangentAt(i) {
  const a = altPts[Math.max(0, i - 1)]
  const b = altPts[Math.min(altN, i + 1)]
  return new THREE.Vector3().subVectors(b, a).normalize()
}
export function altNormalAt(i) {
  const t = altTangentAt(i)
  return new THREE.Vector3(-t.z, 0, t.x).normalize()
}
export function altNearest(x, z, y = 0) {
  let bi = 0, bd = Infinity
  for (let i = 0; i <= altN; i++) {
    const p = altPts[i]
    const dx = p.x - x, dz = p.z - z, dy = p.y - y
    const d = dx * dx + dz * dz + dy * dy
    if (d < bd) { bd = d; bi = i }
  }
  return { idx: bi, dist: Math.sqrt(bd) }
}

/* per-sample segment kind: fly / ground / tunnel / glass.
   The enclosed tube only covers the genuinely buried run (y < -1.5) — the
   shallow approach cuttings stay open-air ('ground') so no concrete box
   erupts beside the main straight at the merges. */
const tunnelRun = (() => {
  let s = -1, best = [0, 0]
  for (let i = 0; i <= altN + 1; i++) {
    const low = i <= altN && altPts[i].y < -1.5
    if (low) { if (s < 0) s = i }
    else if (s >= 0) { if (i - s > best[1] - best[0]) best = [s, i - 1]; s = -1 }
  }
  return best
})()
export const TUNNEL = { i0: tunnelRun[0], i1: tunnelRun[1] }
export const altSeg = altPts.map((p, i) => {
  if (i >= TUNNEL.i0 && i <= TUNNEL.i1) {
    const inRiver = p.x > RIVER.xMin + 7 && p.x < RIVER.xMax - 7 && p.z < -70 && p.z > -302 && p.y < -6
    return inRiver ? 'glass' : 'tunnel'
  }
  return p.y > 0.6 ? 'fly' : 'ground'
})

/* distance to the surface-level parts of the alt route (for building/tree exclusion) */
const altSurfPts = []
for (let i = 0; i <= altN; i += 3) if (altPts[i].y > -3.5) altSurfPts.push(altPts[i])
export function minDistToAltSurface(x, z) {
  let d = Infinity
  for (const p of altSurfPts) {
    const dx = p.x - x, dz = p.z - z
    const dd = dx * dx + dz * dz
    if (dd < d) d = dd
  }
  return Math.sqrt(d)
}

/* junction info — which side of the main road the ramp leaves/rejoins, for rail gaps */
const sideOf = (i, p) => {
  const n = normalAt(i)
  return Math.sign((p.x - pts[i].x) * n.x + (p.z - pts[i].z) * n.z) || 1
}
export const JUNCTION = {
  iA, iB, win: 18,
  sideA: sideOf(iA, altPts[50]),
  sideB: sideOf(iB, altPts[altN - 50]),
}

/* ---------- mutable game state (written by physics, read by HUD) ---------- */
const ls = typeof localStorage !== 'undefined' ? localStorage : null
const lsJSON = (k) => { try { return JSON.parse(ls?.getItem(k)) || null } catch { return null } }

export const game = {
  pos: pts[0].clone(),
  heading: Math.atan2(tangentAt(0).x, tangentAt(0).z),
  vf: 0, vr: 0, steer: 0, wheelSpin: 0,
  kmh: 0, onTrack: true, onCurb: false,
  route: 'main', y: 0, pitch: 0, altIdx: 0, seg: 'ground',
  started: false, raceOn: false, raceOver: false,
  muted: false, wrongWay: false, wrongTime: 0,
  lap: 1, lapStart: 0, passedHalf: false, prevIdx: 0, lapDirty: false,
  lastLap: null, lapTimes: [], totalTime: 0,
  best: ls ? Number(ls.getItem('apex-best')) || null : null,
  toast: null, toastId: 0,
  spec: CARS[0],
  /* realism-pass state */
  nitro: 1, nitroOn: false,
  drift: {
    active: false, angle: 0, score: 0, combo: 1,
    banked: 0, popup: null, popupId: 0,
    bestCombo: ls ? Number(ls.getItem('apex-drift-combo')) || 0 : 0,
  },
  sector: 0,
  bestSectors: lsJSON('apex-sectors'), // cumulative [t1, t2] ms of the best lap
  sectorFlash: null, // { delta, id }
  ai: [], // {x, z} written by traffic, read by minimap
  night: 0, // 0 day … 1 night, from the 8-minute cycle
  bump: 0, // collision camera-shake impulse, decays in Car
  ghost: lsJSON('apex-ghost'), // best-lap [x, z, heading] @10 Hz
  ghostRec: [],
}

export function saveGhost(rec, sectors) {
  game.ghost = rec
  if (sectors) game.bestSectors = sectors
  try {
    ls?.setItem('apex-ghost', JSON.stringify(rec))
    if (sectors) ls?.setItem('apex-sectors', JSON.stringify(sectors))
  } catch { /* quota — ghost just won't persist */ }
}

/* back to the grid for a fresh race (post-race summary → RESTART) */
export function resetRace() {
  const g = game
  g.pos.copy(pts[0])
  g.heading = Math.atan2(tangentAt(0).x, tangentAt(0).z)
  g.vf = 0; g.vr = 0; g.steer = 0; g.y = 0; g.pitch = 0
  g.route = 'main'; g.seg = 'ground'; g.prevIdx = 0; g.passedHalf = false; g.lapDirty = false
  g.lap = 1; g.lapTimes = []; g.totalTime = 0; g.lastLap = null
  g.started = false; g.raceOn = false; g.raceOver = false
  g.nitro = 1; g.nitroOn = false
  g.drift.active = false; g.drift.score = 0; g.drift.combo = 1; g.drift.banked = 0
  g.sector = 0; g.sectorFlash = null; g.wrongTime = 0; g.wrongWay = false
  g.ghostRec = []
}

export function pushToast(text) {
  game.toastId += 1
  game.toast = { text, id: game.toastId }
}

/* ---------- input ---------- */
export const keys = {}

/* debug/autopilot hook */
if (typeof window !== 'undefined' && import.meta.env.DEV) {
  window.__apex = { game, keys, pts, N, tangentAt, nearestIdx, altPts, altN, altTangentAt, altNearest, altSeg }
}

export function initInput() {
  const down = (e) => { keys[e.code] = true; if (e.code === 'Space') e.preventDefault() }
  const up = (e) => { keys[e.code] = false }
  const clearAll = () => { for (const k in keys) keys[k] = false }
  const onVis = () => { if (document.hidden) clearAll() }
  addEventListener('keydown', down)
  addEventListener('keyup', up)
  addEventListener('blur', clearAll)
  document.addEventListener('visibilitychange', onVis)
  return () => {
    removeEventListener('keydown', down)
    removeEventListener('keyup', up)
    removeEventListener('blur', clearAll)
    document.removeEventListener('visibilitychange', onVis)
  }
}
