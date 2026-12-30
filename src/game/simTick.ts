// The sim's fixed tick: simTick (effort every tick, ecology / civic on their cadences) plus the civic-cadence seams
// the game owns — neighbourhood health, revival/decay sampled from live occupancy, the maker spaces' mending, the
// parking and household refreshes, the welcome. Moved here from app/loop.ts (headless-sim-bundle) so the headless
// game owns it; app/loop.ts re-exports it. The ui hooks (overlays, pulse, the Restoration window, markDirty) are
// injected — the game turns them into events.

import { FixedTickLoop } from '../engine/loop';
import type { Rng } from '../engine/rng';
import { simTick, type SimDeps, type SimTickResult } from '../civic/compose';
import { neighborhoodVoice } from '../civic/voice';
import { stepRepairShops, stepRevival } from '../growth/revival';
import type { AmbientState } from '../live/types';

export const SIM_TICK_MS = 100;

export interface SimTickCtx {
  sim: SimDeps;
  /** A resumed game keeps its clock (repair rings are stamped in ticks). */
  startTick: number;
  power: { recompute(): boolean; grid(): { poweredAnchors: ReadonlySet<number> } };
  live: {
    state: Pick<AmbientState, 'occupancy'>;
    revivalRng: Rng;
    refreshParkingLots(): void;
    refreshHouseholds(): void;
    publishWelcome(voiceAt: (tile: number) => number): void;
  };
  overlays: { onSimTick(r: SimTickResult): void };
  /** Neighbourhood health (app/health.ts), recomputed on the civic cadence before the overlays re-read it. */
  health?: { recompute(): void };
  pulse: { tick(): void };
  /** The Restoration window — mounted after the loop's creation is fine; read at tick time. */
  restore: () => { refresh(): void };
  markDirty: () => void;
}

export interface SimTicker {
  /** Feed wall-clock ms to the fixed-tick loop (its clamp owns catch-up). */
  advance(dtMs: number): void;
  /** The latest sim tick (a resumed game's saved tick until its first fires) — saves and repair forwarding read it. */
  tick(): number;
  /** True once after any tick ran (the frame's sim-gated dock sync), then false until the next. */
  takeChanged(): boolean;
}

export function createSimTick(ctx: SimTickCtx): SimTicker {
  const { sim, power, live } = ctx;
  // a resumed game reports its own tick from the start: the FixedTickLoop fires startTick first, so the clock reads the
  // same before and after that tick (a save straight after a resume used to write tick 0, resetting repair stamps)
  let currentTick = ctx.startTick;
  let changed = false;
  // Each tick sets `changed` so the next frame re-derives the dock/panel signatures ONCE (~10Hz), not per rAF
  // frame (Y5). Overlays re-push on their source's tick; the pulse refreshes on the civic cadence only.
  // (The agent layer IS the traffic: the sim runs no abstract O-D trips.)
  const loop = new FixedTickLoop(
    SIM_TICK_MS,
    (tick) => {
      currentTick = tick;
      const r = simTick(sim, tick);
      changed = true; // effort accrued / grants may have moved → re-sync next frame
      if (r.civicTicked) ctx.health?.recompute(); // the hub, before the overlays re-read it
      ctx.overlays.onSimTick(r); // the active overlay's source ticked → re-push it
      if (r.lotsRecovered) ctx.markDirty(); // a vacant lot grew back → rebuild the base
      if (!r.civicTicked) return;
      ctx.pulse.tick();
      // Restoration readout: sample the live metrics and trend vs the prior sample (no-op while closed).
      ctx.restore().refresh();
      // Revival/decay seam: sample the LIVE occupancy into the hashed stock — thriving homes heal + densify
      // (R1→R2→R3), struggling ones crumble toward a derelict ruin (reversibly). Runs HERE on the slow civic
      // cadence (sim side), never in stepAmbient (which must leave the world hash untouched) and never in
      // simTick (the N=120 gate pins its stock byte-stable). Re-derive the grid FIRST so revival reads the
      // current power state: an unpowered home is hard-gated (no growth, slow decay) until power returns.
      const powerChanged = power.recompute();
      const revived = stepRevival(
        sim.world,
        (tile) => live.state.occupancy.get(tile),
        live.revivalRng,
        (tile) => power.grid().poweredAnchors.has(tile),
      );
      const mended = stepRepairShops(sim.world); // maker spaces mend what's near (hashed stock, deterministic)
      live.refreshParkingLots(); // the player may have rezoned a lot → refresh the storage set
      live.refreshHouseholds(); // homes may have grown/decayed → refresh who's out living their day
      // organised neighbourhoods welcome the unhoused back (rehoming.md): publish the fresh voice per home
      live.publishWelcome((t) => neighborhoodVoice(sim.civic, sim.partition, t));
      if (revived > 0 || mended > 0 || powerChanged) ctx.markDirty(); // stock/grid changed → rebuild base
    },
    { startTick: ctx.startTick },
  );
  return {
    advance: (dtMs) => loop.advance(dtMs),
    tick: () => currentTick,
    takeChanged: () => {
      const c = changed;
      changed = false;
      return c;
    },
  };
}
