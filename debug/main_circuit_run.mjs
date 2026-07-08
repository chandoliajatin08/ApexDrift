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
page.on('pageerror', (e) => errors.push(String(e.message)))
page.on('console', (m) => {
  const t = m.text()
  if (m.type() === 'error' && !t.includes('favicon') && !t.includes('cars/')) errors.push(t)
})

await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await wait(500)
// 2nd card = McLaren
await page.$eval('.cards button:nth-child(2)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })
await wait(300)

// record ghostRec length at start, install autopilot
await page.evaluate(() => {
  const A = window.__apex
  const g = A.game
  window.__ghostRec0 = g.ghostRec ? g.ghostRec.length : -1
  window.__maxKmh = 0
  A.keys.KeyW = true
  window.__ap = setInterval(() => {
    if (g.kmh > window.__maxKmh) window.__maxKmh = g.kmh
    const { idx } = A.nearestIdx(g.pos.x, g.pos.z)
    const t = A.tangentAt((idx + 10) % A.N)
    const desired = Math.atan2(t.x, t.z)
    let err = desired - g.heading
    while (err > Math.PI) err -= 2 * Math.PI
    while (err < -Math.PI) err += 2 * Math.PI
    A.keys.KeyA = err > 0.05
    A.keys.KeyD = err < -0.05
    const tf = A.tangentAt((idx + 55) % A.N)
    let turn = Math.atan2(tf.x, tf.z) - desired
    while (turn > Math.PI) turn -= 2 * Math.PI
    while (turn < -Math.PI) turn += 2 * Math.PI
    const cornerLimit = Math.abs(turn) > 0.5 ? 16 : Math.abs(turn) > 0.2 ? 30 : 999
    A.keys.KeyW = g.vf < cornerLimit
    A.keys.KeyS = g.vf > cornerLimit + 8
  }, 50)
})

// ~50 s of wall-time driving, shots at ~15/30/45 s
const shots = []
await wait(15000)
await page.screenshot({ path: 'debug/run_main1.png' }); shots.push('run_main1.png')
await wait(15000)
await page.screenshot({ path: 'debug/run_main2.png' }); shots.push('run_main2.png')
await wait(15000)
await page.screenshot({ path: 'debug/run_main3.png' }); shots.push('run_main3.png')
await wait(5000)

const state = await page.evaluate(() => {
  const g = window.__apex.game
  clearInterval(window.__ap)
  return {
    kmh: Math.round(g.kmh),
    maxKmh: Math.round(window.__maxKmh),
    lap: g.lap,
    onTrack: g.onTrack,
    driftBanked: Math.round(g.drift.banked),
    ghostRec0: window.__ghostRec0,
    ghostRecNow: g.ghostRec ? g.ghostRec.length : -1,
    route: g.route,
    raceOn: g.raceOn,
    raceOver: g.raceOver,
  }
})
state.shots = shots
state.errors = errors.slice(0, 10)
console.log('JSON:' + JSON.stringify(state))
await browser.close()
