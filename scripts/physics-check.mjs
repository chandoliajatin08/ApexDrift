/* Headless check of game/physics.js: top speed, 0-100, braking, cornering,
   shifting and handbrake rotation for every car. Run: npm run check:physics */
import assert from 'node:assert/strict'
import { CARS } from '../src/game/cars.js'
import { stepVehicle, newDrivetrain, prepare } from '../src/game/physics.js'

const DT = 1 / 60
const env = { surface: 1, offroad: false, pitch: 0 }
const mk = (spec) => ({ vf: 0, vr: 0, heading: 0, car: newDrivetrain(spec) })
const run = (g, spec, inp, secs, stop) => {
  for (let t = 0; t < secs; t += DT) {
    g.heading += stepVehicle(g, { throttle: 0, brake: 0, steer: 0, hand: 0, nitro: false, ...inp }, spec, env, DT)
    if (stop && stop(g, t)) return t
  }
  return secs
}

const rows = []
for (const spec of CARS) {
  const p = prepare(spec)
  // 0-100 and top speed
  let g = mk(spec)
  const t100 = run(g, spec, { throttle: 1 }, 30, (g) => g.vf >= 100 / 3.6)
  const t200 = run(g, spec, { throttle: 1 }, 60, (g) => g.vf >= 200 / 3.6) + t100
  run(g, spec, { throttle: 1 }, 120)
  const top = g.vf * 3.6
  const gear = g.car.gear
  assert.ok(Math.abs(top - spec.topKmh) / spec.topKmh < 0.03, `${spec.id} top ${top.toFixed(0)} vs ${spec.topKmh}`)
  assert.equal(gear, p.gears.length, `${spec.id} should be in top gear at vmax`)
  assert.ok(g.car.rpm <= p.redline * 1.01, `${spec.id} over-revved`)
  // braking 100 → 0
  g = mk(spec); g.vf = 100 / 3.6; g.car.gear = 3
  let dist = 0
  run(g, spec, { brake: 1 }, 10, (g) => { dist += g.vf * DT; return g.vf <= 0.01 })
  // steady cornering at 100 km/h: hold full steer at constant speed-ish
  g = mk(spec); g.vf = 100 / 3.6; g.car.gear = 4
  let maxAy = 0
  run(g, spec, { steer: 1, throttle: 1 }, 3, (g) => { maxAy = Math.max(maxAy, Math.abs(g.vf * g.car.r)); g.vf = Math.min(g.vf, 100 / 3.6) })
  const stableSlip = Math.abs(Math.atan2(g.vr, g.vf)) * 57.3
  assert.ok(maxAy / 9.81 > 0.8 && maxAy / 9.81 < 2.5, `${spec.id} lateral g ${maxAy / 9.81}`)
  assert.ok(stableSlip < 15, `${spec.id} spun at 100 km/h full lock (slip ${stableSlip.toFixed(1)}°)`)
  // lift-off at the limit: may slide (lift-off oversteer) but must not spin
  g = mk(spec); g.vf = 100 / 3.6; g.car.gear = 4
  let liftSlip = 0
  run(g, spec, { steer: 1 }, 3, (g) => { liftSlip = Math.max(liftSlip, Math.abs(Math.atan2(g.vr, Math.abs(g.vf))) * 57.3) })
  assert.ok(liftSlip < 25, `${spec.id} spun on lift-off (slip ${liftSlip.toFixed(1)}°)`)
  // traction control off, RWD, 2nd gear full throttle + steer: the tail should step out
  g = mk(spec); g.vf = 15; g.car.gear = 1; g.car.tc = false; g.car.auto = false
  let powerSlip = 0
  run(g, spec, { steer: 1, throttle: 1 }, 2, (g) => { powerSlip = Math.max(powerSlip, Math.abs(Math.atan2(g.vr, Math.abs(g.vf))) * 57.3) })
  // handbrake turn at 90 km/h should rotate the car into a slide
  g = mk(spec); g.vf = 25; g.car.gear = 3
  let maxSlip = 0
  run(g, spec, { steer: 1, hand: 1 }, 0.8, (g) => { maxSlip = Math.max(maxSlip, Math.abs(Math.atan2(g.vr, Math.abs(g.vf))) * 57.3) })
  assert.ok(maxSlip > 12, `${spec.id} handbrake slip only ${maxSlip.toFixed(1)}°`)
  // reverse engages and is capped
  g = mk(spec)
  run(g, spec, { brake: 1 }, 6)
  assert.equal(g.car.gear, -1); assert.ok(g.vf < -5 && g.vf > -13, `${spec.id} reverse ${g.vf}`)

  rows.push({
    car: spec.id, kW: p.peakKw, kg: p.m, final: +p.final.toFixed(2), CdA: +p.cdA.toFixed(2), ClA: p.clA,
    '0-100 s': +t100.toFixed(2), '0-200 s': +t200.toFixed(1), 'top km/h': Math.round(top),
    'brake 100-0 m': +dist.toFixed(1), 'peak lat g @100': +(maxAy / 9.81).toFixed(2), 'hb slip°': Math.round(maxSlip), 'lift slip°': Math.round(liftSlip), 'TC-off slip°': Math.round(powerSlip),
  })
}
console.table(rows)
console.log('physics check passed')
