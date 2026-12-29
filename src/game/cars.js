/* ---------- selectable cars ---------- */
/* Real-world-ish specs consumed by game/physics.js. Final drive and drag area
   are DERIVED there from topKmh + the torque curve, so top speed is physical.
   m kg · wb wheelbase m · wf front weight share · cgH CG height m ·
   torque Nm @ peakRpm · redline rpm · gears ratios · drive rwd|awd (rearSplit) ·
   mu tire grip · clA downforce area m² · lock max wheel angle rad ·
   shiftTime s · wheelR tire radius m · track m · brakeG/brakeBias ·
   B, C tire stiffness/shape (higher B = sharper, less forgiving) · rearGrip ·
   roll body roll per m/s² (visual) · sound: engine voice for game/audio.js
   (cyl, harmonic mix, filter, turbo, crackle) — every car sounds different.
   Anything not given here falls back to DEFAULTS in physics.js. */
export const CARS = [
  {
    id: 'lambo', name: 'Lambo Terzo', trim: 'Grigio Telesto',
    color: 0x2c2f33, topKmh: 340,
    m: 1575, wb: 2.70, wf: 0.43, cgH: 0.44,
    torque: 720, peakRpm: 6750, redline: 8500, idle: 1000,
    gears: [3.91, 2.44, 1.81, 1.46, 1.21, 1.0, 0.84],
    drive: 'awd', rearSplit: 0.7, mu: 1.15, clA: 0.45, shiftTime: 0.11,
    wheelR: 0.36, track: 1.70, brakeG: 1.4, brakeBias: 0.64, lock: 0.58,
    B: 13, C: 1.4, rearGrip: 1.12, roll: 0.0045,
    // naturally aspirated V12: smooth, many harmonics, bright howl at the top
    sound: { cyl: 12, harm: [1, 0.55, 0.35, 0.22], wave: 'sawtooth', sub: 0.25, lp: [900, 4200], q: 1.2, turbo: 0, crackle: 0.35, rough: 0.05, vol: 1 },
    blurb: 'V12 AWD — balanced grip, easy to drift',
  },
  {
    id: 'mclaren', name: 'McLaren P1', trim: 'Papaya Orange',
    color: 0xff8000, topKmh: 350,
    m: 1490, wb: 2.67, wf: 0.42, cgH: 0.42,
    torque: 900, peakRpm: 4000, redline: 8500, idle: 1000, fall: 0.2,
    gears: [3.98, 2.61, 1.91, 1.48, 1.16, 0.91, 0.69],
    drive: 'rwd', mu: 1.2, clA: 0.9, shiftTime: 0.1,
    wheelR: 0.35, track: 1.65, brakeG: 1.5, brakeBias: 0.6, lock: 0.6,
    B: 15, C: 1.45, rearGrip: 1.15, roll: 0.004,
    // twin-turbo flat-plane V8: raspy, turbo whistle + dump valve on lift
    sound: { cyl: 8, harm: [1, 0.7, 0.25, 0.3], wave: 'square', sub: 0.35, lp: [700, 3200], q: 2.5, turbo: 0.9, crackle: 0.6, rough: 0.12, vol: 1 },
    blurb: 'Hybrid RWD — savage exits, mind the throttle',
  },
  {
    id: 'bugatti', name: 'Bugatti Veyron', trim: 'Bleu Royal',
    color: 0x0a1a4f, topKmh: 407,
    m: 1888, wb: 2.71, wf: 0.45, cgH: 0.46,
    torque: 1250, peakRpm: 3500, redline: 6400, idle: 900, fall: 0.15, launch: 2800,
    gears: [3.13, 2.13, 1.57, 1.21, 0.94, 0.75, 0.61],
    drive: 'awd', rearSplit: 0.6, mu: 1.15, clA: 0.3, shiftTime: 0.15,
    wheelR: 0.37, track: 1.72, brakeG: 1.35, brakeBias: 0.66, lock: 0.55, steerSlip: 0.1,
    B: 12, C: 1.35, rearGrip: 1.18, roll: 0.0055,
    // quad-turbo W16: deep, heavy rumble, big turbo spool
    sound: { cyl: 16, harm: [1, 0.35, 0.5, 0.15], wave: 'sawtooth', sub: 0.8, lp: [420, 1700], q: 1.5, turbo: 1.4, crackle: 0.1, rough: 0.08, vol: 1.15 },
    blurb: '1001 hp W16 — monster speed, brake early!',
  },
  {
    id: 'mercedes', name: 'Mercedes Biome', trim: 'Silver Arrow',
    color: 0xc7ccd1, topKmh: 350,
    m: 1050, wb: 2.65, wf: 0.45, cgH: 0.38,
    torque: 650, peakRpm: 6000, redline: 9000, idle: 1000,
    gears: [3.6, 2.5, 1.9, 1.52, 1.25, 1.06, 0.92, 0.8],
    drive: 'rwd', mu: 1.25, clA: 0.8, shiftTime: 0.09,
    wheelR: 0.33, track: 1.60, brakeG: 1.55, brakeBias: 0.6, lock: 0.64,
    B: 16, C: 1.5, rearGrip: 1.08, roll: 0.0035,
    // eco-concept: electric drive whine over a soft hum, no crackle
    sound: { cyl: 2, harm: [0.4, 0.2, 0, 0.1], wave: 'triangle', sub: 0.1, lp: [1600, 5200], q: 0.8, turbo: 0, crackle: 0, rough: 0, whine: 1, vol: 0.9 },
    blurb: 'Featherweight — glued to the line',
  },
  {
    id: 'spark', name: 'Spark SRT05e', trim: 'Formula GP',
    color: 0xe10600, topKmh: 350,
    m: 740, wb: 3.6, wf: 0.45, cgH: 0.3,
    torque: 600, peakRpm: 11500, redline: 15000, idle: 4000, launch: 9000, fall: 0.2,
    gears: [2.85, 2.25, 1.85, 1.55, 1.32, 1.15, 1.02, 0.92],
    drive: 'rwd', mu: 1.6, clA: 3.8, brakeG: 2.2, lock: 0.4, shiftTime: 0.04,
    f1: true,            // open-wheel: slicks, huge downforce, carbon brakes
    maps: ['sepang'],    // built for the Sepang circuit — only selectable there
    wheelR: 0.33, track: 1.60, brakeBias: 0.56, steerSlip: 0.08,
    B: 18, C: 1.5, rearGrip: 1.1, roll: 0.0015,
    // 15k rpm turbo-hybrid V6: shrill scream plus the ERS whine
    sound: { cyl: 6, harm: [1, 0.6, 0.45, 0.3], wave: 'sawtooth', sub: 0.15, lp: [1500, 6500], q: 3, turbo: 0.5, crackle: 0.2, rough: 0.04, whine: 0.5, vol: 0.85 },
    blurb: 'F1 — 350 km/h, huge downforce & 5 g braking. Sepang only.',
  },
]
