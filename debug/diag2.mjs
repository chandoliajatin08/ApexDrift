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
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 160)) })
await page.goto(`http://localhost:${PORT}`, { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await page.$eval('.cards button:nth-child(1)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.started, { timeout: 30000 })
await wait(2500)

// helper: describe what R3F rendered near the car (traverses the whole scene once)
async function report(label) {
  return await page.evaluate((label) => {
    const A = window.__apex, g = A.game
    // find the three.js scene via the canvas' R3F root
    const out = { label, route: g.route, seg: g.seg, y: +g.y.toFixed(2), kmh: +g.kmh.toFixed(0),
      pos: [+g.pos.x.toFixed(1), +g.pos.z.toFixed(1)] }
    return out
  }, label)
}

async function place(fn) { return await page.evaluate(fn) }

const shots = []
async function spot(name, setup) {
  await page.evaluate(setup)
  await wait(2200)
  const r = await report(name)
  await page.screenshot({ path: `debug/d2_${name}.png` })
  console.log(name.toUpperCase(), JSON.stringify(r))
  shots.push(name)
}

// 1: deep tunnel (concrete)
await spot('tunnel', () => {
  const A = window.__apex, g = A.game
  let i = A.TUNNEL ? 0 : 0
  // midpoint of the tunnel run
  for (let k = 0; k <= A.altN; k++) if (A.altSeg[k] === 'tunnel') { i = k; break }
  let j = i; for (let k = A.altN; k >= 0; k--) if (A.altSeg[k] === 'tunnel') { j = k; break }
  const mid = Math.floor((i + j) / 2)
  const t = A.altTangentAt(mid)
  g.route = 'alt'; g.pos.x = A.altPts[mid].x; g.pos.z = A.altPts[mid].z; g.y = A.altPts[mid].y
  g.heading = Math.atan2(t.x, t.z); g.vf = 20
})

// 2: glass (underwater) section
await spot('glass', () => {
  const A = window.__apex, g = A.game
  const gi = []; for (let k = 0; k <= A.altN; k++) if (A.altSeg[k] === 'glass') gi.push(k)
  const mid = gi.length ? gi[Math.floor(gi.length / 2)] : 350
  const t = A.altTangentAt(mid)
  g.route = 'alt'; g.pos.x = A.altPts[mid].x; g.pos.z = A.altPts[mid].z; g.y = A.altPts[mid].y
  g.heading = Math.atan2(t.x, t.z); g.vf = 18
})

// 3: flyover apex
await spot('fly', () => {
  const A = window.__apex, g = A.game
  let best = 0, by = -1e9
  for (let k = 0; k <= A.altN; k++) if (A.altPts[k].y > by) { by = A.altPts[k].y; best = k }
  const t = A.altTangentAt(best)
  g.route = 'alt'; g.pos.x = A.altPts[best].x; g.pos.z = A.altPts[best].z; g.y = A.altPts[best].y
  g.heading = Math.atan2(t.x, t.z); g.vf = 22
})

// 4: portal / glass entrance transition
await spot('portal', () => {
  const A = window.__apex, g = A.game
  const i = A.TUNNEL.i0
  const t = A.altTangentAt(i)
  g.route = 'alt'; g.pos.x = A.altPts[i].x; g.pos.z = A.altPts[i].z; g.y = A.altPts[i].y
  g.heading = Math.atan2(t.x, t.z); g.vf = 14
})

console.log('ERRORS:', errors.length ? errors.join(' | ') : 'none')
await browser.close()
