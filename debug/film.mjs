import puppeteer from 'puppeteer-core'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const PORT = process.env.PORT || '5173'
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)))
await page.goto(`http://localhost:${PORT}`, { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await page.$eval('.cards button:nth-child(1)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.started, { timeout: 30000 })
await wait(2000)

// filmstrip: sample the alt spline at fractions of its length, static chase view
const N = 12
for (let k = 0; k < N; k++) {
  const info = await page.evaluate((k, N) => {
    const A = window.__apex, g = A.game
    const i = Math.round((k / (N - 1)) * A.altN)
    const t = A.altTangentAt(i)
    g.route = 'alt'
    g.pos.x = A.altPts[i].x; g.pos.z = A.altPts[i].z; g.y = A.altPts[i].y
    g.heading = Math.atan2(t.x, t.z); g.vf = 0.001; g.vr = 0
    return { i, seg: A.altSeg[i], x: +A.altPts[i].x.toFixed(0), y: +A.altPts[i].y.toFixed(1), z: +A.altPts[i].z.toFixed(0) }
  }, k, N)
  await wait(1400)
  const kk = String(k).padStart(2, '0')
  await page.screenshot({ path: `debug/film_${kk}.png` })
  console.log(kk, JSON.stringify(info))
}
console.log('ERRORS:', errors.length ? errors.join(' | ') : 'none')
await browser.close()
