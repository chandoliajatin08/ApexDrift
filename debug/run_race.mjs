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
await page.$eval('.cards button:nth-child(3)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })

const raceState = await page.evaluate(async () => {
  const A = window.__apex, g = A.game
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const laps = []
  for (let lap = 0; lap < 3; lap++) {
    for (let i = 0; i <= A.N + 20; i += 3) {
      const j = i % A.N
      const t = A.tangentAt(j)
      g.pos.x = A.pts[j].x; g.pos.z = A.pts[j].z
      g.heading = Math.atan2(t.x, t.z)
      g.vf = 30
      await sleep(8)
      if (g.raceOver) break
    }
    await sleep(400)
    laps.push(g.lap)
    if (g.raceOver) break
  }
  return { laps, raceOver: g.raceOver, lapTimes: g.lapTimes.length }
})
console.log('RACE:', JSON.stringify(raceState))

await wait(800)
const summary = await page.evaluate(() => {
  const el = document.querySelector('.summary')
  return { present: !!el, text: el ? el.textContent.slice(0, 120) : null }
})
console.log('SUMMARY:', JSON.stringify(summary))
await page.screenshot({ path: 'debug/run_race1.png' })

// restart
await page.$eval('.summaryCard button', (el) => el.click())
const restarted = await page.evaluate(async () => {
  const g = window.__apex.game
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const overAfterClick = g.raceOver
  let reArmed = false
  for (let k = 0; k < 40; k++) { // countdown takes ~4.5 s
    await sleep(300)
    if (g.raceOn) { reArmed = true; break }
  }
  return { overAfterClick, reArmed, lap: g.lap, nitro: g.nitro }
})
console.log('RESTART:', JSON.stringify(restarted))
await page.screenshot({ path: 'debug/run_race2.png' })
console.log('ERRORS:', errors.length ? errors.slice(0, 5).join(' | ') : 'none')
await browser.close()
