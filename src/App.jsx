import { Suspense, useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { Canvas } from '@react-three/fiber'
import { Environment, useProgress } from '@react-three/drei'
import { motion, AnimatePresence } from 'framer-motion'
import Track from './components/Track'
import Car from './components/Car'
import HUD from './components/HUD'
import { initInput } from './game/state'

function Loader({ onDone }) {
  const { progress, active } = useProgress()
  const [visible, setVisible] = useState(true)
  const done = useRef(false)
  useEffect(() => {
    if (!done.current && !active && progress >= 100) {
      done.current = true
      setTimeout(() => { setVisible(false); onDone() }, 500)
    }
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

export default function App() {
  const [ready, setReady] = useState(false)
  useEffect(() => initInput(), [])

  return (
    <>
      <Canvas
        shadows="basic"
        dpr={1}
        camera={{ fov: 62, near: 0.5, far: 2500, position: [0, 5, -250] }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.0,
        }}
      >
        <fog attach="fog" args={['#d8b48f', 450, 1400]} />
        <ambientLight color={0x445566} intensity={0.5} />
        <Suspense fallback={null}>
          <Environment files="/assets/venice_sunset_1k.hdr" background />
          <Track />
          <Car />
        </Suspense>
      </Canvas>
      <HUD ready={ready} />
      <Loader onDone={() => setReady(true)} />
    </>
  )
}
