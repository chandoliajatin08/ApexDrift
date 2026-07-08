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

await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector(".cards button", { timeout: 120000 })
await wait(1500); await page.$eval('.cards button:nth-child(3)', (el) => el.click()).catch((e) => console.log('CLICKFAIL', e.message))
await wait(5000) // countdown

/* autopilot: steer toward the track tangent ahead, brake for corners */
await page.evaluate(() => {
  const A = window.__apex
  if (!A) { console.error('no __apex hook'); return }
  window.__lapTimes = []
  window.__minFps = 999
  let frames = 0, t0 = performance.now()
  const fpsTick = () => {
    frames++
    const dt = performance.now() - t0
    if (dt > 1000) {
      const f = frames / (dt / 1000)
      if (f < window.__minFps) window.__minFps = f
      frames = 0; t0 = performance.now()
    }
    requestAnimationFrame(fpsTick)
  }
  requestAnimationFrame(fpsTick)
  setInterval(() => {
    const g = A.game
    const { idx } = A.nearestIdx(g.pos.x, g.pos.z)
    const ta = A.tangentAt((idx + 10) % A.N)
    const desired = Math.atan2(ta.x, ta.z)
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

/* drive for ~100 s, snap key moments */
const snaps = [
  [8000, 'drive1'], [10000, 'drive2'], [12000, 'drive3'],
  [14000, 'drive4'], [16000, 'drive5'], [20000, 'drive6'], [22000, 'drive7'],
]
let elapsed = 0
for (const [t, name] of snaps) {
  await wait(t - elapsed >= 0 ? t - elapsed : 0)
  elapsed = t
  await page.screenshot({ path: `debug/${name}.png` })
}
await wait(20000)
const state = await page.evaluate(() => {
  const g = window.__apex.game
  return { lap: g.lap, kmh: Math.round(g.kmh), onTrack: g.onTrack, minFps: Math.round(window.__minFps) }
})
await page.screenshot({ path: 'debug/n_drive8.png' })
console.log('STATE:', JSON.stringify(state))
console.log('ERRORS:', errors.length ? errors.slice(0, 10).join(' | ') : 'none')
await browser.close()
