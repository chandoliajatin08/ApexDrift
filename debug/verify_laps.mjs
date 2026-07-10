/* Focused lap-counter check. The look-ahead autopilot can't keep the F1 off
 * Sepang's walls, so it never reaches the line. Here we "rail" the car exactly
 * along the extracted centerline (always on-track, real physics + real frame
 * loop running the REAL lap/sector bookkeeping) and confirm g.lap steps 1->2->3
 * and the race ends after RACE_LAPS. Also samples height error the whole time
 * to re-confirm no fly/sink on the ideal line. Run with dev server on :5173. */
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
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()) })

await page.goto('http://localhost:5173', { waitUntil: 'load', timeout: 60000 })
await page.waitForFunction(() => [...document.querySelectorAll('.cards button')].some((b) => /Sepang/i.test(b.textContent)), { timeout: 120000 })
await page.evaluate(() => [...document.querySelectorAll('.cards button')].find((b) => /Sepang/i.test(b.textContent)).click())
await page.waitForFunction(() => [...document.querySelectorAll('.cards button')].some((b) => /Spark/i.test(b.textContent)), { timeout: 30000 })
await page.evaluate(() => [...document.querySelectorAll('.cards button')].find((b) => /Spark/i.test(b.textContent)).click())
await wait(800)
await wait(4200) // countdown 3-2-1-GO -> raceOn

const result = await page.evaluate(async () => {
  const A = window.__apex, g = A.game, N = A.N
  const log = []
  // ideal-line rail: each tick advance the target index and pin the car onto the
  // centerline point with the spline tangent as heading. vf stays ~0 so physics
  // integration doesn't fight the teleport; the frame loop still runs all lap code.
  let ti = g.navIdx
  const raceOnAtStart = g.raceOn
  const heights = { maxDy: 0, samples: 0, offTrack: 0 }
  const laps = []
  let lastLap = g.lap
  await new Promise((resolve) => {
    const iv = setInterval(() => {
      // advance ~3 indices/tick -> a full 1109-pt lap in ~370 ticks * 25ms ~= 9 s
      ti = (ti + 3) % N
      const p = A.pts[ti]
      const t = A.tangentAt(ti)
      g.pos.x = p.x; g.pos.z = p.z
      g.heading = Math.atan2(t.x, t.z)
      g.vf = 12; g.vr = 0            // keep kmh alive; small so pos barely drifts
      g.navIdx = ti
      // sample the game's own height vs the road surface it computed last frame
      const dy = Math.abs(g.y - (p.y + A.bankAt(ti) * 0))
      if (dy > heights.maxDy) heights.maxDy = dy
      heights.samples++
      if (!g.onTrack) heights.offTrack++
      if (g.lap !== lastLap) { laps.push({ lap: g.lap, atIdx: ti, t: Math.round(g.lastLap || 0) }); lastLap = g.lap }
      if (g.raceOver || laps.length >= 3) { clearInterval(iv); resolve() }
    }, 25)
    setTimeout(() => { clearInterval(iv); resolve() }, 60000) // hard budget
  })
  return {
    raceOnAtStart, RACE_LAPS: 3,
    finalLap: g.lap, raceOver: g.raceOver,
    lapTimes: g.lapTimes.map((x) => Math.round(x)),
    lapTransitions: laps,
    maxDy: +heights.maxDy.toFixed(3), samples: heights.samples, offTrack: heights.offTrack,
  }
})
console.log('LAP-COUNTER:', JSON.stringify(result, null, 2))
await page.screenshot({ path: 'debug/v_laps_done.png' })
console.log('ERRORS:', errors.length ? errors.slice(0, 8).join(' | ') : 'none')
await browser.close()
