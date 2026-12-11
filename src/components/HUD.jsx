import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { prepare, newDrivetrain } from '../game/physics'
import { game, pts, N, CARS, MAPS, altPts, altN, RACE_LAPS, resetRace, setActiveMap } from '../game/state'
import { initAudio } from '../game/audio'
import { setupRace, playerPosition, standings, RIVAL_COUNT } from '../game/race'

const fmt = (ms) => {
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  const t = Math.floor(ms % 1000)
  return `${m}:${String(s).padStart(2, '0')}.${String(t).padStart(3, '0')}`
}

const spring = { type: 'spring', stiffness: 120, damping: 16 }

/* ---------- car selection ---------- */
function CarSelect({ onPick }) {
  // a car with a `maps` list is restricted to those maps (e.g. the F1 car is Sepang-only)
  const cars = CARS.filter((c) => !c.maps || c.maps.includes(game.map))
  return (
    <motion.div className="select" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.h2 initial={{ y: -24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring}>
        CHOOSE YOUR CAR
      </motion.h2>
      <div className="cards">
        {cars.map((c, i) => (
          <motion.button
            key={c.id}
            className="carCard"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ ...spring, delay: 0.1 + i * 0.12 }}
            whileHover={{ scale: 1.06, y: -6 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => onPick(c)}
          >
            <span className="swatch" style={{ background: '#' + c.color.toString(16).padStart(6, '0') }} />
            <b>{c.name}</b>
            <span className="trim">{c.trim}</span>
            <span className="top">{c.topKmh} km/h</span>
            <span className="blurb">{c.blurb}</span>
          </motion.button>
        ))}
      </div>
    </motion.div>
  )
}

/* ---------- map selection (shown before car select) ---------- */
function MapSelect({ onPick }) {
  return (
    <motion.div className="select" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.h2 initial={{ y: -24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring}>
        CHOOSE A CIRCUIT
      </motion.h2>
      <div className="cards">
        {MAPS.map((m, i) => (
          <motion.button
            key={m.id}
            className="carCard"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ ...spring, delay: 0.1 + i * 0.12 }}
            whileHover={{ scale: 1.06, y: -6 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => onPick(m)}
          >
            <b>{m.name}</b>
            <span className="blurb">{m.blurb}</span>
          </motion.button>
        ))}
      </div>
    </motion.div>
  )
}

/* ---------- countdown ---------- */
function Countdown({ ready }) {
  const [step, setStep] = useState(-1)
  useEffect(() => {
    if (!ready) return
    const seq = ['3', '2', '1', 'GO!']
    const timers = []
    seq.forEach((_, i) => timers.push(setTimeout(() => {
      setStep(i)
      game.count = i // the 3D start-light gantry mirrors the countdown
      if (i === 3) {
        game.started = true
        game.raceOn = true
        game.lapStart = game.raceStart = performance.now()
        timers.push(setTimeout(() => { setStep(4); game.count = 4 }, 900))
      }
    }, 900 * (i + 1))))
    return () => timers.forEach(clearTimeout)
  }, [ready])
  const label = ['3', '2', '1', 'GO!'][step]
  return (
    <div className="msg">
      <AnimatePresence mode="popLayout">
        {step >= 0 && step < 4 && (
          <motion.span
            key={step}
            initial={{ scale: 2.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.8, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 18 }}
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ---------- speedometer ---------- */
function Gauge() {
  const ref = useRef()
  useEffect(() => {
    const gg = ref.current.getContext('2d')
    let raf
    const draw = () => {
      const kmh = game.kmh
      const top = game.spec.topKmh
      const W = 230, H = 140, cx = W / 2, cy = H - 22, R = 84
      gg.clearRect(0, 0, W, H)
      const a0 = Math.PI, a1 = Math.PI * 2
      gg.lineWidth = 11
      gg.lineCap = 'round'
      gg.beginPath(); gg.arc(cx, cy, R, a0, a1)
      gg.strokeStyle = 'rgba(255,255,255,.14)'; gg.stroke()
      const frac = Math.min(1, kmh / top)
      if (frac > 0.005) {
        const grad = gg.createLinearGradient(cx - R, 0, cx + R, 0)
        grad.addColorStop(0, '#22d3ee'); grad.addColorStop(0.6, '#7cf9a8'); grad.addColorStop(1, '#f43f5e')
        gg.beginPath(); gg.arc(cx, cy, R, a0, a0 + (a1 - a0) * frac)
        gg.strokeStyle = grad; gg.stroke()
      }
      // flash red when hugging the limiter
      const nearTop = frac > 0.93
      const blink = nearTop && Math.floor(performance.now() / 220) % 2 === 0
      gg.fillStyle = blink ? '#ff3b3b' : game.onTrack ? '#fff' : '#ff9c9c'
      gg.textAlign = 'center'
      gg.font = '800 40px Segoe UI, system-ui'
      gg.fillText(String(Math.round(kmh)), cx, cy - 6)
      gg.font = '600 12px Segoe UI, system-ui'
      gg.fillStyle = 'rgba(255,255,255,.65)'
      gg.fillText(`km/h — top ${top}`, cx, cy + 14)
      // gear + tachometer from the real drivetrain
      const c = game.car
      const redline = prepare(game.spec).redline
      const rf = Math.min(1, c.rpm / redline)
      const gear = c.gear === -1 ? 'R' : String(c.gear)
      gg.lineWidth = 4
      gg.beginPath(); gg.arc(cx, cy, R - 14, a0, a1)
      gg.strokeStyle = 'rgba(255,255,255,.08)'; gg.stroke()
      gg.beginPath(); gg.arc(cx, cy, R - 14, a0 + Math.PI * 0.9, a1)
      gg.strokeStyle = 'rgba(244,63,94,.45)'; gg.stroke() // redline zone
      gg.beginPath(); gg.arc(cx, cy, R - 14, a0, a0 + Math.PI * rf)
      gg.strokeStyle = rf > 0.9 ? '#f43f5e' : '#fbbf24'; gg.stroke()
      gg.font = '800 22px Segoe UI, system-ui'
      gg.fillStyle = c.shift > 0 ? '#fbbf24' : '#7cf9a8'
      gg.fillText(gear, cx + R - 12, cy - 34)
      gg.font = '600 9px Segoe UI, system-ui'
      gg.fillStyle = 'rgba(255,255,255,.5)'
      gg.fillText(c.auto ? 'AUTO' : 'MAN', cx + R - 12, cy - 20)
      gg.textAlign = 'center'
      gg.fillText(`${Math.round(c.rpm / 100) * 100} RPM${c.tc ? '' : ' · TC OFF'}`, cx, cy - 50)
      const step = top / 5
      for (let k = 0; k <= top; k += step) {
        const a = a0 + (a1 - a0) * (k / top)
        gg.fillStyle = 'rgba(255,255,255,.55)'
        gg.font = '600 10px Segoe UI'
        gg.fillText(String(Math.round(k)), cx + Math.cos(a) * (R + 16), cy + Math.sin(a) * (R + 16) + 3)
      }
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} width={230} height={140} />
}

/* ---------- minimap ---------- */
function Minimap() {
  const ref = useRef()
  useEffect(() => {
    const mm = ref.current.getContext('2d')
    let mnX = 1e9, mxX = -1e9, mnZ = 1e9, mxZ = -1e9
    for (const p of [...pts, ...altPts]) {
      mnX = Math.min(mnX, p.x); mxX = Math.max(mxX, p.x)
      mnZ = Math.min(mnZ, p.z); mxZ = Math.max(mxZ, p.z)
    }
    // one uniform scale from the larger extent — no aspect distortion
    const pad = 14, box = 180 - pad * 2
    const spanX = mxX - mnX, spanZ = mxZ - mnZ
    const s = box / Math.max(spanX, spanZ)
    const ox = pad + (box - spanX * s) / 2
    const oz = pad + (box - spanZ * s) / 2
    const mp = (p) => [ox + (p.x - mnX) * s, oz + (p.z - mnZ) * s]
    let raf
    const draw = () => {
      mm.clearRect(0, 0, 180, 180)
      mm.beginPath()
      for (let i = 0; i <= N; i += 4) {
        const [x, y] = mp(pts[i % N])
        i === 0 ? mm.moveTo(x, y) : mm.lineTo(x, y)
      }
      mm.closePath()
      mm.strokeStyle = 'rgba(255,255,255,.9)'; mm.lineWidth = 4; mm.lineJoin = 'round'; mm.stroke()
      // alt route: flyover + underwater tunnel (only on maps that have one)
      if (altPts.length) {
        mm.beginPath()
        for (let i = 0; i <= altN; i += 6) {
          const [x, y] = mp(altPts[i])
          i === 0 ? mm.moveTo(x, y) : mm.lineTo(x, y)
        }
        mm.strokeStyle = 'rgba(90,210,255,.85)'; mm.lineWidth = 2.5; mm.stroke()
      }
      const [sx, sy] = mp(pts[0])
      mm.fillStyle = '#ffe95e'; mm.fillRect(sx - 3, sy - 3, 6, 6)
      // race rivals
      for (const r of game.rivals) {
        const [rx, ry] = mp(r)
        mm.beginPath(); mm.arc(rx, ry, 3.5, 0, Math.PI * 2)
        mm.fillStyle = '#' + r.color.toString(16).padStart(6, '0'); mm.fill()
        mm.strokeStyle = 'rgba(0,0,0,.6)'; mm.lineWidth = 1; mm.stroke()
      }
      // AI traffic dots
      mm.fillStyle = '#ffb14e'
      for (const a of game.ai) {
        const [ax, ay] = mp(a)
        mm.fillRect(ax - 2, ay - 2, 4, 4)
      }
      // ghost dot at its current replay position
      const gh = game.ghost
      if (gh && gh.length > 10 && game.raceOn) {
        const gi = Math.min(gh.length - 1, Math.floor((performance.now() - game.lapStart) / 100))
        const [gx, gy] = mp({ x: gh[gi][0], z: gh[gi][1] })
        mm.beginPath(); mm.arc(gx, gy, 3, 0, Math.PI * 2)
        mm.fillStyle = 'rgba(160,220,255,.8)'; mm.fill()
      }
      const [cx, cy] = mp(game.pos)
      mm.beginPath(); mm.arc(cx, cy, 4.5, 0, Math.PI * 2)
      mm.fillStyle = '#39e75f'; mm.fill()
      mm.strokeStyle = '#fff'; mm.lineWidth = 1.5; mm.stroke()
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} width={180} height={180} className="minimap" />
}

/* ---------- HUD root ---------- */
export default function HUD({ ready, onPickMap }) {
  const [, setTick] = useState(0)
  const [toast, setToast] = useState(null)
  const [driftPop, setDriftPop] = useState(null)
  const [sectorPop, setSectorPop] = useState(null)
  const [mapPicked, setMapPicked] = useState(false)
  const [chosen, setChosen] = useState(false)
  const [raceKey, setRaceKey] = useState(0)
  const lastToast = useRef(0)
  const lastDrift = useRef(0)
  const lastSector = useRef(0)

  useEffect(() => {
    const timers = new Set()
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn() }, ms); timers.add(id) }
    const iv = setInterval(() => {
      setTick((t) => t + 1)
      if (game.toast && game.toast.id !== lastToast.current) {
        lastToast.current = game.toast.id
        setToast(game.toast)
        const id = game.toast.id // capture — a newer toast must not be killed by this timer
        later(() => setToast((cur) => (cur && cur.id === id ? null : cur)), 2400)
      }
      const dp = game.drift.popup
      if (dp && dp.id !== lastDrift.current) {
        lastDrift.current = dp.id
        setDriftPop(dp)
        later(() => setDriftPop((cur) => (cur && cur.id === dp.id ? null : cur)), 1800)
      }
      const sf = game.sectorFlash
      if (sf && sf.id !== lastSector.current) {
        lastSector.current = sf.id
        setSectorPop(sf)
        later(() => setSectorPop((cur) => (cur && cur.id === sf.id ? null : cur)), 2200)
      }
    }, 100)
    return () => { clearInterval(iv); for (const id of timers) clearTimeout(id) }
  }, [])

  const cur = game.raceOn ? performance.now() - game.lapStart : 0
  const d = game.drift

  return (
    <>
      <motion.div className="card hud" initial={{ x: -40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={spring}>
        <div className="lap">LAP {Math.min(game.lap, RACE_LAPS)}/{RACE_LAPS}</div>
        {game.rivals.length > 0 && <div className="pos">POS {playerPosition()}/{RIVAL_COUNT + 1}</div>}
        <div className="time"><b>TIME</b>{fmt(cur)}</div>
        <div className="time"><b>LAST</b>{game.lastLap ? fmt(game.lastLap) : '—'}</div>
        <div className="time"><b>BEST</b>{game.best ? fmt(game.best) : '—'}</div>
        <div className="time"><b>DRIFT</b>{d.banked + Math.round(d.score)}</div>
      </motion.div>

      {/* nitro charge */}
      <div className="nitroWrap">
        <div className="nitroLabel">N — NITRO</div>
        <div className="nitroBar"><i style={{ width: `${Math.round(game.nitro * 100)}%` }} className={game.nitroOn ? 'on' : ''} /></div>
      </div>

      {/* live drift meter */}
      <AnimatePresence>
        {d.active && d.score > 30 && (
          <motion.div className="driftLive" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
            DRIFT {Math.round(d.score)}{d.combo > 1 ? ` ×${d.combo}` : ''}
          </motion.div>
        )}
      </AnimatePresence>

      {/* banked drift popup */}
      <AnimatePresence>
        {driftPop && (
          <motion.div
            key={driftPop.id}
            className="driftPop"
            initial={{ y: 20, opacity: 0, scale: 0.7 }}
            animate={{ y: 0, opacity: 1, scale: 1.1 }}
            exit={{ y: -30, opacity: 0 }}
            transition={spring}
          >
            {driftPop.text}
          </motion.div>
        )}
      </AnimatePresence>

      {/* sector delta */}
      <AnimatePresence>
        {sectorPop && (
          <motion.div
            key={sectorPop.id}
            className={`sectorPop ${sectorPop.delta <= 0 ? 'good' : 'bad'}`}
            initial={{ y: -10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {sectorPop.delta <= 0 ? '▼' : '▲'} {(Math.abs(sectorPop.delta) / 1000).toFixed(2)}s
          </motion.div>
        )}
      </AnimatePresence>

      {/* post-race summary */}
      <AnimatePresence>
        {game.raceOver && (
          <motion.div className="summary" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="card summaryCard" initial={{ y: 50, scale: 0.9 }} animate={{ y: 0, scale: 1 }} transition={spring}>
              <h2>RACE COMPLETE</h2>
              {game.rivals.length > 0 && <div className="finishPos">FINISHED P{playerPosition()}</div>}
              {game.rivals.length > 0 && (
                <div className="standings">
                  {standings().map((row, i, all) => (
                    <div className={`time${row.you ? ' you' : ''}`} key={row.name}>
                      <b>P{i + 1}</b>
                      <span className="swatch" style={{ background: '#' + row.color.toString(16).padStart(6, '0') }} />
                      <span className="who">{row.name}</span>
                      <span className="res">
                        {row.time == null ? 'racing…' : i === 0 ? fmt(row.time) : `+${((row.time - all[0].time) / 1000).toFixed(3)}s`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {game.lapTimes.map((t, i) => (
                <div className="time" key={i}><b>LAP {i + 1}</b>{fmt(t)}{t === Math.min(...game.lapTimes) ? ' ★' : ''}</div>
              ))}
              <div className="time total"><b>TOTAL</b>{fmt(game.totalTime)}</div>
              <div className="time"><b>DRIFT</b>{d.banked} pts (best combo ×{Math.max(d.bestCombo, 1)})</div>
              <motion.button
                whileHover={{ scale: 1.06 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => { resetRace(); setupRace(); setRaceKey((k) => k + 1) }}
              >
                RESTART
              </motion.button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div className="card gaugeWrap" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.15 }}>
        <Gauge />
      </motion.div>

      <motion.div className="mapWrap" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.25 }}>
        <Minimap key={game.map} />
      </motion.div>

      <motion.div className="card help" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 0.8 }} transition={{ ...spring, delay: 0.35 }}>
        W/S gas·brake · A/D steer · SPACE handbrake · N nitro · E/Q shift · G auto · T TC · C cam · V graphics · R reset · M {game.muted ? 'unmute 🔇' : 'mute 🔊'}
      </motion.div>

      {game.wrongWay && <div className="wrongway">⚠ WRONG WAY</div>}

      {/* map select → car select → countdown */}
      <AnimatePresence>
        {ready && !mapPicked && (
          <MapSelect
            key="mapselect"
            onPick={(m) => { setActiveMap(m.id); onPickMap?.(m.id); setMapPicked(true) }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {ready && mapPicked && !chosen && (
          <CarSelect
            key="select"
            onPick={(c) => { game.spec = c; game.car = newDrivetrain(c); setupRace(); setChosen(true); initAudio() }}
          />
        )}
      </AnimatePresence>

      <Countdown key={raceKey} ready={ready && mapPicked && chosen} />

      <AnimatePresence>
        {toast && (
          <motion.div
            className="toast"
            initial={{ y: -16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -16, opacity: 0 }}
            transition={spring}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
