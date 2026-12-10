/* Racing system: checkpoints, grid, AI rivals, race distance and standings.
 *
 * Race distance `d` is measured in spline samples from the start/finish line
 * (sample 0): grid slots sit at negative d, and a car has finished once
 * d >= RACE_LAPS * N. Rivals integrate d directly; the player's d is derived
 * from lap count + spline index + checkpoint progress. Everything reads the
 * ACTIVE track via state.js live bindings, so it works on every map.
 */
import { game, pts, N, RACE_LAPS, CARS, tangentAt, normalAt, hwAt, bankAt } from './state'

/* ---------- checkpoints ---------- */
/* CP_COUNT gates split the lap evenly; gate k (1..CP_COUNT-1) sits at
   k/CP_COUNT of the loop and the finish line (sample 0) is the last one. A lap
   only counts when every gate was passed in order, so cutting is pointless. */
export const CP_COUNT = 8
export const cpIdx = (k) => Math.round((k * N) / CP_COUNT)

/* advance the player's next-gate counter; call every frame with the spline index */
export function updateCheckpoint(g, idx) {
  if (g.cp >= CP_COUNT - 1) return
  const at = cpIdx(g.cp + 1)
  // a band, not an exact crossing, so a frame that skips samples still registers
  if (idx >= at && idx < at + N / (CP_COUNT * 2)) g.cp += 1
}
export const allCheckpoints = (g) => g.cp >= CP_COUNT - 1

/* ---------- player race distance & standings ---------- */
export function playerDist(g = game) {
  let idx = g.navIdx
  // still before the line (on the grid, or reversing over it): count negative
  if (idx > N * 0.75 && g.cp < CP_COUNT / 2) idx -= N
  return g.lapTimes.length * N + idx
}

/* 1-based position of the player among all cars */
export function playerPosition() {
  const g = game
  const finishAt = RACE_LAPS * N
  if (g.raceOver) {
    // locked at the moment the player crossed the line
    return 1 + g.rivals.filter((r) => r.finish != null && r.finish < g.totalTime).length
  }
  const pd = playerDist(g)
  return 1 + g.rivals.filter((r) => r.finish != null || Math.min(r.d, finishAt) > pd).length
}

/* final / live classification for the results screen */
export function standings() {
  const g = game
  const rows = g.rivals.map((r) => ({ name: r.name, color: r.color, time: r.finish, d: r.d, you: false }))
  rows.push({ name: 'YOU', color: g.spec.color, time: g.raceOver ? g.totalTime : null, d: playerDist(g), you: true })
  // finished cars by time, then everyone still running by distance covered
  rows.sort((a, b) => (a.time != null && b.time != null ? a.time - b.time
    : a.time != null ? -1 : b.time != null ? 1 : b.d - a.d))
  return rows
}

/* ---------- speed profile (the rivals' "racing brain") ---------- */
/* per-sample max speed from curvature, then backward (braking) and forward
   (traction) passes around the closed loop. Plain kinematics: v² = v0² + 2aL. */
function buildProfile(spec) {
  const segLen = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const a = pts[i], b = pts[(i + 1) % N]
    segLen[i] = Math.hypot(b.x - a.x, b.z - a.z) || 1
  }
  const vTop = spec.topKmh / 3.6
  const aLat = 9.81 * (1.25 + 2 * spec.df)      // cornering grip, more with downforce
  const aBrake = 9.81 * (1.0 + 1.6 * spec.df)
  const aAcc = spec.engine * 0.42                // net drive after drag/losses
  const v = new Float32Array(N)
  const K = 4 // circumradius over ±K samples smooths extraction noise
  for (let i = 0; i < N; i++) {
    const p0 = pts[(i - K + N) % N], p1 = pts[i], p2 = pts[(i + K) % N]
    const ax = p1.x - p0.x, az = p1.z - p0.z, bx = p2.x - p1.x, bz = p2.z - p1.z
    const cx = p2.x - p0.x, cz = p2.z - p0.z
    const cross = Math.abs(ax * bz - az * bx)
    const R = cross < 1e-6 ? 1e6 : (Math.hypot(ax, az) * Math.hypot(bx, bz) * Math.hypot(cx, cz)) / (2 * cross)
    v[i] = Math.min(vTop, Math.sqrt(aLat * R))
  }
  for (let pass = 0; pass < 2; pass++) { // two laps of each pass settle the wrap
    for (let k = 2 * N - 1; k >= 0; k--) {
      const i = k % N, j = (i + 1) % N
      v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * aBrake * segLen[i]))
    }
    for (let k = 0; k < 2 * N; k++) {
      const i = k % N, j = (i + 1) % N
      v[j] = Math.min(v[j], Math.sqrt(v[i] * v[i] + 2 * aAcc * segLen[i]))
    }
  }
  return { v, segLen, aAcc, aBrake }
}

/* ---------- grid + rivals ---------- */
export const RIVAL_COUNT = 5
const RIVAL_NAMES = ['K. Rossi', 'M. Tanaka', 'L. Duarte', 'S. Okafor', 'J. Lindqvist']
const SKILL = [0.95, 0.93, 0.91, 0.89, 0.87] // fraction of the ideal profile each rival drives
// fixed paint per slot so <Rivals/> never needs to re-render
export const RIVAL_LOOKS = ['mclaren', 'bugatti', 'mercedes', 'spark', 'lambo']
const SLOT_GAP = 8 // metres between grid rows

/* grid slot k (0 = pole) → race distance and lateral offset */
function gridSlot(k) {
  const start = game.track.start || 0
  const lineD = start > N / 2 ? start - N : start // pole sits at the track's start sample
  const back = (k * SLOT_GAP) / (pts[0].distanceTo(pts[1]) || 1)
  const d = lineD - back
  const i = ((Math.floor(d) % N) + N) % N
  const lane = (k % 2 ? -1 : 1) * Math.min(2.6, hwAt(i) * 0.4)
  return { d, lane }
}

/* place a car at race distance d with lateral offset lane */
export function poseAt(d, lane, out) {
  const f = ((d % N) + N) % N
  const i0 = Math.floor(f), t = f - i0
  const p0 = pts[i0], p1 = pts[(i0 + 1) % N]
  const n = normalAt(i0), tg = tangentAt(i0)
  out.x = p0.x + (p1.x - p0.x) * t + n.x * lane
  out.z = p0.z + (p1.z - p0.z) * t + n.z * lane
  out.y = (p0.y || 0) + ((p1.y || 0) - (p0.y || 0)) * t + bankAt(i0) * lane
  out.heading = Math.atan2(tg.x, tg.z)
  return out
}

/* rebuild rivals for the active map + chosen car and line everyone up on the
   grid. Rivals take slots 0..RIVAL_COUNT-1, the player starts from the back. */
export function setupRace() {
  const g = game
  const prof = buildProfile(g.spec)
  g.rivals = Array.from({ length: RIVAL_COUNT }, (_, k) => {
    const s = gridSlot(k)
    const look = CARS.find((c) => c.id === RIVAL_LOOKS[k])
    // spread rivals over distinct racing lanes so they never sit inside each other
    const lane = ((k % 5) - 2) * Math.min(1.6, (g.track.HW || 7) * 0.2)
    return {
      name: RIVAL_NAMES[k], color: look.color, model: look.id,
      d: s.d, lane: s.lane, gridLane: s.lane, raceLane: lane, v: 0,
      skill: SKILL[k], finish: null, x: 0, z: 0, y: 0, heading: 0,
    }
  })
  g.rivalProfile = prof
  for (const r of g.rivals) poseAt(r.d, r.lane, r)

  // player into the last slot
  const me = gridSlot(RIVAL_COUNT)
  const p = poseAt(me.d, me.lane, {})
  g.pos.set(p.x, p.y, p.z)
  g.y = p.y
  g.heading = p.heading
  g.navIdx = g.prevIdx = ((Math.floor(me.d) % N) + N) % N
}

/* advance every rival one frame. Called from <Rivals/> */
export function stepRivals(dt) {
  const g = game
  const prof = g.rivalProfile
  if (!prof || !g.started) return
  const finishAt = RACE_LAPS * N
  const now = performance.now() - g.raceStart
  for (const r of g.rivals) {
    const i = ((Math.floor(r.d) % N) + N) % N
    const done = r.finish != null
    const target = prof.v[i] * r.skill * (done ? 0.45 : 1) // cool-down lap after the flag
    r.v = r.v < target ? Math.min(target, r.v + prof.aAcc * r.skill * dt) : Math.max(target, r.v - prof.aBrake * dt)
    r.d += (r.v * dt) / prof.segLen[i]
    // ease from the grid lane onto the racing lane over the first ~150 m
    r.lane += (r.raceLane - r.lane) * Math.min(1, dt * 0.4)
    if (!done && r.d >= finishAt) r.finish = now
    poseAt(r.d, r.lane, r)
  }
}

/* dev hook for the debug/ puppeteer scripts */
if (import.meta.env?.DEV && typeof window !== 'undefined') {
  window.__race = { setupRace, playerDist, playerPosition, standings, cpIdx, CP_COUNT }
}
