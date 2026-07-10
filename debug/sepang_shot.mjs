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
page.on('console', (m) => { if (m.type() === 'error') errors.push('C:' + m.text().slice(0, 160)) })
await page.goto(`http://localhost:${PORT}`, { waitUntil: 'load', timeout: 60000 })

// wait for loader → map select
await page.waitForFunction(() => document.querySelectorAll('.cards button').length >= 2, { timeout: 120000 })
await wait(600)
// click the Sepang map (2nd card)
await page.evaluate(() => { const b = document.querySelectorAll('.cards button'); (b[1] || b[0]).click() })
await wait(1200)
// car select — click the Spark (last card, F1)
await page.waitForFunction(() => document.querySelectorAll('.cards button').length >= 1, { timeout: 10000 })
const carCount = await page.evaluate(() => document.querySelectorAll('.cards button').length)
await page.evaluate(() => { const b = document.querySelectorAll('.cards button'); b[b.length - 1].click() })
console.log('cars offered on sepang:', carCount)
// wait for countdown → race start
await page.waitForFunction(() => window.__apex && window.__apex.game.started, { timeout: 30000 }).catch(() => {})
await wait(2500)

// report car state
const st = await page.evaluate(() => {
  const g = window.__apex?.game
  if (!g) return { err: 'no __apex' }
  return { map: g.map, car: g.spec?.id, y: +g.y.toFixed(2), onTrack: g.onTrack, kmh: +g.kmh.toFixed(0), pos: [+g.pos.x.toFixed(1), +g.pos.z.toFixed(1)] }
})
console.log('STATE', JSON.stringify(st))
await page.screenshot({ path: 'debug/sepang_view1.png' })

// nudge forward a bit to see motion + a different bit of track
await page.evaluate(() => { const g = window.__apex.game; g.vf = 25 })
await wait(1800)
await page.screenshot({ path: 'debug/sepang_view2.png' })
const st2 = await page.evaluate(() => { const g = window.__apex.game; return { y: +g.y.toFixed(2), onTrack: g.onTrack, kmh: +g.kmh.toFixed(0) } })
console.log('AFTER-MOVE', JSON.stringify(st2))

console.log('ERRORS:', errors.length ? errors.slice(0, 5).join(' | ') : 'none')
await browser.close()
