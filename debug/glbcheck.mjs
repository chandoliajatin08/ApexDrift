import puppeteer from 'puppeteer-core'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})

for (const [i, id] of [['1', 'lambo'], ['2', 'mclaren'], ['3', 'bugatti']]) {
  const page = await browser.newPage()
  const errors = []
  const glbHits = []
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 150)))
  page.on('response', (r) => {
    if (r.url().includes('/assets/cars/')) glbHits.push(`${r.request().method()} ${r.status()} ${r.url().split('/').pop()}`)
  })
  await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
  await page.waitForSelector('.cards button', { timeout: 120000 })
  await page.$eval(`.cards button:nth-child(${i})`, (el) => el.click())
  await page.waitForFunction(() => window.__apex && window.__apex.game.started, { timeout: 30000 })
  await wait(6000) // GLB fetch + parse + swap-in
  // roll forward a bit so the car is in a clean frame
  await page.evaluate(async () => {
    const A = window.__apex
    A.keys.KeyW = true
    await new Promise((r) => setTimeout(r, 2500))
    A.keys.KeyW = false
  })
  await page.screenshot({ path: `debug/glb_${id}.png` })
  console.log(`CAR ${id}: requests=[${glbHits.join(', ')}] errors=${errors.length ? errors.join(' | ') : 'none'}`)
  await page.close()
}
await browser.close()
