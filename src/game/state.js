import * as THREE from 'three'
import { SEPANG_TRACK } from './maps/sepangTrack.data'
import { newDrivetrain } from './physics'
import { SEPANG_WALLS, SEPANG_EXT } from './maps/sepangWalls.data'

/* ---------- constants ---------- */
/* HW, N, SECTORS, ALT_HW and the spline arrays below are the ACTIVE track's
   values. They are `let` because setActiveMap() swaps them between the city and
   Sepang tracks (ES module live bindings, so every importer sees the swap). */
export let HW = 12                 // half width of road (wide: room to race side by side)
export let N = 900                 // samples along the loop
const SCALE = 2.4                  // world scale — ~2.8 km lap

/* ---------- selectable cars (specs live in cars.js) ---------- */
import { CARS } from './cars'
export { CARS }

export const RACE_LAPS = 3
export let SECTORS = [300, 600] // sector boundaries in spline indices (finish = 3rd); per-map

/* ---------- track spline — long bottom straight for top-speed runs ---------- */
const ctrl = [
  [-150, -140], [-75, -140], [0, -140], [75, -140], [150, -140], // ~720 m straight
  [175, -80], [150, 0], [175, 80], [120, 150],
  [40, 170], [-40, 140], [-100, 170], [-160, 120],
  [-185, 30], [-150, -40], [-175, -95],
].map((p) => new THREE.Vector3(p[0] * SCALE, 0, p[1] * SCALE))

export const curve = new THREE.CatmullRomCurve3(ctrl, true, 'catmullrom', 0.6)
export let pts = (() => {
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
/* per-point half-width / lateral bank — real tracks carry arrays, city is constant */
export function hwAt(i) {
  const h = game.track.hw
  return h ? h[(((i | 0) % N) + N) % N] : HW
}
export function bankAt(i) {
  const b = game.track.bank
  return b ? b[(((i | 0) % N) + N) % N] : 0
}
/* drivable half-width on one side (side = sign along normalAt): the painted
   edge plus any widening baked for real tracks; the city is uniform */
export function edgeAt(i, side) {
  const t = game.track
  if (!t.hw) return HW
  const k = (((i | 0) % N) + N) % N
  return t.hw[k] + (t.ext ? (side > 0 ? t.ext.pos : t.ext.neg)[k] : 0)
}
/* distance past the painted edge to the map model's own wall on that side
   (side = sign along normalAt), 0 = no wall close by */
export function wallAt(i, side) {
  const w = game.track.wall
  return w ? (side > 0 ? w.pos : w.neg)[(((i | 0) % N) + N) % N] : 0
}
/* windowed nearest — the last known index anchors the search so Sepang's two
   near-parallel straights (~25 m apart) can never steal the car's spline index
   (which would corrupt laps/sectors). Falls back to a global scan when the car
   is far from the hinted window (teleport/reset). */
export function nearestIdxNear(x, z, hint, win = 80) {
  let bi = 0, bd = Infinity
  for (let k = -win; k <= win; k++) {
    const i = (((hint + k) | 0) % N + N) % N
    const dx = pts[i].x - x, dz = pts[i].z - z
    const d = dx * dx + dz * dz
    if (d < bd) { bd = d; bi = i }
  }
  if (bd > 45 * 45) return nearestIdx(x, z) // lost — full rescan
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
export const ALT_HW = 8.5              // half width of the alt road
export const TUN_HW = 11               // tunnel half width (walls)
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
export let altN = 700
export let altPts = altCurve.getSpacedPoints(altN) // length altN + 1

export function altTangentAt(i) {
  if (!altPts.length) return new THREE.Vector3(0, 0, 1)
  const a = altPts[Math.max(0, i - 1)]
  const b = altPts[Math.min(altN, i + 1)]
  return new THREE.Vector3().subVectors(b, a).normalize()
}
export function altNormalAt(i) {
  if (!altPts.length) return new THREE.Vector3(1, 0, 0)
  const t = altTangentAt(i)
  return new THREE.Vector3(-t.z, 0, t.x).normalize()
}
export function altNearest(x, z, y = 0) {
  if (!altPts.length) return { idx: 0, dist: Infinity } // map has no alt route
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
export let altSeg = altPts.map((p, i) => {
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
export let JUNCTION = {
  iA, iB, win: 18,
  sideA: sideOf(iA, altPts[50]),
  sideB: sideOf(iB, altPts[altN - 50]),
}

/* ---------- multi-map support ----------
   Everything above is the CITY track and is now the ACTIVE track's data. We
   snapshot it, build the Sepang track from its racing line, and swap the `let`
   exports between them in setActiveMap(). Because ES module exports are live
   bindings, Car/Track/HUD see the swap without changing their imports. */
// sentinel junction for maps with no alt route: win=0 makes every ringDist
// proximity test false, so Car.jsx never tries to switch onto a missing ramp.
const SAFE_JUNCTION = { iA: -1, iB: -1, win: 0, sideA: 1, sideB: 1 }
const cityTrack = {
  id: 'city', pts, N, HW, SECTORS,
  altPts, altN, altSeg, JUNCTION, hasAlt: true,
  start: 0,
}

// Sepang is the REAL circuit extracted from the uploaded GLB's road mesh:
// a closed spline of 1109 samples (~5 m apart, 5543 m — the true lap length)
// with per-point half-width (real painted edges), elevation and lateral bank.
// It races exactly like the city spline (laps/sectors/ghost/walls all active).
const sepangTrack = (() => {
  const T = SEPANG_TRACK
  const p = T.pts.map((a) => new THREE.Vector3(a[0], a[1], a[2]))
  return {
    id: 'sepang', pts: p, N: T.n, HW: 7.5,
    hw: T.hw,               // per-point half-width (m) to the painted edge
    bank: T.bank,           // lateral slope (m of rise per m toward +normal)
    wall: SEPANG_WALLS,     // GLB's own pit wall/armco close to the edge, per side
    ext: SEPANG_EXT,        // widened asphalt past the painted edge, per side
    lapLen: T.lapLen,
    SECTORS: [Math.round(T.n / 3), Math.round((2 * T.n) / 3)],
    altPts: [], altN: 0, altSeg: [], JUNCTION: SAFE_JUNCTION, hasAlt: false,
    start: T.n - 3, // grid a few meters BEFORE the start line, under the gantry
    startHeading: T.startHeading,
  }
})()

export const MAPS = [
  { id: 'city', name: 'Riverside Circuit', blurb: 'City streets · flyover · river tunnel' },
  { id: 'sepang', name: 'Sepang International', blurb: 'Malaysian F1 GP circuit' },
]
const tracks = { city: cityTrack, sepang: sepangTrack }

/* swap the active track. Reassigns the live-binding exports and re-seeds the car
   at the new grid. Called from the map-select UI before the world mounts. */
export function setActiveMap(id) {
  const t = tracks[id] || cityTrack
  pts = t.pts; N = t.N; HW = t.HW; SECTORS = t.SECTORS
  altPts = t.altPts; altN = t.altN; altSeg = t.altSeg; JUNCTION = t.JUNCTION
  game.map = t.id
  game.track = t
  // records are per map — a city ghost/best must never replay or count on Sepang
  game.best = Number(ls?.getItem(mapKey('apex-best'))) || null
  game.bestSectors = lsJSON(mapKey('apex-sectors'))
  game.ghost = lsJSON(mapKey('apex-ghost'))
  resetRace()
}

/* ---------- mutable game state (written by physics, read by HUD) ---------- */
const ls = typeof localStorage !== 'undefined' ? localStorage : null
const lsJSON = (k) => { try { return JSON.parse(ls?.getItem(k)) || null } catch { return null } }
/* localStorage key for the active map's records (city keeps the original keys) */
export const mapKey = (k) => (game.map === 'city' ? k : `${k}-${game.map}`)

export const game = {
  pos: pts[0].clone(),
  heading: Math.atan2(tangentAt(0).x, tangentAt(0).z),
  vf: 0, vr: 0, steer: 0, wheelSpin: 0,
  kmh: 0, onTrack: true, onCurb: false,
  route: 'main', y: 0, pitch: 0, altIdx: 0, seg: 'ground',
  navIdx: 0, // spline-index hint for the windowed nearest lookup
  cam: 0,    // camera mode: 0 chase · 1 close chase · 2 front
  count: -1, // countdown step (drives the 3D start lights): 0,1,2 red · 3 GO · -1 idle
  started: false, raceOn: false, raceOver: false,
  muted: false, wrongWay: false, wrongTime: 0,
  quality: ls?.getItem('apex-quality') || 'high', // 'high' | 'low' graphics, see App.jsx
  lap: 1, lapStart: 0, raceStart: 0, cp: 0, prevIdx: 0, lapDirty: false,
  lastLap: null, lapTimes: [], totalTime: 0,
  best: ls ? Number(ls.getItem('apex-best')) || null : null,
  toast: null, toastId: 0,
  spec: CARS[0],
  car: newDrivetrain(CARS[0]), // gear, rpm, yaw rate, load transfer — see physics.js
  map: 'city', track: cityTrack, // active map/track, swapped by setActiveMap()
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
  rivals: [], rivalProfile: null, // race opponents, built by setupRace() in race.js
  night: 0, // 0 day … 1 night, from the 8-minute cycle
  bump: 0, // collision camera-shake impulse, decays in Car
  ghost: lsJSON('apex-ghost'), // best-lap [x, z, heading] @10 Hz
  ghostRec: [],
}

export function saveGhost(rec, sectors) {
  game.ghost = rec
  if (sectors) game.bestSectors = sectors
  try {
    ls?.setItem(mapKey('apex-ghost'), JSON.stringify(rec))
    if (sectors) ls?.setItem(mapKey('apex-sectors'), JSON.stringify(sectors))
  } catch { /* quota — ghost just won't persist */ }
}

/* back to the grid for a fresh race (post-race summary → RESTART) */
export function resetRace() {
  const g = game
  const s0 = game.track.start || 0
  g.pos.copy(pts[s0])
  g.heading = game.track.startHeading ?? Math.atan2(tangentAt(s0).x, tangentAt(s0).z)
  g.y = pts[s0].y || 0
  g.navIdx = s0
  g.count = -1
  g.vf = 0; g.vr = 0; g.steer = 0; g.pitch = 0
  g.car = newDrivetrain(g.spec)
  g.route = 'main'; g.seg = 'ground'; g.prevIdx = s0; g.cp = 0; g.lapDirty = false
  g.lap = 1; g.lapTimes = []; g.totalTime = 0; g.lastLap = null
  g.started = false; g.raceOn = false; g.raceOver = false
  g.nitro = 1; g.nitroOn = false
  g.drift.active = false; g.drift.score = 0; g.drift.combo = 1; g.drift.banked = 0
  g.sector = 0; g.sectorFlash = null; g.wrongTime = 0; g.wrongWay = false
  g.ghostRec = []
}

/* graphics quality — App.jsx listens for the event and re-renders the canvas */
export function setQuality(q, persist = true) {
  if (game.quality === q) return
  game.quality = q
  // the auto-drop is per session; only the player's own choice (V) is saved
  if (persist) try { ls?.setItem('apex-quality', q) } catch { /* private mode */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('apex-quality'))
}

export function pushToast(text) {
  game.toastId += 1
  game.toast = { text, id: game.toastId }
}

/* ---------- input ---------- */
export const keys = {}

/* debug/autopilot hook — reads LIVE track data (post-swap) via getters */
if (typeof window !== 'undefined' && import.meta.env.DEV) {
  window.__apex = {
    game, keys, tangentAt, nearestIdx, nearestIdxNear, hwAt, bankAt, CARS, newDrivetrain,
    altTangentAt, altNearest,
    get pts() { return pts }, get N() { return N },
    get altPts() { return altPts }, get altN() { return altN }, get altSeg() { return altSeg },
  }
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
