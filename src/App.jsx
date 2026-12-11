import { Suspense, useEffect, useRef, useState } from 'react'
import { ACESFilmicToneMapping } from 'three'
import { Canvas } from '@react-three/fiber'
import { Environment, PerformanceMonitor, useProgress } from '@react-three/drei'
import { motion, AnimatePresence } from 'framer-motion'
import Track from './components/Track'
import SepangWorld from './components/SepangWorld'
import Car from './components/Car'
import Rivals from './components/Rivals'
import HUD from './components/HUD'
import Effects from './components/Effects'
import DevHook from './components/DevHook'
import { initInput, game, setQuality, pushToast } from './game/state'

function Loader({ onDone }) {
  const { progress, active } = useProgress()
  const [visible, setVisible] = useState(true)
  const done = useRef(false)
  useEffect(() => {
    if (done.current || active || progress < 100) return
    done.current = true
    const id = setTimeout(() => { setVisible(false); onDone() }, 500)
    return () => clearTimeout(id)
  }, [progress, active, onDone])
  return (
    <AnimatePresence>
      {visible && (
        <motion.div className="loader" exit={{ opacity: 0 }} transition={{ duration: 0.7 }}>
          <motion.h1
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 100, damping: 14 }}
          >
            APEX DRIFT GT
          </motion.h1>
          <div className="bar">
            <motion.i animate={{ width: `${progress}%` }} transition={{ ease: 'easeOut' }} />
          </div>
          <p>{progress < 100 ? 'Loading realistic assets…' : 'Ready!'}</p>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ?q=high or ?q=low pins the graphics level (no auto-drop) — handy on a
   machine you know, and for the debug/ play-test scripts */
const PINNED = typeof location !== 'undefined' && new URLSearchParams(location.search).get('q')
if (PINNED === 'high' || PINNED === 'low') game.quality = PINNED

export default function App() {
  const [ready, setReady] = useState(false)
  const [mapId, setMapId] = useState('city') // active world; swapped by the map picker
  useEffect(() => initInput(), [])
  const [quality, setQ] = useState(game.quality)
  useEffect(() => {
    const on = () => setQ(game.quality)
    addEventListener('apex-quality', on)
    return () => removeEventListener('apex-quality', on)
  }, [])

  return (
    <>
      <Canvas
        shadows
        dpr={quality === 'low' ? 0.75 : 1}
        camera={{ fov: 62, near: 0.5, far: 4000, position: [0, 5, -250] }}
        gl={{
          antialias: false, // SMAA in the composer handles AA
          powerPreference: 'high-performance',
          toneMapping: ACESFilmicToneMapping,
          toneMappingExposure: 1.1,
        }}
      >
        {/* sustained low frame rate → drop to LOW graphics once (V toggles back) */}
        {!PINNED && <PerformanceMonitor flipflops={1} onDecline={() => {
          if (game.quality === 'high') { setQuality('low', false); pushToast('GRAPHICS — LOW (low frame rate) · V to switch') }
        }} />}
        <Suspense fallback={null}>
          {/* ONE world mounted at a time — never both (RAM-safety on low-end GPUs) */}
          {mapId === 'sepang' ? (
            <>
              {/* plain sky — no photographic HDR backdrop, no sun disc. The HDR
                  is still loaded (no `background`) so car paint keeps its
                  reflections, but the sky is a clean flat colour. */}
              <color attach="background" args={['#9fc4e0']} />
              <fog attach="fog" args={['#9fc4e0', 900, 2600]} />
              <Environment files="/assets/venice_sunset_1k.hdr" />
              <SepangWorld />
            </>
          ) : (
            <>
              {/* distance fog — color animated by the day-night cycle in Car.jsx */}
              <fog attach="fog" args={['#d8b48f', 450, 1400]} />
              <Environment files="/assets/venice_sunset_1k.hdr" background />
              <Track />
            </>
          )}
          <Car />
          <Rivals />
          <Effects quality={quality} />
          {import.meta.env.DEV && <DevHook />}
        </Suspense>
      </Canvas>
      <HUD ready={ready} onPickMap={setMapId} />
      <Loader onDone={() => setReady(true)} />
    </>
  )
}
