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
import { captureGame, saveDigest, type SaveV1 } from '../../src/save/snapshot';
import { applyTool, toolDef, FUNDS_PER_COST, type ApplyResult, type ToolId } from '../../src/tools/tools';
import { historyPct, scaleCost, scaleFunds, type CityMode } from '../../src/engine/mode';
import { isRepairTool } from '../../src/ui/repairTools';
import type { LiveEvent } from '../../src/live/types';

/** Wall seconds → in-game seconds with no opening offset (gameSec at offset 0). */
const sec = (ms: number): number => ms / 1000;

export function referenceGame(seed: string, size: number, save: SaveV1 | null = null, newMode?: CityMode) {
  let nowMs = 0;
  /** How often each moved-for-ownership rule ran (test-side probes; production carries none). */
  const ran = { power: 0, built: 0, granted: 0, displaced: 0, jobsLift: [] as number[] };
  const city = createCity({ seed, size: { width: size, height: size }, save, mode: newMode });
  const { world, tech, civic, mode, sim: deps } = city;
  const time = { secAt: sec, now: () => nowMs }; // what main's default gameSec read, at offset 0
  const live = createLive({
    seed,
    map: world.map,
    parcels: world.parcels,
    caps: {},
    saved: save?.live ?? null,
    legacyDisplaced: save?.econ.state.displaced ?? 0,
    historyPct: historyPct(mode), // main.ts:137 — the difficulty's history
    practices: () => tech.effects(),
    hour: () => gameClock(sec(nowMs)).hour,
    now: () => nowMs,
  });
  const power = createPowerController({ map: world.map, parcels: world.parcels, publish: () => void ran.power++, practices: () => tech.effects(), storage: new Map(save?.power?.storage ?? []), time });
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
      const lift = w > 0 ? sum / w : 1;
      ran.jobsLift.push(lift);
      return lift;
    },
    initial: save?.econ ?? null,
    voiceAt: (t) => neighborhoodVoice(civic, deps.partition, t),
    displace: (amount, protectionAt) => {
      ran.displaced += amount;
      return displaceFromHomes(live.state, world.map, amount, protectionAt);
    },
    autosave: () => {},
    built: () => {
      ran.built++;
      power.recompute();
      live.recomputePlantEmitters();
    },
    ui: { practiceGranted: () => (ran.granted++, void power.recompute()), hourRefreshed: () => {}, pulse: () => {} },
    time,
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
  const sim = createSimTick({ sim: deps, startTick: save?.tick ?? 0, power, live, overlays: { onSimTick: () => {} }, health, pulse: { tick: () => {} }, restore: () => ({ refresh: () => {} }), markDirty: () => {} });
  let last = 0;
  const capture = () =>
    captureGame({ seed, world, tech, civic, econ: economy.run(), live: live.state, power: { storage: power.grid().storage }, tick: sim.tick(), camera: { x: 0, y: 0, zoom: 1 }, mode });
  /** main's tool path (app/tools.ts applyAt + main.ts's placed/siteLaid/repaired), less the feedback. */
  const tool = (id: ToolId, tx: number, ty: number): ApplyResult => {
    const base = toolDef(id)!;
    const def = mode.difficulty === 'standard' ? base : { ...base, cost: scaleCost(base.cost, mode), funds: scaleFunds(base.funds ?? base.cost * FUNDS_PER_COST, mode) };
    const r = applyTool(world, tech, def, tx, ty, economy.wallet);
    if (def.id === 'inspect' || !r.ok) return r;
    if (r.site) economy.startBuild(r.site);
    power.recompute();
    live.recomputePlantEmitters();
    if (isRepairTool(def)) deps.civic.recordRepair(deps.partition.tileToNeighborhood[world.map.idx(tx, ty)] ?? 0, sim.tick());
    return r;
  };
  return {
    world,
    tech,
    civic,
    live,
    economy,
    partition: () => deps.partition,
    ran,
    applyTool: tool,
    /** One economy hour, as the hour clock would run it. */
    runHour: () => economy.runHour(),
    /** A live event, as the live layer would push it (drained by the next frame). */
    pushEvent: (e: LiveEvent) => live.state.events!.push(e),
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
    capture,
    hashes: () => ({ world: hashWorld(world), save: saveDigest(capture()) }),
  };
}

/** The frame driver both sides use: 30 Hz frames from t = 1/30 s for `seconds` of wall time. */
export function frameTimes(seconds: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= seconds * 30; k++) out.push((k * 1000) / 30);
  return out;
}
