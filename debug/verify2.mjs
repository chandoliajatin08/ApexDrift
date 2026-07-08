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

await page.goto('http://localhost:5176', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await wait(500)
await page.$eval('.cards button:nth-child(1)', (el) => el.click()).catch((e) => console.log('CLICKFAIL', e.message))
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })
await wait(500)

const results = await page.evaluate(async () => {
  const A = window.__apex
  const out = { hook: !!A }
  if (!A) return out
  const g = A.game
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  // 1) lap counting: sweep the car around the loop by teleporting along pts
  const lap0 = g.lap
  for (let i = 0; i <= A.N + 20; i += 3) {
    const p = A.pts[i % A.N]
    const t = A.tangentAt(i % A.N)
    g.pos.x = p.x; g.pos.z = p.z
    g.heading = Math.atan2(t.x, t.z)
    g.vf = 30
    await sleep(8)
  }
  await sleep(300)
  out.lapCounted = g.lap === lap0 + 1
  out.lap = g.lap

  // 2) wrong way: face against the track direction while "moving"
  const keep = setInterval(() => {
    const t = A.tangentAt(A.nearestIdx(g.pos.x, g.pos.z).idx)
    g.heading = Math.atan2(-t.x, -t.z)
    g.vf = 20
  }, 50)
  await sleep(2600)
  out.wrongWay = g.wrongWay === true
  clearInterval(keep)
  g.heading += Math.PI
  await sleep(400)
  out.wrongWayCleared = g.wrongWay === false

  // 3) mute toggle via M keydown/keyup
  const m0 = g.muted
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }))
  await sleep(150)
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyM' }))
  await sleep(150)
  out.muteToggled = g.muted === !m0

  // 4) blur clears pressed keys
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }))
  await sleep(50)
  const wDown = A.keys.KeyW === true
  window.dispatchEvent(new Event('blur'))
  await sleep(50)
  out.blurClearsKeys = wDown && !A.keys.KeyW

  // 5) R reset is edge-triggered: hold R for ~0.5 s, vf should be zeroed once
  g.vf = 40
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' }))
  await sleep(200)
  const vfAfterReset = g.vf
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR' }))
  out.resetZeroedSpeed = vfAfterReset < 5

  return out
})

console.log('RESULTS:', JSON.stringify(results))
console.log('ERRORS:', errors.length ? errors.slice(0, 10).join(' | ') : 'none')
await browser.close()
