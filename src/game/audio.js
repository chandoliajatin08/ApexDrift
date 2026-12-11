import { game } from './state'

/* fully synthesized audio — no sample files. Graph:
   engine (per-car voice, see buildEngine) ─┐ + turbo whistle, crackle, dump valve
   wind   (noise → bandpass 500)     ─┼→ tone (tunnel lowpass) ─┬→ master → out
   screech(noise → bandpass 2400)    ─┘                         └→ delay loop (tunnel reverb) → wet → master
*/
let ctx = null
let nodes = null

function noiseBuffer(ac) {
  const len = ac.sampleRate * 2
  const buf = ac.createBuffer(1, len, ac.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
  return buf
}

export function initAudio() {
  if (ctx) { ctx.resume(); return }
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return
  ctx = new AC()

  const master = ctx.createGain()
  master.gain.value = game.muted ? 0 : 1
  master.connect(ctx.destination)

  // tunnel: everything runs through one lowpass; a feedback delay adds the reverb tail
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.value = 16000
  tone.connect(master)

  const delay = ctx.createDelay(0.5)
  delay.delayTime.value = 0.11
  const fb = ctx.createGain(); fb.gain.value = 0.42
  const fbLp = ctx.createBiquadFilter(); fbLp.type = 'lowpass'; fbLp.frequency.value = 1600
  const wet = ctx.createGain(); wet.gain.value = 0
  tone.connect(delay); delay.connect(fbLp); fbLp.connect(fb); fb.connect(delay)
  delay.connect(wet); wet.connect(master)

  const noise = noiseBuffer(ctx)

  // wind — broadband hiss, fades in above ~100 km/h
  const windSrc = ctx.createBufferSource(); windSrc.buffer = noise; windSrc.loop = true
  const windBp = ctx.createBiquadFilter(); windBp.type = 'bandpass'; windBp.frequency.value = 520; windBp.Q.value = 0.6
  const windGain = ctx.createGain(); windGain.gain.value = 0
  windSrc.connect(windBp); windBp.connect(windGain); windGain.connect(tone)
  windSrc.start()

  // tire screech — narrow noise band while drifting
  const scrSrc = ctx.createBufferSource(); scrSrc.buffer = noise; scrSrc.loop = true; scrSrc.playbackRate.value = 1.6
  const scrBp = ctx.createBiquadFilter(); scrBp.type = 'bandpass'; scrBp.frequency.value = 2400; scrBp.Q.value = 3.5
  const scrGain = ctx.createGain(); scrGain.gain.value = 0
  scrSrc.connect(scrBp); scrBp.connect(scrGain); scrGain.connect(tone)
  scrSrc.start()

  // shared lowpassed noise bus for exhaust crackle + turbo dump-valve bursts
  const popBp = ctx.createBiquadFilter(); popBp.type = 'bandpass'; popBp.frequency.value = 900; popBp.Q.value = 0.9
  const popGain = ctx.createGain(); popGain.gain.value = 0
  const popSrc = ctx.createBufferSource(); popSrc.buffer = noise; popSrc.loop = true
  popSrc.connect(popBp); popBp.connect(popGain); popGain.connect(tone)
  popSrc.start()
  const bovBp = ctx.createBiquadFilter(); bovBp.type = 'bandpass'; bovBp.frequency.value = 2600; bovBp.Q.value = 1.4
  const bovGain = ctx.createGain(); bovGain.gain.value = 0
  const bovSrc = ctx.createBufferSource(); bovSrc.buffer = noise; bovSrc.loop = true; bovSrc.playbackRate.value = 0.8
  bovSrc.connect(bovBp); bovBp.connect(bovGain); bovGain.connect(tone)
  bovSrc.start()

  nodes = { master, tone, wet, windGain, scrGain, scrBp, popGain, popBp, bovGain, engine: null }
}

/* ---------- per-car engine voice ----------
   Each car's `sound` (cars.js) sets the firing order (cylinders), harmonic mix,
   waveform, filter sweep, turbo whistle, exhaust crackle and roughness, so a
   V12, a flat-plane V8, a W16 and an F1 V6 all read differently at the same
   rpm. Built on car change; the old voice is stopped and released. */
const DEFAULT_SOUND = { cyl: 8, harm: [1, 0.5, 0.3, 0.2], wave: 'sawtooth', sub: 0.4, lp: [800, 3000], q: 1.5, turbo: 0, crackle: 0.3, rough: 0.06, whine: 0, vol: 1 }

function buildEngine(spec) {
  const s = { ...DEFAULT_SOUND, ...spec.sound }
  const out = ctx.createGain(); out.gain.value = 0
  const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = s.q
  filter.frequency.value = s.lp[0]
  // roughness: amplitude wobble at cam speed — the lumpy burble of big engines
  const am = ctx.createGain(); am.gain.value = 1 - s.rough
  const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 10
  const lfoDepth = ctx.createGain(); lfoDepth.gain.value = s.rough
  lfo.connect(lfoDepth); lfoDepth.connect(am.gain)
  am.connect(filter); filter.connect(out); out.connect(nodes.tone)
  const oscs = []
  s.harm.forEach((g, k) => {
    if (!g) return
    const o = ctx.createOscillator()
    o.type = k === 0 ? s.wave : k === 1 ? 'triangle' : 'sine'
    o.detune.value = (k % 2 ? 1 : -1) * 6 // slight beating keeps it from sounding like a synth
    const gn = ctx.createGain(); gn.gain.value = g * 0.5
    o.connect(gn); gn.connect(am)
    oscs.push({ o, mult: k + 1 })
  })
  let subO = null
  if (s.sub) {
    subO = ctx.createOscillator(); subO.type = 'square'
    const gn = ctx.createGain(); gn.gain.value = s.sub * 0.35
    subO.connect(gn); gn.connect(am)
  }
  // turbo whistle: a high sine whose pitch and level follow boost
  let turboO = null, turboG = null
  if (s.turbo) {
    turboO = ctx.createOscillator(); turboO.type = 'sine'; turboO.frequency.value = 2000
    turboG = ctx.createGain(); turboG.gain.value = 0
    turboO.connect(turboG); turboG.connect(nodes.tone)
  }
  // electric-motor whine (hybrid / EV)
  let whineO = null, whineG = null
  if (s.whine) {
    whineO = ctx.createOscillator(); whineO.type = 'sine'
    whineG = ctx.createGain(); whineG.gain.value = 0
    whineO.connect(whineG); whineG.connect(nodes.tone)
  }
  const all = [lfo, ...oscs.map((x) => x.o), subO, turboO, whineO].filter(Boolean)
  for (const o of all) o.start()
  return { id: spec.id, s, out, filter, lfo, oscs, subO, turboO, turboG, whineO, whineG, all, boost: 0, lastThrottle: 0 }
}

function dropEngine(e) {
  const t = ctx.currentTime
  e.out.gain.setTargetAtTime(0, t, 0.05)
  for (const o of e.all) o.stop(t + 0.3)
  setTimeout(() => e.out.disconnect(), 400)
}

export function toggleMute() {
  game.muted = !game.muted
  if (ctx && nodes) nodes.master.gain.setTargetAtTime(game.muted ? 0 : 1, ctx.currentTime, 0.05)
}

/* rpmAbs: engine rpm · rpm: rpm / redline · dt: frame time (for random pops) */
export function updateAudio({ spec, rpmAbs, rpm, kmh, throttle, screech, tunnel, dt = 1 / 60 }) {
  if (!ctx || !nodes || ctx.state !== 'running') return
  const t = ctx.currentTime
  const f = Math.min(1, rpm) // engine rpm / redline — drops audibly on every upshift

  if (!nodes.engine || nodes.engine.id !== spec.id) {
    if (nodes.engine) dropEngine(nodes.engine)
    nodes.engine = buildEngine(spec)
  }
  const e = nodes.engine, s = e.s
  const fire = rpmAbs / 60 * s.cyl / 2 // firing frequency (4-stroke)
  for (const { o, mult } of e.oscs) o.frequency.setTargetAtTime(Math.max(20, fire * mult * (s.cyl <= 2 ? 4 : 1)), t, 0.025)
  if (e.subO) e.subO.frequency.setTargetAtTime(Math.max(15, fire * 0.5), t, 0.025)
  e.lfo.frequency.setTargetAtTime(Math.max(2, rpmAbs / 120), t, 0.05)
  e.filter.frequency.setTargetAtTime(s.lp[0] + (s.lp[1] - s.lp[0]) * (0.35 * f + 0.65 * f * throttle) + throttle * 300, t, 0.08)
  const vol = (0.045 + f * 0.05 + throttle * 0.055) * s.vol
  e.out.gain.setTargetAtTime(game.started ? vol : vol * 0.6, t, 0.08) // idle on the grid too

  // turbo: boost builds with load, whistle tracks it; lifting dumps it (pssh)
  const want = throttle * Math.min(1, f * 1.4)
  e.boost += (want - e.boost) * Math.min(1, dt * (want > e.boost ? 2.5 : 7))
  if (e.turboO) {
    e.turboO.frequency.setTargetAtTime(1800 + e.boost * 5200, t, 0.06)
    e.turboG.gain.setTargetAtTime(e.boost * 0.012 * s.turbo, t, 0.05)
    if (e.lastThrottle > 0.5 && throttle < 0.1 && e.boost > 0.45) {
      nodes.bovGain.gain.cancelScheduledValues(t)
      nodes.bovGain.gain.setValueAtTime(0.09 * s.turbo * e.boost, t)
      nodes.bovGain.gain.setTargetAtTime(0, t + 0.04, 0.12)
    }
  }
  if (e.whineO) {
    e.whineO.frequency.setTargetAtTime(200 + kmh * 14, t, 0.05)
    e.whineG.gain.setTargetAtTime(s.whine * (0.012 + throttle * 0.02) * Math.min(1, kmh / 40 + 0.2), t, 0.06)
  }
  // overrun crackle: random pops off-throttle at high revs
  if (s.crackle && throttle < 0.1 && f > 0.45 && game.started && Math.random() < s.crackle * dt * 14) {
    nodes.popBp.frequency.setValueAtTime(500 + Math.random() * 900, t)
    nodes.popGain.gain.cancelScheduledValues(t)
    nodes.popGain.gain.setValueAtTime(0.12 + Math.random() * 0.12, t)
    nodes.popGain.gain.setTargetAtTime(0, t + 0.01, 0.025)
  }
  e.lastThrottle = throttle

  // wind layer above 200 km/h
  nodes.windGain.gain.setTargetAtTime(Math.max(0, (kmh - 200) / 120) * 0.2, t, 0.25)

  // drift screech
  nodes.scrGain.gain.setTargetAtTime(screech ? 0.22 : 0, t, screech ? 0.04 : 0.12)
  if (screech) nodes.scrBp.frequency.setTargetAtTime(2100 + f * 900, t, 0.08)

  // muffle + reverb inside the tunnel
  nodes.tone.frequency.setTargetAtTime(tunnel ? 1100 : 16000, t, 0.15)
  nodes.wet.gain.setTargetAtTime(tunnel ? 0.5 : 0, t, 0.2)
}
