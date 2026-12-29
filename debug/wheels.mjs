/* Front-wheel steering check: for each car, hold full left lock on the grid and
 * shoot it from the FRONT camera. Prints the detected wheel rig per GLB.
 * Run: node debug/wheels.mjs [outDir]  (dev server on :5173) */
import { createRequire } from 'module'
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright')
const out = process.argv[2] || 'debug'
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
page.on('console', (m) => { if (/\[wheels\]|\[merge\]|error/i.test(m.text())) console.log(m.text().slice(0, 300)) })
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
await page.goto('http://localhost:5173')
const pick = async (re) => {
  await page.waitForFunction((r) => [...document.querySelectorAll('.cards button')].some((b) => new RegExp(r, 'i').test(b.textContent)), re, { timeout: 180000 })
  await page.evaluate((r) => [...document.querySelectorAll('.cards button')].find((b) => new RegExp(r, 'i').test(b.textContent)).click(), re)
}
await pick('Sepang')
await pick('Lambo')
for (const id of ['lambo', 'mclaren', 'bugatti', 'mercedes', 'spark']) {
  await page.evaluate((id) => { const A = window.__apex; A.game.spec = A.CARS.find((c) => c.id === id); A.game.car = A.newDrivetrain(A.game.spec) }, id)
  await page.waitForTimeout(2500)
  await page.evaluate(() => { const A = window.__apex; A.game.cam = 2; A.keys.KeyA = true })
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `${out}/wheels_${id}.png` })
  await page.evaluate(() => { window.__apex.keys.KeyA = false })
}
await browser.close()
