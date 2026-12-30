// The headless game (headless-sim-bundle.md): the one composition of the game's RULES — the city, the live layer,
// the power grid, the economy, neighbourhood health, the fixed sim tick, the live events' costs and the tool path —
// with no view, input, panels, audio or storage. The browser (src/main.ts) and the headless bundle (src/headless)
// both run it, so there is one rule set.
//
// The boundary is drawn by STATE OWNERSHIP: anything that writes sim, economy, civic or live state happens in here.
// What crosses out is only notification — GameEvents the host drains (news, a base to rebuild, the grid re-solved,
// a sim tick's cadences, a practice granted, an hour landed, autosave, the raw live events for the CCTV feed).
//
// Clock injection: wall time is always passed in (advance(nowMs)); the game's clock (./clock.ts) owns the in-game
// offset. Nothing here reads a timer — a bare JSContext has none.

import { createCity, type City } from '../app/city';
import { createLive, type LiveLayer } from '../app/live';
import { createPowerController, type PowerController } from '../app/power';
import { createEconomyController, type EconomyController } from '../app/economy';
import { createHealthController, type HealthController } from '../app/health';
import type { LiveCaps } from '../live/caps';
import type { LiveEvent } from '../live/types';
import { learningLift, learningNear, stepLearning } from '../live/school';
import { travelModes } from '../live/stats';
import { displaceFromHomes } from '../live/fields/occupancy';
import { neighborhoodVoice } from '../civic/voice';
import { historyPct, type CityMode } from '../engine/mode';
import { ZoneType, zoneTypeOf } from '../engine/zone';
import { createRng } from '../engine/rng';
import { cityName } from '../engine/names';
import { captureGame, type SaveV1 } from '../save/snapshot';
import { applyTool, pricedTool, toolDef, type ApplyResult, type ToolId } from '../tools/tools';
import { isRepairTool } from '../ui/repairTools';
import { createGameClock, type GameClock, type GameTime } from './clock';
import { createSimTick, SIM_TICK_MS } from './simTick';
import { handleEvents } from './liveCosts';

/** What the game tells its host. Notifications only — every state change already happened inside the game. */
export type GameEvent =
  | { kind: 'news'; text: string }
  /** The built layer or a baked mark changed: rebuild the cached base. Coalesced: at most one per drain. */
  | { kind: 'dirty' }
  /** The grid was re-solved: re-publish `game.power.grid().poweredAnchors`. */
  | { kind: 'power' }
  /** A sim tick ran an ecology and/or civic cadence (overlays re-derive; on civic the pulse and Restoration refresh). */
  | { kind: 'simTick'; eco: boolean; civic: boolean }
  | { kind: 'practiceGranted'; id: string }
  /** An economy hour landed (`relief`: the relief grant arrived this hour). */
  | { kind: 'hour'; relief: boolean }
  /** The pulse line's economy readout moved. */
  | { kind: 'pulse' }
  /** Every AUTOSAVE_HOURS in-game hours. */
  | { kind: 'autosave' }
  /** A live event (death, arrest, fire…) after its costs ran — for the CCTV feed. */
  | { kind: 'live'; event: LiveEvent };

/** Every GameEvent kind, in a stable order (the bridge contract publishes it). */
export const GAME_EVENT_KINDS = ['news', 'dirty', 'power', 'simTick', 'practiceGranted', 'hour', 'pulse', 'autosave', 'live'] as const satisfies readonly GameEvent['kind'][];

/** When the game is born, on the host's wall clock — REQUIRED, one way: power, the economy and the opening's hour
 *  read it before the first advance, so a silent 0 would make a host's first advance (a big epoch) catch up hours. */
export type GameBirth =
  /** Tests and fixtures: the sim's first dt is measured from `startMs` (1.4.0's frame start). */
  | { startMs: number; bornAt?: never; wallNow?: () => number }
  /** A host with no wall clock to lend (the headless bundle): born at `bornAt`; every clock anchors on the first
   *  advance — no ticks, no live catch-up for the time before it. */
  | { startMs?: never; bornAt: number; wallNow?: never }
  /** A host with a wall clock (the web): born at wallNow(); the sim anchors on the first advance; the live layer
   *  restarts its clock from wallNow() (turned on, a tab back). */
  | { startMs?: never; bornAt?: never; wallNow: () => number };

export type GameDeps = GameBase & GameBirth;

interface GameBase {
  /** The asked-for seed (a save's own seed wins). */
  seed: string;
  /** The world size (a save's own size wins). */
  size: { width: number; height: number };
  save: SaveV1 | null;
  /** A new city's mode (a save's own wins). */
  mode?: CityMode;
  /** The live layer's perf ceilings. */
  caps: Partial<LiveCaps>;
  /** Start the in-game clock at this hour (a new city opens at night). Default: 06:00 at second 0. */
  startHour?: number;
  /** DEV: time each phase of an advance. */
  prof?: { phase<T>(name: string, fn: () => T): T };
}

export interface Game {
  readonly seed: string;
  /** The city's name (a save's own, else drawn from the seed). */
  readonly name: string;
  readonly city: City;
  readonly live: LiveLayer;
  readonly power: PowerController;
  readonly economy: EconomyController;
  readonly health: HealthController;
  readonly clock: GameClock;
  /** The latest sim tick fired (0 until the first). */
  readonly tick: number;
  /** How many sim ticks have run in this game (monotonic from 0 — unlike `tick`, which repeats a resumed tick). */
  readonly ticksRun: number;
  /** Moves whenever the map may have been written: a sim tick, a power solve, an economy hour, a successful tool. The
   *  live layer never writes the map (tested), so between moves the map — every layer the feed carries — is still. */
  readonly mapEpoch: number;
  /** The host wall time of the latest advance (or the birth time before the first) — cosmetic clocks read it. */
  readonly nowMs: number;
  /** Advance every clock to wall time `nowMs`: the power hour, the economy hour, the sim ticks, then — iff the life
   *  layer is on and `live` (the host is showing it) — the live step and its events' costs. */
  advance(nowMs: number, live?: boolean): void;
  /** Deterministic: exactly n sim ticks, no live step and no clock movement (tests, bench, hash checks). */
  stepSim(n: number): void;
  /** Apply a tool at the city's prices through the economy's wallet; a success re-solves the grid and the smog
   *  sources, starts a site's build, and credits a repair to its neighbourhood. */
  applyTool(id: ToolId, tx: number, ty: number): ApplyResult;
  /** The save (SaveV1, unchanged format). */
  capture(opts?: { camera?: { x: number; y: number; zoom: number }; savedAt?: number }): SaveV1;
  /** The events since the last drain. */
  drainEvents(): GameEvent[];
  /** True once after any sim tick ran since the last call (the dock re-syncs affordability per tick), then false. */
  takeChanged(): boolean;
}

/** How many homes (residential parcels) a seed's city starts with — the seed chooser's measure of a first city. */
export function cityHomes(seed: string, size: { width: number; height: number }, mode?: CityMode): number {
  const { parcels } = createCity({ seed, size, save: null, mode }).world;
  let homes = 0;
  for (const i of parcels.aliveIndices()) if (zoneTypeOf(parcels.kindAt(i)) === ZoneType.Residential) homes++;
  return homes;
}

export function createGame(deps: GameDeps): Game {
  const { save } = deps;
  // the wall time the game is born at: what power, the economy and the opening's hour read before the first advance
  let nowMs = deps.startMs ?? deps.bornAt ?? deps.wallNow!();
  const clock = createGameClock();
  if (deps.startHour !== undefined) clock.setHour(deps.startHour, nowMs);
  const time: GameTime = { secAt: clock.sec, now: () => nowMs };
  const run = <T>(name: string, fn: () => T): T => (deps.prof ? deps.prof.phase(name, fn) : fn());

  let mapEpoch = 0;
  let queue: GameEvent[] = [];
  let dirtyQueued = false;
  const emit = (e: GameEvent): void => {
    if (e.kind === 'dirty') {
      if (dirtyQueued) return;
      dirtyQueued = true;
    }
    queue.push(e);
  };
  const dirty = (): void => emit({ kind: 'dirty' });
  const news = (text: string): void => emit({ kind: 'news', text });

  const city = createCity({ seed: deps.seed, size: deps.size, save, mode: deps.mode });
  const { seed, world, tech, civic, mode, sim: simDeps } = city;
  const name = save?.name ?? cityName(createRng(seed).fork('city-name'));

  const live = createLive({
    seed,
    map: world.map,
    parcels: world.parcels,
    caps: deps.caps,
    saved: save?.live ?? null,
    legacyDisplaced: save?.econ.state.displaced ?? 0,
    practices: () => tech.effects(), // the tech tree's live coefficients (Walkable Streets…)
    hour: () => clock.hour(nowMs), // exposure deaths happen at night
    historyPct: historyPct(mode), // the difficulty's history: how many were displaced before the player came
    now: deps.wallNow ?? (() => nowMs),
  });
  const power = createPowerController({
    map: world.map,
    parcels: world.parcels,
    publish: () => {
      mapEpoch++;
      emit({ kind: 'power' });
    },
    practices: () => tech.effects(), // Sun and Wire, Renewable Energy, Local Grids
    storage: new Map(save?.power?.storage ?? []), // the energy nodes' batteries
    time,
  });
  const economy = createEconomyController({
    sandbox: mode.sandbox, // never short of money or effort
    map: world.map,
    parcels: world.parcels,
    tech,
    civic,
    sim: simDeps,
    live: live.state,
    powerGrid: power.grid,
    modes: () => travelModes(live.state), // how people get around, for the indicators
    // the city's schooling lift on its jobs, residents-weighted (live/school.ts)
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
    initial: save?.econ ?? null,
    // tenant organising protects homes; rent's displaced leave real homes into the unhoused (rehoming.md)
    voiceAt: (t) => neighborhoodVoice(civic, simDeps.partition, t),
    displace: (amount, protectionAt) => displaceFromHomes(live.state, world.map, amount, protectionAt),
    autosave: () => emit({ kind: 'autosave' }),
    // a construction site became its building: it may draw or make power, and the base must show it
    built: () => {
      power.recompute();
      live.recomputePlantEmitters();
      dirty();
    },
    ui: {
      practiceGranted: (id) => {
        if (power.recompute()) dirty(); // a power practice (Sun and Wire, Renewables, Local Grids) acts now
        news('A new practice takes root in the city');
        emit({ kind: 'practiceGranted', id });
      },
      hourRefreshed: (relief) => {
        mapEpoch++; // the hour may have raised a site (finishSite)
        if (relief) news('A relief grant arrives — with outside oversight');
        emit({ kind: 'hour', relief });
      },
      pulse: () => emit({ kind: 'pulse' }),
    },
    time,
  });

  // Neighbourhood health (interdependence §1): recomputed on the civic cadence; the events and overlays read it.
  const health = createHealthController({
    map: world.map,
    parcels: world.parcels,
    civic: simDeps.civic,
    partition: () => simDeps.partition,
    occupancyAt: (t) => live.state.occupancy.get(t),
    coverage: () => live.state.coverage,
    foodAccess: () => live.state.foodAccess,
    jobsLiftAt: (x, y) => learningLift(learningNear(live.state, world.map, x, y)),
    stepLearning: () => stepLearning(live.state, world.map),
  });
  health.recompute();

  live.state.events = []; // the live layer collects its events from here on
  {
    const u = Math.round(live.state.unhoused);
    if (u > 0) news(`${u} residents are without a home`); // the inherited crisis, from the first frame
  }

  // The fixed tick (a resumed game keeps its clock — repair rings are stamped in ticks).
  let ticksRun = 0;
  const sim = createSimTick({
    sim: simDeps,
    startTick: save?.tick ?? 0,
    power,
    live,
    health,
    overlays: {
      onSimTick: (r) => {
        ticksRun++;
        mapEpoch++;
        if (r.ecoTicked || r.civicTicked) emit({ kind: 'simTick', eco: r.ecoTicked, civic: r.civicTicked });
      },
    },
    pulse: { tick: () => {} }, // the host refreshes the pulse on a civic simTick event
    restore: () => ({ refresh: () => {} }), // likewise the Restoration window
    markDirty: dirty,
  });
  let lastSimMs: number | null = deps.startMs ?? null; // null: anchor on the first advance

  const drainLive = (): void => {
    const events = live.state.events!.splice(0);
    if (events.length === 0) return;
    handleEvents(events, { map: world.map, live: live.state, civic, partition: () => simDeps.partition, mourn: (n) => economy.mourn(n), news });
    for (const event of events) emit({ kind: 'live', event });
  };

  return {
    seed,
    name,
    city,
    live,
    power,
    economy,
    health,
    clock,
    get tick() {
      return sim.tick();
    },
    get ticksRun() {
      return ticksRun;
    },
    get mapEpoch() {
      return mapEpoch;
    },
    get nowMs() {
      return nowMs;
    },
    advance(at, showLive = true) {
      nowMs = at;
      // a new in-game hour: demand re-draws and the blackout may roll to another block
      if (run('power', () => power.maybeResolveHour(at))) dirty();
      run('econ', () => economy.advance(at)); // once per in-game hour (catching up a few after a background tab)
      // two independent clocks: the sim's FixedTickLoop clamp owns its catch-up; the live layer keeps its own
      if (lastSimMs === null) {
        lastSimMs = at; // the anchor: no ticks for the time before the first advance
        if (!deps.wallNow) live.resetClock(); // nor a clamped catch-up step (the host's own wall clock already timed it)
      }
      const dt = at - lastSimMs;
      run('sim', () => sim.advance(dt));
      lastSimMs = at;
      if (!live.on || !showLive) return;
      run('live', () => live.step(at));
      drainLive();
    },
    stepSim(n) {
      for (let i = 0; i < n; i++) sim.advance(SIM_TICK_MS);
    },
    applyTool(id, tx, ty) {
      const def = pricedTool(toolDef(id), mode);
      if (!def) return { ok: false, reason: 'unknown-tool' };
      const r = applyTool(world, tech, def, tx, ty, economy.wallet);
      if (def.id === 'inspect' || !r.ok) return r;
      mapEpoch++;
      if (r.site) economy.startBuild(r.site); // a commons work rises as the commons pays for it
      power.recompute(); // a new plant lights its district
      live.recomputePlantEmitters(); // a placed/bulldozed dirty plant changes the smog sources
      dirty();
      // a repair credits the anchor tile's neighbourhood, from the LIVE partition (id 0 = none: a safe no-op)
      if (isRepairTool(def)) simDeps.civic.recordRepair(simDeps.partition.tileToNeighborhood[world.map.idx(tx, ty)] ?? 0, sim.tick());
      return r;
    },
    capture(opts = {}) {
      return captureGame({
        seed,
        name,
        savedAt: opts.savedAt,
        world,
        tech,
        civic,
        econ: economy.run(),
        live: live.state,
        power: { storage: power.grid().storage },
        tick: sim.tick(),
        camera: opts.camera ?? save?.camera ?? { x: 0, y: 0, zoom: 1 },
        mode,
      });
    },
    takeChanged: () => sim.takeChanged(),
    drainEvents() {
      const out = queue;
      queue = [];
      dirtyQueued = false;
      return out;
    },
  };
}
