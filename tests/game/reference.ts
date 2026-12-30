// The release-1.4.0 composition, wired by hand exactly as src/main.ts wired it before src/game existed: the city,
// the live layer, the grid, the economy, neighbourhood health, the fixed-tick body and the live event costs, with
// main's frame order (power hour → economy hour → sim ticks → live step → handleEvents). Everything visual is
// stubbed; the phase-B hourly closures (spills, crashes, crime, food, garbage, weather, flood, fire, community) are
// left out — they stay in main.ts through phase A and are fixtured separately before they move.
//
// This file is the reference the fixture (hash120.json) was recorded from. Do not "fix" it to match src/game:
// it is the thing src/game is held to.

import { createCity } from '../../src/app/city';
import { createLive } from '../../src/app/live';
import { createPowerController } from '../../src/app/power';
import { createHealthController } from '../../src/app/health';
import { createEconomyController } from '../../src/app/economy';
import { handleEvents } from '../../src/app/events';
import { createSimTick, SIM_TICK_MS } from '../../src/app/loop';
import { hashWorld } from '../../src/engine/fabric';
import { gameClock } from '../../src/ui/lighting';
import { learningLift, learningNear, stepLearning } from '../../src/live/school';
import { travelModes } from '../../src/live/stats';
import { displaceFromHomes } from '../../src/live/fields/occupancy';
import { neighborhoodVoice } from '../../src/civic/voice';
import { captureGame, saveDigest } from '../../src/save/snapshot';

/** Wall seconds → in-game seconds with no opening offset (gameSec at offset 0). */
const sec = (ms: number): number => ms / 1000;

export function referenceGame(seed: string, size: number) {
  let nowMs = 0;
  const city = createCity({ seed, size: { width: size, height: size }, save: null });
  const { world, tech, civic, mode, sim: deps } = city;
  const live = createLive({
    seed,
    map: world.map,
    parcels: world.parcels,
    caps: {},
    saved: null,
    practices: () => tech.effects(),
    hour: () => gameClock(sec(nowMs)).hour,
    now: () => nowMs,
  });
  const power = createPowerController({ map: world.map, parcels: world.parcels, publish: () => {}, practices: () => tech.effects(), nowSec: () => sec(nowMs), secAt: sec });
  const economy = createEconomyController({
    sandbox: mode.sandbox,
    map: world.map,
    parcels: world.parcels,
    tech,
    civic,
    sim: deps,
    live: live.state,
    powerGrid: power.grid,
    modes: () => travelModes(live.state),
    jobsLift: () => {
      let w = 0;
      let sum = 0;
      for (const h of live.state.households ?? []) {
        const occ = live.state.occupancy.get(world.map.idx(h.x, h.y)) ?? 0;
        w += occ;
        sum += occ * learningLift(learningNear(live.state, world.map, h.x, h.y));
      }
      return w > 0 ? sum / w : 1;
    },
    initial: null,
    voiceAt: (t) => neighborhoodVoice(civic, deps.partition, t),
    displace: (amount, protectionAt) => displaceFromHomes(live.state, world.map, amount, protectionAt),
    autosave: () => {},
    built: () => {
      power.recompute();
      live.recomputePlantEmitters();
    },
    ui: { practiceGranted: () => void power.recompute(), hourRefreshed: () => {}, pulse: () => {} },
    nowSec: () => sec(nowMs),
    secAt: sec,
  });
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
  health.recompute();
  live.state.events = []; // createEventsController starts the collection
  const sim = createSimTick({ sim: deps, startTick: 0, power, live, overlays: { onSimTick: () => {} }, health, pulse: { tick: () => {} }, restore: () => ({ refresh: () => {} }), markDirty: () => {} });
  let last = 0;
  const capture = () =>
    captureGame({ seed, world, tech, civic, econ: economy.run(), live: live.state, power: { storage: power.grid().storage }, tick: sim.tick(), camera: { x: 0, y: 0, zoom: 1 }, mode });
  return {
    world,
    /** n fixed ticks, nothing else (the sim alone). */
    stepSim(n: number) {
      for (let i = 0; i < n; i++) sim.advance(SIM_TICK_MS);
    },
    /** One rAF frame at wall time `now`, life on (main's frame order). */
    frame(now: number) {
      nowMs = now;
      power.maybeResolveHour(now);
      economy.advance(now);
      sim.advance(now - last);
      last = now;
      live.step(now);
      const events = live.state.events!.splice(0);
      if (events.length > 0) handleEvents(events, { map: world.map, live: live.state, civic, partition: () => deps.partition, mourn: (n) => economy.mourn(n), news: () => {} });
    },
    hashes: () => ({ world: hashWorld(world), save: saveDigest(capture()) }),
  };
}

/** The frame driver both sides use: 30 Hz frames from t = 1/30 s for `seconds` of wall time. */
export function frameTimes(seconds: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= seconds * 30; k++) out.push((k * 1000) / 30);
  return out;
}
