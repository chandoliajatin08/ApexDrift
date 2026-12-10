import { game } from './state'

/* fully synthesized audio — no sample files. Graph:
   engine (2 detuned saws → lowpass) ─┐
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

  // engine — two detuned saws through a lowpass
  const engFilter = ctx.createBiquadFilter()
  engFilter.type = 'lowpass'
  engFilter.frequency.value = 1400
  const engGain = ctx.createGain(); engGain.gain.value = 0
  const osc1 = ctx.createOscillator(); osc1.type = 'sawtooth'; osc1.frequency.value = 60
  const osc2 = ctx.createOscillator(); osc2.type = 'square'; osc2.frequency.value = 30
  const sub = ctx.createGain(); sub.gain.value = 0.5
  osc1.connect(engFilter)
  osc2.connect(sub); sub.connect(engFilter)
  engFilter.connect(engGain); engGain.connect(tone)
  osc1.start(); osc2.start()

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

  nodes = { master, tone, wet, engFilter, engGain, osc1, osc2, windGain, scrGain, scrBp }
}

export function toggleMute() {
  game.muted = !game.muted
  if (ctx && nodes) nodes.master.gain.setTargetAtTime(game.muted ? 0 : 1, ctx.currentTime, 0.05)
}

export function updateAudio({ rpm, kmh, throttle, screech, tunnel }) {
  if (!ctx || !nodes || ctx.state !== 'running') return
  const t = ctx.currentTime
  const f = Math.min(1, rpm) // engine rpm / redline — drops audibly on every upshift

  // engine pitch tracks rpm, lifts under load; volume idles low and swells with load
  const freq = 45 + f * 300 + throttle * 20
  nodes.osc1.frequency.setTargetAtTime(freq, t, 0.03)
  nodes.osc2.frequency.setTargetAtTime(freq * 0.5, t, 0.03)
  nodes.engFilter.frequency.setTargetAtTime(900 + f * 1600 + throttle * 900, t, 0.1)
  nodes.engGain.gain.setTargetAtTime(game.started ? 0.05 + f * 0.05 + throttle * 0.05 : 0, t, 0.1)

  // wind layer above 200 km/h
  nodes.windGain.gain.setTargetAtTime(Math.max(0, (kmh - 200) / 120) * 0.2, t, 0.25)

  // drift screech
  nodes.scrGain.gain.setTargetAtTime(screech ? 0.22 : 0, t, screech ? 0.04 : 0.12)
  if (screech) nodes.scrBp.frequency.setTargetAtTime(2100 + f * 900, t, 0.08)

  // muffle + reverb inside the tunnel
  nodes.tone.frequency.setTargetAtTime(tunnel ? 1100 : 16000, t, 0.15)
  nodes.wet.gain.setTargetAtTime(tunnel ? 0.5 : 0, t, 0.2)
}
