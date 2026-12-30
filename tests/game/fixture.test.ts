import { describe, it, expect } from 'vitest';
import { createCity } from '../../src/app/city';
import { createLive } from '../../src/app/live';
import { createPowerController } from '../../src/app/power';
import { createHealthController } from '../../src/app/health';
import { createSimTick, SIM_TICK_MS } from '../../src/app/loop';
import { hashWorld } from '../../src/engine/fabric';
import { learningLift, learningNear, stepLearning } from '../../src/live/school';
import fixture from './fixtures/hash120.json';

// The world-hash golden the headless game (src/game) is held to: recorded from the composition src/main.ts built
// by hand at release 1.4.0 — the city, the live layer, the grid, neighbourhood health and the fixed-tick body —
// before any of it moved. This test keeps that reference path honest; tests/game/core.test.ts holds createGame to
// the same numbers. NEVER re-pin these: a moved hash is a changed rule.

function referenceRun(seed: string): { start: string; after: string } {
  const { world, tech, sim: deps } = createCity({ seed, size: { width: fixture.size, height: fixture.size }, save: null });
  const live = createLive({ seed, map: world.map, parcels: world.parcels, caps: {}, saved: null, practices: () => tech.effects(), hour: () => 6, now: () => 0 });
  const power = createPowerController({ map: world.map, parcels: world.parcels, publish: () => {}, practices: () => tech.effects(), nowSec: () => 0 });
  const health = createHealthController({
    map: world.map,
    parcels: world.parcels,
    civic: deps.civic,
    partition: () => deps.partition,
    occupancyAt: (t) => live.state.occupancy.get(t),
    coverage: () => live.state.coverage,
    foodAccess: () => live.state.foodAccess,
    jobsLiftAt: (x, y) => learningLift(learningNear(live.state, world.map, x, y)),
    stepLearning: () => stepLearning(live.state, world.map),
  });
  const start = hashWorld(world);
  const sim = createSimTick({ sim: deps, startTick: 0, power, live, overlays: { onSimTick: () => {} }, health, pulse: { tick: () => {} }, restore: () => ({ refresh: () => {} }), markDirty: () => {} });
  for (let i = 0; i < fixture.ticks; i++) sim.advance(SIM_TICK_MS);
  return { start, after: hashWorld(world) };
}

describe('the 120-tick world-hash fixture (release 1.4.0 composition)', () => {
  for (const [seed, want] of Object.entries(fixture.seeds)) {
    it(`${seed}: the hand-wired path still lands on the recorded hash`, () => {
      expect(referenceRun(seed)).toEqual(want);
    });
  }
  it('is non-vacuous: 120 ticks move every seed', () => {
    for (const want of Object.values(fixture.seeds)) expect(want.after).not.toBe(want.start);
  });
});
