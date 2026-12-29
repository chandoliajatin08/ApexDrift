# Apex Drift GT

Start sixth on the grid and race five computer-controlled drivers over three laps. Take the flyover at Riverside or follow the elevation changes at Sepang. Switch to manual gears, turn off traction control and try to hold a slide through a corner.

[Play in your browser](https://apex-drift-00.vercel.app/) · [Low graphics mode](https://apex-drift-00.vercel.app/?q=low) · [Run locally](#run-locally) · [Physics checks](#physics-checks)

[![Chasing five rivals towards the first turn at Riverside, with the lap timer, speedometer and minimap visible](docs/riverside.webp)](https://apex-drift-00.vercel.app/)

## First race

Choose **Riverside Circuit** or **Sepang International**, then pick a car. Hold **W** as the countdown ends. Take the checkpoints in order for a lap to count. The seven intermediate gates and finish line divide each lap into eight sections.

| Action | Keyboard |
| --- | --- |
| Accelerate / brake or reverse | W / S or ↑ / ↓ |
| Steer | A / D or ← / → |
| Handbrake / nitro while accelerating | Space / N |
| Switch automatic and manual transmission | G |
| Shift up / down | E / Q |
| Toggle traction control | T |
| Reset to the track | R |
| Camera / graphics / mute | C / V / M |

Riverside has an alternate route through a tunnel. Sepang uses a 3D track model with a separate racing line and wall data. If you get stuck, press **R** to return to the road.

## Run locally

Use Node.js 24, npm and a desktop browser with WebGL 2 enabled. A window at least 1,200 pixels wide fits the full car selector.

```sh
git clone https://github.com/chandoliajatin08/ApexDrift.git
cd ApexDrift
npm ci
npm run dev
```

Open the address Vite prints, normally [localhost:5173](http://localhost:5173/). The first load includes car models, textures and the circuit. On slower hardware, start with [low graphics](http://localhost:5173/?q=low). The optional cloud texture on Sepang loads from a CDN. If it is unavailable, the track can still render with a clear sky.

## Physics checks

```sh
npm run check:physics
node scripts/race-check.mjs
npm run build
npm run preview
```

The [physics script](scripts/physics-check.mjs) runs all five cars without a browser. It checks top speed against each car’s specification, gear selection, cornering stability, handbrake rotation and reverse speed. The table also reports acceleration and braking distances.

The [race check](scripts/race-check.mjs) simulates both grids without rendering. It tests checkpoint order, checks that all five opponents finish three laps with finite positions and speeds, and verifies the reset.

For a gameplay check, start a race on each circuit. After **GO**, check that the speedometer rises, all five rivals move and the minimap updates. Brake, then reset the car with **R**. This catches rendering and race-state problems that the physics script cannot see.

## Inside the game

| Source | Responsibility |
| --- | --- |
| [Car specifications](src/game/cars.js) and [physics](src/game/physics.js) | Turn per-car tyre, engine and gearbox settings into motion. |
| [Race logic](src/game/race.js) | Place the starting grid, advance opponents, check gates and calculate positions. |
| [Car controller](src/components/Car.jsx) | Connect keyboard input, road contacts, camera and lap timing to the simulation. |
| [Riverside](src/components/Track.jsx) and [Sepang](src/components/SepangWorld.jsx) | Render one world at a time with React Three Fiber and Three.js. |
| [HUD](src/components/HUD.jsx) | Show the map picker, countdown, sector times, position and finish order. |

Vite copies [the game assets](public/assets) into the production build. Serve `dist/` from the site root so paths beginning with `/assets/` resolve.
