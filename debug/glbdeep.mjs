import puppeteer from 'puppeteer-core'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const id = process.argv[2] || 'bugatti'
const nth = { lambo: 1, mclaren: 2, bugatti: 3 }[id]
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message.slice(0, 400)))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE:', m.text().slice(0, 500).replace(/\n/g, ' | '))
})
await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await page.waitForSelector('.cards button', { timeout: 120000 })
await page.$eval(`.cards button:nth-child(${nth})`, (el) => el.click())
await page.waitForFunction(() => window.__apex && window.__apex.game.started, { timeout: 30000 })
await wait(25000) // generous parse/compile window for big GLBs under software GL
await page.screenshot({ path: `debug/glbdeep_${id}.png` })
console.log('DONE', id)
await browser.close()
