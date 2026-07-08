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
await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await page.$eval('.cards button:nth-child(1)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })

const spots = await page.evaluate(() => {
  const A = window.__apex
  const firstOf = (kind) => A.altSeg.findIndex((s) => s === kind)
  const midOf = (kind) => {
    const idxs = A.altSeg.map((s, i) => (s === kind ? i : -1)).filter((i) => i >= 0)
    return idxs[Math.floor(idxs.length / 2)]
  }
  return { fly: midOf('fly'), tunnel: firstOf('tunnel') + 20, glass: midOf('glass') }
})
console.log('SPOTS:', JSON.stringify(spots))

const seen = {}
for (const [name, i] of Object.entries(spots)) {
  const st = await page.evaluate(async (idx) => {
    const A = window.__apex, g = A.game
    const t = A.altTangentAt(idx)
    g.route = 'alt'
    g.pos.x = A.altPts[idx].x; g.pos.z = A.altPts[idx].z
    g.y = A.altPts[idx].y
    g.heading = Math.atan2(t.x, t.z)
    g.vf = 20
    A.keys.KeyW = true
    await new Promise((r) => setTimeout(r, 2500)) // let camera/y settle, drive a little
    A.keys.KeyW = false
    return { seg: g.seg, y: +g.y.toFixed(1), route: g.route, kmh: Math.round(g.kmh) }
  }, i)
  seen[name] = st
  await page.screenshot({ path: `debug/run_${name}.png` })
}
console.log('ALT:', JSON.stringify(seen))
console.log('ERRORS:', errors.length ? errors.slice(0, 5).join(' | ') : 'none')
await browser.close()
