import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { game, pts, N, CARS, altPts, altN } from '../game/state'

const fmt = (ms) => {
  const m = Math.floor(ms / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  const t = Math.floor(ms % 1000)
  return `${m}:${String(s).padStart(2, '0')}.${String(t).padStart(3, '0')}`
}

const spring = { type: 'spring', stiffness: 120, damping: 16 }

/* ---------- car selection ---------- */
function CarSelect({ onPick }) {
  return (
    <motion.div className="select" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.h2 initial={{ y: -24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={spring}>
        CHOOSE YOUR CAR
      </motion.h2>
      <div className="cards">
        {CARS.map((c, i) => (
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

/* ---------- countdown ---------- */
function Countdown({ ready }) {
  const [step, setStep] = useState(-1)
  useEffect(() => {
    if (!ready) return
    const seq = ['3', '2', '1', 'GO!']
    const timers = seq.map((_, i) => setTimeout(() => {
      setStep(i)
      if (i === 3) {
        game.started = true
        game.raceOn = true
        game.lapStart = performance.now()
        setTimeout(() => setStep(4), 900)
      }
    }, 900 * (i + 1)))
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
      gg.fillStyle = game.onTrack ? '#fff' : '#ff9c9c'
      gg.textAlign = 'center'
      gg.font = '800 40px Segoe UI, system-ui'
      gg.fillText(String(Math.round(kmh)), cx, cy - 6)
      gg.font = '600 12px Segoe UI, system-ui'
      gg.fillStyle = 'rgba(255,255,255,.65)'
      gg.fillText(`km/h — top ${top}`, cx, cy + 14)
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
    const mp = (p) => {
      const pad = 14, w = 180 - pad * 2
      return [pad + ((p.x - mnX) / (mxX - mnX)) * w, pad + ((p.z - mnZ) / (mxZ - mnZ)) * w]
    }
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
      // alt route: flyover + underwater tunnel
      mm.beginPath()
      for (let i = 0; i <= altN; i += 6) {
        const [x, y] = mp(altPts[i])
        i === 0 ? mm.moveTo(x, y) : mm.lineTo(x, y)
      }
      mm.strokeStyle = 'rgba(90,210,255,.85)'; mm.lineWidth = 2.5; mm.stroke()
      const [sx, sy] = mp(pts[0])
      mm.fillStyle = '#ffe95e'; mm.fillRect(sx - 3, sy - 3, 6, 6)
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
export default function HUD({ ready }) {
  const [, setTick] = useState(0)
  const [toast, setToast] = useState(null)
  const [chosen, setChosen] = useState(false)
  const lastToast = useRef(0)

  useEffect(() => {
    const iv = setInterval(() => {
      setTick((t) => t + 1)
      if (game.toast && game.toast.id !== lastToast.current) {
        lastToast.current = game.toast.id
        setToast(game.toast)
        setTimeout(() => setToast((cur) => (cur && cur.id === game.toast.id ? null : cur)), 2400)
      }
    }, 100)
    return () => clearInterval(iv)
  }, [])

  const cur = game.raceOn ? performance.now() - game.lapStart : 0

  return (
    <>
      <motion.div className="card hud" initial={{ x: -40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={spring}>
        <div className="lap">LAP {game.lap}</div>
        <div className="time"><b>TIME</b>{fmt(cur)}</div>
        <div className="time"><b>LAST</b>{game.lastLap ? fmt(game.lastLap) : '—'}</div>
        <div className="time"><b>BEST</b>{game.best ? fmt(game.best) : '—'}</div>
      </motion.div>

      <motion.div className="card gaugeWrap" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.15 }}>
        <Gauge />
      </motion.div>

      <motion.div className="mapWrap" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...spring, delay: 0.25 }}>
        <Minimap />
      </motion.div>

      <motion.div className="card help" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 0.8 }} transition={{ ...spring, delay: 0.35 }}>
        W/↑ throttle · S/↓ brake · A/D steer · SPACE drift · R reset
      </motion.div>

      <AnimatePresence>
        {ready && !chosen && (
          <CarSelect
            key="select"
            onPick={(c) => { game.spec = c; setChosen(true) }}
          />
        )}
      </AnimatePresence>

      <Countdown ready={ready && chosen} />

      <AnimatePresence>
        {toast && (
          <motion.div
            className="toast"
            initial={{ y: -16, opacity: 0, x: '-50%' }}
            animate={{ y: 0, opacity: 1, x: '-50%' }}
            exit={{ y: -16, opacity: 0, x: '-50%' }}
            transition={spring}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
