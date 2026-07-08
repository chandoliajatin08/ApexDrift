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
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await page.$eval('.cards button:nth-child(1)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.started, { timeout: 30000 })
await wait(3000)

// spot 1: main road directly under the flyover crossing
let st = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  const { idx } = A.nearestIdx(425, 195)
  const t = A.tangentAt(idx)
  g.route = 'main'
  g.pos.x = A.pts[idx].x; g.pos.z = A.pts[idx].z; g.y = 0
  g.heading = Math.atan2(t.x, t.z); g.vf = 8
  await new Promise((r) => setTimeout(r, 2200))
  return { route: g.route, y: +g.y.toFixed(2), seg: g.seg }
})
console.log('UNDERPASS:', JSON.stringify(st))
await page.screenshot({ path: 'debug/spot_underpass.png' })

// spot 2: junction B merge on the main straight, looking back at the climb-out
st = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  const iB = A.altNearest(185, -312, -1).idx // near the old concrete-box zone
  // place the car on the MAIN road slightly east of the merge, driving west toward it
  const { idx } = A.nearestIdx(320, -336)
  const t = A.tangentAt(idx)
  g.route = 'main'
  g.pos.x = A.pts[idx].x; g.pos.z = A.pts[idx].z; g.y = 0
  g.heading = Math.atan2(-t.x, -t.z) // face back toward the merge
  g.vf = 0
  await new Promise((r) => setTimeout(r, 2200))
  return { route: g.route, y: +g.y.toFixed(2) }
})
console.log('MERGE:', JSON.stringify(st))
await page.screenshot({ path: 'debug/spot_merge.png' })

// spot 3: inside the open trench (descent cutting)
st = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  let i = 0
  for (let k = 0; k <= A.altN; k++) if (A.altPts[k].y < -4 && A.altSeg[k] === 'ground') { i = k; break }
  if (!i) for (let k = 0; k <= A.altN; k++) if (A.altSeg[k] === 'ground' && A.altPts[k].y < -1) { i = k; break }
  const t = A.altTangentAt(i)
  g.route = 'alt'
  g.pos.x = A.altPts[i].x; g.pos.z = A.altPts[i].z; g.y = A.altPts[i].y
  g.heading = Math.atan2(t.x, t.z); g.vf = 10
  await new Promise((r) => setTimeout(r, 2200))
  return { i, seg: g.seg, y: +g.y.toFixed(2) }
})
console.log('TRENCH:', JSON.stringify(st))
await page.screenshot({ path: 'debug/spot_trench.png' })

// spot 4: grass beside the elevated ramp near junction A — must NOT fly up
st = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  // find an alt sample near junction A that is ~2-3 m up
  let i = 0
  for (let k = 0; k <= A.altN; k++) if (A.altPts[k].y > 2 && A.altPts[k].y < 3.5) { i = k; break }
  const p = A.altPts[i], t0 = A.altTangentAt(i)
  const n = { x: -t0.z, z: t0.x } // lateral normal from the tangent (altNormalAt isn't exposed)
  g.route = 'main'
  g.pos.x = p.x + n.x * 9; g.pos.z = p.z + n.z * 9; g.y = 0 // on the grass beside the deck
  g.vf = 6
  await new Promise((r) => setTimeout(r, 2500))
  return { route: g.route, y: +g.y.toFixed(2), rampY: +p.y.toFixed(1) }
})
console.log('BESIDE_RAMP:', JSON.stringify(st))
await page.screenshot({ path: 'debug/spot_ramp.png' })

console.log('ERRORS:', errors.length ? errors.join(' | ') : 'none')
await browser.close()
