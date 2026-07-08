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
page.on('console', (m) => {
  const t = m.text()
  if (m.type() === 'error' && !t.includes('favicon') && !t.includes('cars/')) errors.push(t)
})

await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await wait(500)
await page.$eval('.cards button:nth-child(3)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })
await wait(300)

const results = await page.evaluate(async () => {
  const A = window.__apex
  const g = A.game
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const out = {}

  // full-throttle straight run — engine curve / drag sanity
  A.keys.KeyW = true
  // keep the car aimed down the track so it doesn't wall-scrub
  const steerIv = setInterval(() => {
    const { idx } = A.nearestIdx(g.pos.x, g.pos.z)
    const t = A.tangentAt((idx + 8) % A.N)
    let err = Math.atan2(t.x, t.z) - g.heading
    while (err > Math.PI) err -= 2 * Math.PI
    while (err < -Math.PI) err += 2 * Math.PI
    A.keys.KeyA = err > 0.04
    A.keys.KeyD = err < -0.04
  }, 40)
  await sleep(6000)
  out.kmhAfter6s = Math.round(g.kmh)

  // nitro
  A.keys.KeyN = true
  await sleep(1200)
  out.nitroOn = g.nitroOn
  out.nitroCharge = +g.nitro.toFixed(2)
  A.keys.KeyN = false

  // drift fields + handbrake (kill the autopilot first so steer sticks)
  clearInterval(steerIv)
  A.keys.Space = true
  A.keys.KeyA = true; A.keys.KeyD = false
  await sleep(3500)
  out.driftAngle = Math.round(g.drift.angle)
  out.driftEverActive = g.drift.active || g.drift.banked > 0 || g.drift.score > 0
  A.keys.Space = false
  A.keys.KeyA = false
  A.keys.KeyW = false

  out.aiCars = A.game.ai.length
  out.aiMoving = A.game.ai.every((a) => Math.abs(a.x) + Math.abs(a.z) > 0)
  out.ghostRecording = g.ghostRec.length > 5
  out.night = +g.night.toFixed(2)
  out.raceOver = g.raceOver
  return out
})

await page.screenshot({ path: 'debug/v3_drive.png' })
console.log('RESULTS:', JSON.stringify(results))
console.log('ERRORS:', errors.length ? errors.slice(0, 8).join(' | ') : 'none')
await browser.close()
