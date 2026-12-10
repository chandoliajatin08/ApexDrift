/* ---------- selectable cars ---------- */
/* Real-world-ish specs consumed by game/physics.js. Final drive and drag area
   are DERIVED there from topKmh + the torque curve, so top speed is physical.
   m kg · wb wheelbase m · wf front weight share · cgH CG height m ·
   torque Nm @ peakRpm · redline rpm · gears ratios · drive rwd|awd (rearSplit) ·
   mu tire grip · clA downforce area m² · lock max wheel angle rad ·
   steerV speed (m/s) at which steering lock halves · shiftTime s */
export const CARS = [
  {
    id: 'lambo', name: 'Lambo Terzo', trim: 'Grigio Telesto',
    color: 0x2c2f33, topKmh: 340,
    m: 1575, wb: 2.70, wf: 0.43, cgH: 0.44,
    torque: 720, peakRpm: 6750, redline: 8500, idle: 1000,
    gears: [3.91, 2.44, 1.81, 1.46, 1.21, 1.0, 0.84],
    drive: 'awd', rearSplit: 0.7, mu: 1.15, clA: 0.45, shiftTime: 0.11,
    blurb: 'V12 AWD — balanced grip, easy to drift',
  },
  {
    id: 'mclaren', name: 'McLaren P1', trim: 'Papaya Orange',
    color: 0xff8000, topKmh: 350,
    m: 1490, wb: 2.67, wf: 0.42, cgH: 0.42,
    torque: 900, peakRpm: 4000, redline: 8500, idle: 1000, fall: 0.2,
    gears: [3.98, 2.61, 1.91, 1.48, 1.16, 0.91, 0.69],
    drive: 'rwd', mu: 1.2, clA: 0.9, shiftTime: 0.1,
    blurb: 'Hybrid RWD — savage exits, mind the throttle',
  },
  {
    id: 'bugatti', name: 'Bugatti Veyron', trim: 'Bleu Royal',
    color: 0x0a1a4f, topKmh: 407,
    m: 1888, wb: 2.71, wf: 0.45, cgH: 0.46,
    torque: 1250, peakRpm: 3500, redline: 6400, idle: 900, fall: 0.15, launch: 2800,
    gears: [3.13, 2.13, 1.57, 1.21, 0.94, 0.75, 0.61],
    drive: 'awd', rearSplit: 0.6, mu: 1.15, clA: 0.3, shiftTime: 0.15,
    blurb: '1001 hp W16 — monster speed, brake early!',
  },
  {
    id: 'mercedes', name: 'Mercedes Biome', trim: 'Silver Arrow',
    color: 0xc7ccd1, topKmh: 350,
    m: 1050, wb: 2.65, wf: 0.45, cgH: 0.38,
    torque: 650, peakRpm: 6000, redline: 9000, idle: 1000,
    gears: [3.6, 2.5, 1.9, 1.52, 1.25, 1.06, 0.92, 0.8],
    drive: 'rwd', mu: 1.25, clA: 0.8, shiftTime: 0.09,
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
    blurb: 'F1 — 350 km/h, huge downforce & 5 g braking. Sepang only.',
  },
]
