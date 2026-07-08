import puppeteer from 'puppeteer-core'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: 'new',
  args: ['--use-angle=default', '--enable-gpu', '--window-size=1280,720'],
  defaultViewport: { width: 1280, height: 720 },
})
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message.slice(0, 300)))
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') console.log(m.type().toUpperCase() + ':', m.text().slice(0, 250)) })
await page.goto('http://localhost:5199', { waitUntil: 'load', timeout: 60000 })
await wait(15000)
const info = await page.evaluate(() => ({
  loaderVisible: !!document.querySelector('.loader'),
  loaderText: document.querySelector('.loader p')?.textContent,
  selectVisible: !!document.querySelector('.select'),
  bodyChildren: document.body.innerHTML.length,
}))
console.log('INFO:', JSON.stringify(info))
await page.screenshot({ path: 'debug/diag.png' })
await browser.close()
