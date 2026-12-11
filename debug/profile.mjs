/* Headless play-test + profiler: picks a map + car, autopilots, reports fps,
 * renderer.info and the top JS self-time functions. Dev server on :5173.
 * Run: node debug/profile.mjs [sepang|city] [carId] [outPrefix] */
import { createRequire } from 'module'
const { chromium } = createRequire(import.meta.url)(process.env.PW || 'playwright')
const [map = 'sepang', car = 'mclaren', out = '/tmp/prof'] = process.argv.slice(2)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage({ viewport: { width: +(process.env.W || 1280), height: +(process.env.H || 720) } })
if (process.env.LOWQ) await page.addInitScript(() => localStorage.setItem('apex-quality', 'low'))
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text().slice(0, 200)) })
await page.addInitScript((f) => { for (const k of f) window[k] = true }, (process.env.FLAGS || '').split(',').filter(Boolean))
await page.addInitScript(() => {
  const st = window.__draw = { on: true, calls: 0, verts: 0 }
  const P = WebGL2RenderingContext.prototype
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const o = P[k]
    P[k] = function (...a) { if (st.on) { st.calls++; st.verts += (k.startsWith('drawElements') ? a[1] : a[2]) * (k.endsWith('Instanced') ? a[a.length - 1] : 1) } return o.apply(this, a) }
  }
})
const t0 = Date.now()
await page.goto('http://localhost:5173/' + (process.env.Q ? '?q=' + process.env.Q : ''), { waitUntil: 'load' })
const pick = async (re) => {
  await page.waitForFunction((r) => [...document.querySelectorAll('.cards button')].some((b) => new RegExp(r, 'i').test(b.textContent)), re, { timeout: 180000 })
  await page.evaluate((r) => [...document.querySelectorAll('.cards button')].find((b) => new RegExp(r, 'i').test(b.textContent)).click(), re)
}
await pick(map === 'sepang' ? 'Sepang' : 'Riverside')
console.log('menu ready after', (Date.now() - t0) / 1000, 's')
const names = { lambo: 'Lambo', mclaren: 'McLaren', bugatti: 'Bugatti', mercedes: 'Mercedes', spark: 'Spark' }
await pick(names[car])
await wait(5000)
await page.screenshot({ path: `${out}_grid.png` })
await page.evaluate(() => {
  const A = window.__apex, g = A.game
  const ang = (v) => { while (v > Math.PI) v -= 2 * Math.PI; while (v < -Math.PI) v += 2 * Math.PI; return v }
  window.__fps = []
  let fr = 0, ts = performance.now(), worst = 0, last = performance.now()
  const tick = () => {
    const now = performance.now(); worst = Math.max(worst, now - last); last = now; fr++
    if (now - ts > 1000) { window.__fps.push([+(fr * 1000 / (now - ts)).toFixed(1), +worst.toFixed(0)]); fr = 0; ts = now; worst = 0 }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  setInterval(() => {
    const N = A.N, idx = g.navIdx
    const la = A.tangentAt((idx + 6) % N)
    const err = ang(Math.atan2(la.x, la.z) - g.heading)
    A.keys.KeyA = err > 0.03; A.keys.KeyD = err < -0.03
    const t2 = A.tangentAt((idx + 14) % N)
    const turn = Math.abs(ang(Math.atan2(t2.x, t2.z) - Math.atan2(la.x, la.z)))
    const vmax = turn > 0.5 ? 90 : turn > 0.25 ? 150 : 400
    A.keys.KeyW = g.kmh < vmax; A.keys.KeyS = g.kmh > vmax + 15
  }, 30)
})
const cdp = await page.context().newCDPSession(page)
await cdp.send('Profiler.enable')
await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
await cdp.send('Profiler.start')
for (let k = 0; k < +(process.env.SHOTS || 1); k++) { await wait(+(process.env.EVERY || 8000)); if (process.env.SHOTS) await page.screenshot({ path: `${out}_t${k}.png` }) }
const { profile } = await cdp.send('Profiler.stop')
await page.screenshot({ path: `${out}_drive.png` })
const draws = await page.evaluate(() => new Promise((res) => {
  const st = window.__draw, c0 = st.calls, v0 = st.verts, t0 = window.__three.clock.elapsedTime
  let fr = 0; const f = () => { fr++; requestAnimationFrame(f) }; requestAnimationFrame(f)
  setTimeout(() => res({ frames: fr, calls: Math.round((st.calls - c0) / fr), kverts: Math.round((st.verts - v0) / fr / 1000) }), 2000)
}))
console.log('per-frame draws', JSON.stringify(draws), 'lost', await page.evaluate(() => window.__three.gl.getContext().isContextLost()))
const rv = await page.evaluate(() => {
  const g = window.__apex.game, R = window.__race
  return { me: R.playerDist(), pos: R.playerPosition(), cp: g.cp, rivals: g.rivals.map((r) => +r.d.toFixed(0) + '@' + (r.v * 3.6).toFixed(0)) }
})
console.log('race', JSON.stringify(rv))
const info = await page.evaluate(() => {
  const r = window.__three.gl
  const g = window.__apex.game
  return { calls: r.info.render.calls, tris: r.info.render.triangles, geos: r.info.memory.geometries, tex: r.info.memory.textures,
    progs: r.info.programs.length, fps: window.__fps, kmh: g.kmh.toFixed(0), gear: g.car.gear, onTrack: g.onTrack, idx: g.navIdx, lap: g.lap }
})
// self time per function
const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]))
const dts = profile.timeDeltas; let total = 0
profile.samples.forEach((id, i) => {
  const n = byId.get(id), f = n.callFrame
  const k = `${f.functionName || '(anon)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}`
  self.set(k, (self.get(k) || 0) + dts[i]); total += dts[i]
})
const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
console.log(JSON.stringify(info))
for (const [k, v] of top) console.log((v / total * 100).toFixed(1).padStart(5) + '%  ' + k)
console.log('errors:', errors.slice(0, 15))
await browser.close()
