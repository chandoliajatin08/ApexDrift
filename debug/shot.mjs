import puppeteer from 'puppeteer-core'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
const logs = []
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`))
page.on('pageerror', (e) => logs.push(`[PAGEERROR] ${e.message}`))
page.on('requestfailed', (r) => logs.push(`[REQFAIL] ${r.url()} ${r.failure()?.errorText}`))

await page.goto('http://localhost:5173', { waitUntil: 'load', timeout: 60000 })
await wait(4000) // loader
await page.screenshot({ path: 'debug/shot0.png' }) // car select screen
try { await page.click('.carCard:nth-child(3)') } catch {} // pick Bugatti
await wait(5500) // countdown
await page.screenshot({ path: 'debug/shot1.png' })
// drive forward for a bit
await page.keyboard.down('KeyW')
await wait(4000)
await page.screenshot({ path: 'debug/shot2.png' })
const fps = await page.evaluate(() => new Promise((resolve) => {
  let frames = 0
  const t0 = performance.now()
  const tick = () => {
    frames++
    if (performance.now() - t0 < 3000) requestAnimationFrame(tick)
    else resolve((frames / 3).toFixed(1))
  }
  requestAnimationFrame(tick)
}))
console.log('FPS:', fps)
await page.keyboard.up('KeyW')

console.log(logs.slice(0, 40).join('\n') || 'no console output')
await browser.close()
