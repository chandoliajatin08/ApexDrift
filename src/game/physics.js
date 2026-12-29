/* Vehicle dynamics: a planar two-axle ("bicycle") model with
   - Pacejka-style tires, a friction circle per axle, tire load sensitivity
   - longitudinal + lateral weight transfer, aero drag and downforce
   - an engine torque curve, gearbox with ratios/final drive, clutch slip,
     rev limiter, engine braking, auto/manual shifting with torque cut
   Pure JS, no three.js — Car.jsx calls stepVehicle() once per frame and
   scripts/physics-check.mjs runs it headless.

   Frame: x forward, y toward positive yaw (the game's `vr`), r = d(heading)/dt.
   The game stores vx in g.vf and vy in g.vr, so everything else (walls,
   position integration, drift scoring) keeps working unchanged. */

export const GRAV = 9.81
const RHO = 1.225
const TAU = Math.PI * 2
const H = 1 / 240 // fixed sub-step: tire forces are stiff at low speed

const DEFAULTS = {
  wheelR: 0.35, track: 1.65, cgH: 0.45, wf: 0.45,
  crr: 0.012, eta: 0.88, idle: 1000, fall: 0.25, launch: 3500,
  shiftTime: 0.15, rev: 3.2, engBrake: 0.12,
  mu: 1.15, clA: 0.3, brakeG: 1.4, brakeBias: 0.62,
  drive: 'rwd', rearSplit: 1, lock: 0.6, steerSlip: 0.12,
  B: 14, C: 1.4, // lateral tire shape: peak slip angle ≈ 8.5°, slides at ~80% of peak
  rearGrip: 1.15, rearB: 1.2, // wider, stiffer rear tires — the stable-understeer setup real cars use
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

/* fill defaults and derive what the spec implies: final drive puts the rev
   limiter in top gear at 105% of topKmh, and CdA is solved so that drag equals
   the engine's power at topKmh — the top speed comes out of the physics. */
export function prepare(spec) {
  if (spec._p) return spec._p
  const p = { ...DEFAULTS, ...spec }
  p.L = p.wb
  p.aeroF ??= p.wf - 0.06 // aero balance a touch rearward of the weight: stable at speed
  p.a = p.L * (1 - p.wf) // CG → front axle
  p.b = p.L * p.wf       // CG → rear axle
  p.Iz = p.m * p.a * p.b
  p.W = p.m * GRAV
  p.Fnom = p.W / 4
  if (p.drive === 'rwd') p.rearSplit = 1
  const vTop = p.topKmh / 3.6
  const top = p.gears[p.gears.length - 1]
  p.final = (p.redline * TAU / 60) * p.wheelR / (1.05 * vTop * top)
  const rpmTop = p.redline / 1.05
  const P = torqueAt(p, rpmTop) * rpmTop * TAU / 60 * p.eta
  const q = 0.5 * RHO * vTop * vTop
  p.cdA = (P - p.crr * (p.W + q * p.clA) * vTop) / (q * vTop)
  p.peakKw = Math.round(maxPower(p) / 1000)
  Object.defineProperty(spec, '_p', { value: p, enumerable: false })
  return p
}

export function torqueAt(p, rpm) {
  if (rpm <= p.peakRpm) return p.torque * (0.55 + 0.45 * clamp((rpm - p.idle) / (p.peakRpm - p.idle), 0, 1))
  return p.torque * (1 - p.fall * clamp((rpm - p.peakRpm) / (p.redline - p.peakRpm), 0, 1))
}
function maxPower(p) {
  let best = 0
  for (let r = p.idle; r <= p.redline; r += 50) best = Math.max(best, torqueAt(p, r) * r * TAU / 60)
  return best
}

export function newDrivetrain(spec) {
  const p = prepare(spec)
  return {
    r: 0, delta: 0, gear: 1, rpm: p.idle, shift: 0, auto: true, tc: true,
    ax: 0, ay: 0, spin: 0, slideR: 0, fzF: p.W * p.wf, fzR: p.W * (1 - p.wf),
  }
}

/* grip of one axle (N) with lateral load transfer dFz across its two tires:
   per-tire μ falls with load (exponent −0.15), so transfer costs total grip */
function axleGrip(Fz, dFz, mu, Fnom) {
  const l = clamp(Fz / 2 + dFz, 0, Fz), rr = Fz - l
  const t = (f) => (f > 1 ? mu * f * Math.pow(f / Fnom, -0.15) : 0)
  return t(l) + t(rr)
}

/* one tire axle: pure lateral force, then the friction circle with the
   longitudinal demand. Locked (handbrake) tires slide against their velocity. */
const out = { fx: 0, fy: 0, spin: 0 }
function tire(p, D, alpha, fxDemand, locked, ul, vl, B) {
  const fyPure = -D * Math.sin(p.C * Math.atan(B * alpha))
  const vt = Math.hypot(ul, vl)
  if (locked && vt > 0.5) {
    out.fx = -0.85 * D * ul / vt; out.fy = -0.85 * D * vl / vt; out.spin = 1
    return out
  }
  const k = D > 1 ? Math.abs(fxDemand) / D : 2
  if (k <= 1) {
    out.fx = fxDemand
    const cap = D * Math.sqrt(1 - k * k)
    out.fy = clamp(fyPure, -cap, cap); out.spin = 0
  } else {
    out.fx = Math.sign(fxDemand) * D * 0.9 // spinning / locked: sliding friction
    out.fy = fyPure * 0.3; out.spin = 1
  }
  return out
}

/* g: { vf, vr, car } — mutated. inp: { throttle, brake, steer, hand, nitro,
   up, down }. env: { surface (grip ×), offroad (bool), pitch (rad, + = nose down) } */
export function stepVehicle(g, inp, spec, env, dt) {
  const p = prepare(spec)
  const c = g.car
  const n = p.gears.length

  /* ---- gear selection (per frame) ---- */
  c.shift = Math.max(0, c.shift - dt)
  let drive = inp.throttle, brake = inp.brake
  if (c.gear === -1) { drive = inp.brake; brake = inp.throttle } // in R, S drives and W brakes
  if (c.gear > 0 && inp.brake && !inp.throttle && g.vf < 0.3) c.gear = -1
  else if (c.gear === -1 && inp.throttle && g.vf > -0.3) c.gear = 1
  if (c.gear > 0 && c.shift === 0) {
    const rpmIn = (gi) => g.vf / p.wheelR * 60 / TAU * p.gears[gi - 1] * p.final
    if (c.auto) {
      if (drive && c.rpm > p.redline * 0.96 && c.gear < n) { c.gear++; c.shift = p.shiftTime }
      else if (c.gear > 1 && c.rpm < p.redline * 0.5 && rpmIn(c.gear - 1) < p.redline * 0.85) {
        c.gear--; c.shift = p.shiftTime * 0.6
      }
    }
    if (inp.up && c.gear < n) { c.gear++; c.shift = p.shiftTime }
    // sequential box refuses a money-shift that would over-rev the engine
    if (inp.down && c.gear > 1 && rpmIn(c.gear - 1) < p.redline * 1.02) { c.gear--; c.shift = p.shiftTime * 0.6 }
  }
  const gr = c.gear === -1 ? -p.rev : p.gears[c.gear - 1]

  const steps = Math.max(1, Math.ceil(dt / H))
  const h = dt / steps
  const mu = p.mu * env.surface
  const crr = env.offroad ? 0.16 : p.crr
  const fzStaticF = p.W * p.wf, fzStaticR = p.W * (1 - p.wf)
  let spin = 0

  for (let s = 0; s < steps; s++) {
    const vx = g.vf, vy = g.vr, r = c.r
    const v2 = vx * vx + vy * vy, v = Math.sqrt(v2)

    /* ---- engine ---- */
    const wheelRpm = vx / p.wheelR * 60 / TAU
    let rpm = wheelRpm * gr * p.final
    const clutch = p.idle + drive * (p.launch - p.idle) // clutch slips until the wheels catch up
    if (rpm < clutch) rpm = clutch
    let T
    if (c.shift > 0) T = 0
    else if (drive) {
      T = torqueAt(p, rpm) * (inp.nitro ? 1.35 : 1) * clamp((p.redline - rpm) / 150, 0, 1)
      if (c.gear === -1 && vx < -11) T = 0
    } else T = -p.engBrake * p.torque * clamp((rpm - p.idle) / (p.redline - p.idle), 0, 1)
    const fDrive = T * gr * p.final * p.eta / p.wheelR
    c.rpm = Math.min(rpm * (1 + 0.12 * c.spin), p.redline * 1.01)

    /* ---- loads: static + aero + longitudinal/lateral transfer ---- */
    const q = 0.5 * RHO * v2
    const down = q * p.clA
    const dLong = p.m * c.ax * p.cgH / p.L
    const fzF = Math.max(0.05 * p.W, fzStaticF + down * p.aeroF - dLong)
    const fzR = Math.max(0.05 * p.W, fzStaticR + down * (1 - p.aeroF) + dLong)
    const dLat = p.m * c.ay * p.cgH / p.track
    const Df = axleGrip(fzF, dLat * 0.55, mu, p.Fnom)
    const Dr = axleGrip(fzR, dLat * 0.45, mu * p.rearGrip, p.Fnom)
    c.fzF = fzF; c.fzR = fzR

    /* ---- steering: like a driver on a wheel, full input asks for the front
       tire's peak slip (geometric angle for the grip-limited radius + ~7°)
       rather than full lock at speed; counter-steer may always reach the
       body slip angle so slides can be caught ---- */
    const beta = Math.atan2(vy, Math.max(Math.abs(vx), 1))
    const grip = Math.min(p.lock, p.L * mu * (p.W + down) / p.m / Math.max(v2, 1) + p.steerSlip)
    const counter = Math.min(p.lock, Math.abs(beta) + 0.08)
    const lim = Math.sign(inp.steer) === Math.sign(beta) ? Math.max(grip, counter) : grip
    const delta = clamp(inp.steer * p.lock, -lim, lim)
    c.delta = delta
    const sd = Math.sin(delta), cd = Math.cos(delta)

    /* ---- slip angles from tire contact-patch velocities ---- */
    const vyF = vy + p.a * r
    const ulF = vx * cd + vyF * sd, vlF = -vx * sd + vyF * cd
    const alphaF = Math.atan2(vlF, Math.max(Math.abs(ulF), 0.5))
    const vyR = vy - p.b * r
    const alphaR = Math.atan2(vyR, Math.max(Math.abs(vx), 0.5))

    /* ---- longitudinal demand per axle: drive split, brakes with ABS ---- */
    const sgn = vx >= 0 ? 1 : -1
    const fBrake = brake ? p.brakeG * p.W : 0
    let dF = fDrive * (1 - p.rearSplit), dR = fDrive * p.rearSplit
    if (fBrake && Math.abs(vx) > 0.05) {
      dF -= sgn * Math.min(fBrake * p.brakeBias, 0.92 * Df)
      dR -= sgn * Math.min(fBrake * (1 - p.brakeBias), 0.92 * Dr)
    }
    // traction control: keep the drive inside the friction circle — off in a
    // deliberate slide (handbrake, or body slip > 7°) so drifts can be held
    if (c.tc && !inp.hand && Math.abs(beta) < 0.12 && drive) {
      const fyR = Dr * Math.sin(p.C * Math.atan(p.B * p.rearB * Math.abs(alphaR)))
      const room = Math.sqrt(Math.max(0, Dr * Dr - fyR * fyR)) * 0.97
      if (Math.abs(dR) > room) dR = Math.sign(dR) * room
      const fyF = Df * Math.sin(p.C * Math.atan(p.B * Math.abs(alphaF)))
      const roomF = Math.sqrt(Math.max(0, Df * Df - fyF * fyF)) * 0.97
      if (dF * sgn > 0 && Math.abs(dF) > roomF) dF = Math.sign(dF) * roomF
    }

    const f = tire(p, Df, alphaF, dF, false, ulF, vlF, p.B)
    const fxF = f.fx, fyF = f.fy, spinF = f.spin
    const rr = tire(p, Dr, alphaR, dR, inp.hand && Math.abs(vx) > 1, vx, vyR, p.B * p.rearB)
    const fxR = rr.fx, fyR = rr.fy
    spin = Math.max(spin, p.rearSplit > 0.5 ? rr.spin : Math.max(rr.spin, spinF))

    /* ---- body forces ---- */
    const dragK = 0.5 * RHO * p.cdA * v
    const roll = crr * (p.W + down) * Math.min(1, Math.abs(vx)) * sgn
    const Fx = fxF * cd - fyF * sd + fxR - dragK * vx - roll + p.W * Math.sin(env.pitch || 0)
    const Fy = fxF * sd + fyF * cd + fyR - dragK * vy
    const Mz = p.a * (fxF * sd + fyF * cd) - p.b * fyR

    let nvx = vx + (Fx / p.m + r * vy) * h
    let nvy = vy + (Fy / p.m - r * vx) * h
    let nr = r + (Mz / p.Iz) * h
    // brakes stop the car, they don't reverse it
    if (fBrake && Math.sign(nvx) !== Math.sign(vx) && vx !== 0) nvx = 0

    /* low speed: the tire model is singular, blend to kinematic steering */
    const sp = Math.abs(nvx)
    if (sp < 3) {
      const w = sp / 3
      nr = nr * w + (nvx * Math.tan(delta) / p.L) * (1 - w)
      nvy *= 1 - (1 - w) * Math.min(1, 12 * h)
    }
    g.vf = nvx; g.vr = nvy; c.r = nr

    // suspension lag ~0.1 s on the load transfer
    const k = Math.min(1, h / 0.1)
    c.ax += (Fx / p.m - c.ax) * k
    c.ay += (Fy / p.m - c.ay) * k
  }
  c.spin = spin
  c.slideR = Math.atan2(g.vr - p.b * c.r, Math.max(Math.abs(g.vf), 0.5))
  return c.r * dt // heading change this frame
}
