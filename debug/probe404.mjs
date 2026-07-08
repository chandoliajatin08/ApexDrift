import puppeteer from 'puppeteer-core'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
const notFound = []
page.on('response', (r) => { if (r.status() === 404) notFound.push(r.url()) })
await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await wait(500)
await page.$eval('.cards button:nth-child(2)', (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.raceOn, { timeout: 30000 })
await wait(2000)
console.log('JSON:' + JSON.stringify({ notFound }))
await browser.close()
