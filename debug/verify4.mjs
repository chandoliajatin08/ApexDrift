import puppeteer from 'puppeteer-core'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await page.$eval('.cards button:nth-child(1)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })

const out = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  // teleport to the middle of the long bottom straight, rolling at 30 m/s
  const i = 60
  const t = A.tangentAt(i)
  g.pos.x = A.pts[i].x; g.pos.z = A.pts[i].z
  g.heading = Math.atan2(t.x, t.z)
  g.vf = 30; g.vr = 0
  A.keys.KeyW = true
  A.keys.Space = true
  A.keys.KeyA = true
  let maxAngle = 0, everActive = false
  for (let k = 0; k < 20; k++) {
    await sleep(60)
    maxAngle = Math.max(maxAngle, g.drift.angle)
    everActive = everActive || g.drift.active
  }
  A.keys.Space = false; A.keys.KeyA = false; A.keys.KeyW = false
  // grip check without handbrake: same setup, angle should stay small
  g.pos.x = A.pts[i].x; g.pos.z = A.pts[i].z
  g.heading = Math.atan2(t.x, t.z)
  g.vf = 30; g.vr = 0
  A.keys.KeyW = true; A.keys.KeyA = true
  let gripMax = 0
  for (let k = 0; k < 20; k++) { await sleep(60); gripMax = Math.max(gripMax, g.drift.angle) }
  A.keys.KeyW = false; A.keys.KeyA = false
  return { maxAngle: +maxAngle.toFixed(1), everActive, score: Math.round(g.drift.banked + g.drift.score), gripMax: +gripMax.toFixed(1) }
})
console.log('DRIFT:', JSON.stringify(out))
await browser.close()
