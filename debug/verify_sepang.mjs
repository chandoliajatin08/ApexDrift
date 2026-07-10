/* End-to-end Sepang verification: picks the Sepang map + F1 car, watches the
 * countdown, autopilots a FULL lap on the extracted spline while sampling
 * height-vs-road error (the fly/sink bug), then runs a 600 km/h + coast-down
 * test on the pit straight and cycles all three cameras for screenshots.
 * Run: node debug/verify_sepang.mjs   (dev server on :5173) */
import puppeteer from 'puppeteer-core'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('response', (r) => { if (r.status() === 404) errors.push(`404 ${r.url()}`) })

await page.goto('http://localhost:5173', { waitUntil: 'load', timeout: 60000 })
// wait until the loader finishes and the map cards exist, then pick by TEXT
await page.waitForFunction(() => {
  const btns = [...document.querySelectorAll('.cards button')]
  return btns.some((b) => /Sepang/i.test(b.textContent))
}, { timeout: 120000 })
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('.cards button')].find((b) => /Sepang/i.test(b.textContent))
  btn.click()
})
await page.waitForFunction(() => {
  const btns = [...document.querySelectorAll('.cards button')]
  return btns.some((b) => /Spark/i.test(b.textContent))
}, { timeout: 30000 })
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('.cards button')].find((b) => /Spark/i.test(b.textContent))
  btn.click()
})
await wait(800)

const pre = await page.evaluate(() => {
  const A = window.__apex
  const g = A.game
  return {
    map: g.map, N: A.N, car: g.spec.id, top: g.spec.topKmh,
    pos: { x: +g.pos.x.toFixed(1), z: +g.pos.z.toFixed(1) }, y: +g.y.toFixed(2),
    heading: +g.heading.toFixed(2),
    startY: +A.pts[g.navIdx].y.toFixed(2), hw0: +A.hwAt(0).toFixed(2),
  }
})
console.log('PRE:', JSON.stringify(pre))
await page.screenshot({ path: 'debug/v_grid.png' }) // grid + gantry pre-race

await wait(4200) // countdown 3-2-1-GO

/* autopilot + telemetry */
await page.evaluate(() => {
  const A = window.__apex
  const g = A.game
  window.__tel = { maxDy: 0, maxSide: 0, offTrack: 0, samples: 0, minFps: 999, lapSeen: g.lap, wallHits: 0 }
  let frames = 0, t0 = performance.now()
  const fpsTick = () => {
    frames++
    const dt = performance.now() - t0
    if (dt > 1000) { const f = frames / (dt / 1000); if (f < window.__tel.minFps) window.__tel.minFps = f; frames = 0; t0 = performance.now() }
    requestAnimationFrame(fpsTick)
  }
  requestAnimationFrame(fpsTick)
  const ang = (v) => { let a = v; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a }
  window.__drive = setInterval(() => {
    const N = A.N
    const idx = g.navIdx
    // steering: aim ~45 m ahead
    const la = A.tangentAt((idx + 9) % N)
    const desired = Math.atan2(la.x, la.z)
    const err = ang(desired - g.heading)
    A.keys.KeyA = err > 0.04
    A.keys.KeyD = err < -0.04
    // braking horizons: sharper turn sooner → lower target speed
    const t6 = A.tangentAt((idx + 6) % N)
    const turnAt = (h) => Math.abs(ang(Math.atan2(A.tangentAt((idx + h) % N).x, A.tangentAt((idx + h) % N).z) - Math.atan2(t6.x, t6.z)))
    const t20 = turnAt(20), t40 = turnAt(40), t85 = turnAt(85)
    let vt = 999
    if (t20 > 0.5) vt = Math.min(vt, 19); else if (t20 > 0.25) vt = Math.min(vt, 30)
    if (t40 > 0.7) vt = Math.min(vt, 24); else if (t40 > 0.35) vt = Math.min(vt, 38)
    if (t85 > 0.6 && g.vf > 55) vt = Math.min(vt, 46)
    A.keys.KeyW = g.vf < vt
    A.keys.KeyS = g.vf > vt + 6
    // telemetry
    const p = A.pts[idx]
    const tng = A.tangentAt(idx)
    const nx = -tng.z, nz = tng.x
    const side = (g.pos.x - p.x) * nx + (g.pos.z - p.z) * nz
    const roadY = p.y + A.bankAt(idx) * side
    const dy = Math.abs(g.y - roadY)
    const tel = window.__tel
    tel.samples++
    if (dy > tel.maxDy) tel.maxDy = dy
    const over = Math.abs(side) - (A.hwAt(idx) + 0.9)
    if (over > tel.maxSide) tel.maxSide = over
    if (over > -0.3) tel.wallHits++
    if (!g.onTrack) tel.offTrack++
  }, 50)
})

/* drive the full lap (lap flips to 2 at the line). Budget 240 s. */
let lapDone = false
const t0 = Date.now()
const shots = [[6000, 'v_launch'], [22000, 'v_corner1'], [60000, 'v_mid'], [110000, 'v_late']]
let shotI = 0
while (Date.now() - t0 < 240000) {
  await wait(1000)
  if (shotI < shots.length && Date.now() - t0 >= shots[shotI][0]) {
    await page.screenshot({ path: `debug/${shots[shotI][1]}.png` })
    shotI++
  }
  const s = await page.evaluate(() => {
    const g = window.__apex.game
    return { lap: g.lap, idx: g.navIdx, kmh: Math.round(g.kmh), sector: g.sector }
  })
  if (s.lap >= 2) { lapDone = true; console.log(`LAP DONE in ${((Date.now() - t0) / 1000).toFixed(0)} s`); break }
}
const tel1 = await page.evaluate(() => {
  const g = window.__apex.game
  return { ...window.__tel, lap: g.lap, lastLap: g.lastLap ? Math.round(g.lastLap) : null, kmh: Math.round(g.kmh) }
})
console.log('LAP TELEMETRY:', JSON.stringify(tel1))
await page.screenshot({ path: 'debug/v_lapdone.png' })

/* ---- top-speed + coast-down on the pit straight ---- */
const speedTest = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  clearInterval(window.__drive)
  for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) A.keys[k] = false
  const N = A.N
  // teleport to the final-hairpin exit (idx just before the long pit straight)
  const i0 = (N - 45 + N) % N
  const t = A.tangentAt(i0)
  g.pos.x = A.pts[i0].x; g.pos.z = A.pts[i0].z; g.y = A.pts[i0].y
  g.heading = Math.atan2(t.x, t.z)
  g.navIdx = i0; g.prevIdx = i0
  g.vf = 152; g.vr = 0 // arrive already fast — the straight is the pin-check runway
  const ang = (v) => { let a = v; while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a }
  const steer = setInterval(() => {
    const la = A.tangentAt((g.navIdx + 9) % N)
    const err = ang(Math.atan2(la.x, la.z) - g.heading)
    A.keys.KeyA = err > 0.03
    A.keys.KeyD = err < -0.03
  }, 50)
  A.keys.KeyW = true
  let peak = 0
  const tPin = performance.now()
  while (performance.now() - tPin < 4200) {
    await new Promise(r => setTimeout(r, 100))
    if (g.kmh > peak) peak = g.kmh
  }
  const pinned = Math.round(g.kmh)
  A.keys.KeyW = false // lift off — coast
  const coastStart = g.kmh
  const trace = []
  const tC = performance.now()
  while (performance.now() - tC < 2600) {
    await new Promise(r => setTimeout(r, 500))
    trace.push(Math.round(g.kmh))
  }
  clearInterval(steer)
  A.keys.KeyS = true // stop safely before T1
  return { peak: Math.round(peak), pinned, coastStart: Math.round(coastStart), coastTrace: trace, dropIn2_5s: Math.round(coastStart - trace[trace.length - 1]) }
})
console.log('SPEED/COAST:', JSON.stringify(speedTest))
await wait(1500)
await page.evaluate(() => { window.__apex.keys.KeyS = false })

/* ---- camera modes ---- */
for (const [name, presses] of [['v_cam_close', 1], ['v_cam_front', 1], ['v_cam_back', 1]]) {
  await page.evaluate((n) => {
    const A = window.__apex
    for (let i = 0; i < n; i++) { A.keys.KeyC = true; setTimeout(() => { A.keys.KeyC = false }, 60) }
  }, presses)
  await wait(700)
  await page.screenshot({ path: `debug/${name}.png` })
}

const final = await page.evaluate(() => {
  const g = window.__apex.game
  return { lap: g.lap, cam: g.cam, minFps: Math.round(window.__tel.minFps) }
})
console.log('FINAL:', JSON.stringify(final))
console.log('LAPDONE:', lapDone)
console.log('ERRORS:', errors.length ? errors.slice(0, 12).join(' | ') : 'none')
await browser.close()
