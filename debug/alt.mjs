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

await page.goto('http://localhost:5173', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 90000 })
await wait(800)
await page.$eval('.cards button:nth-child(2)', (el) => el.click()).catch((e) => console.log('CLICKFAIL', e.message))
await wait(5000)

/* autopilot that follows the ALT spline: teleport to just before junction A on
   the main track, then steer along whichever route the game says we're on */
await page.evaluate(() => {
  const A = window.__apex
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

  window.__segLog = new Set()
  setInterval(() => {
    const g = A.game
    let desired, turn
    if (g.route === 'alt') {
      const i = Math.min(A.altN, g.altIdx + 8)
      const ta = A.altTangentAt(i)
      desired = Math.atan2(ta.x, ta.z)
      const tf = A.altTangentAt(Math.min(A.altN, g.altIdx + 45))
      turn = Math.atan2(tf.x, tf.z) - desired
      window.__segLog.add(g.seg)
    } else {
      const { idx } = A.nearestIdx(g.pos.x, g.pos.z)
      // aim at the alt route entrance: bias toward the alt spline start when close
      const ta = A.tangentAt((idx + 10) % A.N)
      desired = Math.atan2(ta.x, ta.z)
      const tf = A.tangentAt((idx + 55) % A.N)
      turn = Math.atan2(tf.x, tf.z) - desired
    }
    let err = desired - g.heading
    while (err > Math.PI) err -= 2 * Math.PI
    while (err < -Math.PI) err += 2 * Math.PI
    A.keys.KeyA = err > 0.05
    A.keys.KeyD = err < -0.05
    while (turn > Math.PI) turn -= 2 * Math.PI
    while (turn < -Math.PI) turn += 2 * Math.PI
    const cornerLimit = Math.abs(turn) > 0.5 ? 15 : Math.abs(turn) > 0.2 ? 26 : 42
    A.keys.KeyW = g.vf < cornerLimit
    A.keys.KeyS = g.vf > cornerLimit + 8
  }, 50)

  // spawn just before junction A heading down the straight
  const g = A.game
  const i = 60 // a bit before iA on the east straight? we'll compute from alt start
  // place on the main track nearest to altPts[0]
  const p0 = A.altPts[0]
  const near = A.nearestIdx(p0.x, p0.z)
  const back = (near.idx - 25 + A.N) % A.N
  const t = A.tangentAt(back)
  g.pos.x = A.pts[back].x; g.pos.z = A.pts[back].z
  g.heading = Math.atan2(t.x, t.z)
  g.vf = 20
})

const snaps = [
  [6000, 'alt1'], [12000, 'alt2'], [18000, 'alt3'], [24000, 'alt4'],
  [30000, 'alt5'], [36000, 'alt6'], [42000, 'alt7'], [48000, 'alt8'],
  [54000, 'alt9'], [62000, 'alt10'],
]
let elapsed = 0
for (const [t, name] of snaps) {
  await wait(t - elapsed)
  elapsed = t
  const info = await page.evaluate(() => {
    const g = window.__apex.game
    return `${g.route}/${g.seg} y=${g.y.toFixed(1)} kmh=${Math.round(g.kmh)} idx=${g.altIdx}`
  })
  console.log(name, info)
  await page.screenshot({ path: `debug/${name}.png` })
}
const state = await page.evaluate(() => {
  const g = window.__apex.game
  return { route: g.route, seg: g.seg, segsSeen: [...window.__segLog], minFps: Math.round(window.__minFps) }
})
console.log('STATE:', JSON.stringify(state))
console.log('ERRORS:', errors.length ? errors.slice(0, 10).join(' | ') : 'none')
await browser.close()
