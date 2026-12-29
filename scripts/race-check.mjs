/* Run from the repository root with node scripts/race-check.mjs.
 * Use Vite's module loader to share the game's live track bindings.
 * No browser, rendering context or listening HTTP server is required.
 */
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
})

try {
  const state = await server.ssrLoadModule('/src/game/state.js')
  const race = await server.ssrLoadModule('/src/game/race.js')
  const { game, MAPS, RACE_LAPS } = state
  const { RIVAL_COUNT, CP_COUNT } = race
  const hz = 60

  for (const { id, name } of MAPS) {
    state.setActiveMap(id)
    race.setupRace()
    assert.equal(game.map, id)
    assert.equal(game.rivals.length, RIVAL_COUNT)
    assert.equal(race.playerPosition(), RIVAL_COUNT + 1)
    assert.equal(race.standings().length, RIVAL_COUNT + 1)

    const grid = game.rivals.map((rival) => rival.d)
    race.stepRivals(1 / hz)
    assert.deepEqual(game.rivals.map((rival) => rival.d), grid, 'False start')

    // Passing the second gate first should not grant checkpoint credit.
    race.updateCheckpoint(game, race.cpIdx(2))
    assert.equal(game.cp, 0)
    for (let gate = 1; gate < CP_COUNT; gate++) {
      assert.equal(race.allCheckpoints(game), false)
      race.updateCheckpoint(game, race.cpIdx(gate))
      assert.equal(game.cp, gate)
    }
    assert.equal(race.allCheckpoints(game), true)

    game.started = game.raceOn = true
    game.raceStart = performance.now()
    // Bound the simulation so a frozen opponent fails instead of hanging CI.
    const maxSteps = 10 * 60 * hz
    for (let step = 0; step < maxSteps; step++) {
      race.stepRivals(1 / hz)
      for (const rival of game.rivals) {
        const pose = [rival.x, rival.y, rival.z, rival.d, rival.v, rival.heading]
        assert.ok(pose.every(Number.isFinite), `${name}: invalid pose for ${rival.name} on step ${step}`)
      }
      if (game.rivals.every((rival) => rival.finish != null)) break
    }
    for (const rival of game.rivals) {
      assert.ok(rival.finish != null && rival.d >= state.N * RACE_LAPS, `${name}: ${rival.name} did not finish`)
    }
    assert.equal(race.standings().at(-1).you, true, 'Stationary player should finish last')

    state.resetRace()
    assert.equal(game.cp, 0)
    assert.equal(game.lap, 1)
    assert.equal(game.started, false)
    console.log(`${name}: grid, checkpoints, ${RIVAL_COUNT} finishers and reset passed`)
  }
} finally {
  await server.close()
}
