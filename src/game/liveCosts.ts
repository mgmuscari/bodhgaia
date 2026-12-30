// The live events' costs (bodhgaia-opening.md): a death is mourned (the city's approval, goodwill and effort; the
// neighbourhood's belonging; grief in the homes nearby; a line in the news), an eviction costs its neighbourhood a
// little belonging, and collapses, rescues and walk-offs make the news. Rules, not ui: the game runs them on every
// drained batch. Moved here from app/events.ts (headless-sim-bundle), which re-exports them for the CCTV host.

import type { GameMap } from '../engine/map';
import type { CivicState } from '../civic/state';
import type { NeighborhoodMap } from '../civic/neighborhoods';
import type { AmbientState, LiveEvent } from '../live/types';
import { griefAround } from '../live/death';

/** Belonging a neighbourhood loses when one of its people dies on its streets. */
export const DEATH_BELONGING = 10;
/** Belonging a neighbourhood loses when a household is put out of a home in it (Maddy 2026-10-21). */
export const EVICTION_BELONGING = 2;

export interface EventCostDeps {
  map: GameMap;
  live: AmbientState;
  civic: CivicState;
  partition(): NeighborhoodMap;
  mourn(deaths: number): void;
  news(text: string): void;
}

/** Act on a batch of events (pure but for the deps it writes through). */
export function handleEvents(events: readonly LiveEvent[], deps: EventCostDeps): void {
  // a collapse costs nothing yet — the nearest clinic's ambulance has a minute; a rescue is the good news
  const collapses = events.filter((e) => e.kind === 'collapse').length;
  if (collapses > 0) deps.news(`${collapses === 1 ? 'A resident' : `${collapses} residents`} collapsed — a minute for an ambulance`);
  const rescues = events.filter((e) => e.kind === 'rescue').length;
  if (rescues > 0) deps.news(rescues === 1 ? 'An ambulance brought a resident back' : `Ambulances brought ${rescues} residents back`);
  // "Falling Down": a driver jammed twice left the car in its lane and walked on (Maddy 2026-09-30)
  const walkoffs = events.filter((e) => e.kind === 'walkoff').length;
  if (walkoffs > 0) deps.news(walkoffs === 1 ? 'A driver left their car in the jam and walked' : `${walkoffs} drivers left their cars in the jam and walked`);
  // people put out of their homes (rent, a home torn down, a flood) — seen walking to the camps (live/evictions.ts)
  const evictions = events.filter((e) => e.kind === 'eviction');
  if (evictions.length > 0) {
    deps.news(evictions.length === 1 ? 'A household put out of its home' : `${evictions.length} households put out of their homes`);
    // its neighbourhood belongs a little less: its people are being pushed out
    const part = deps.partition();
    for (const e of evictions) {
      const id = part.tileToNeighborhood[deps.map.idx(e.x, e.y)] ?? 0;
      if (id > 0 && id <= deps.civic.count()) {
        const v = deps.civic.getValues(id);
        deps.civic.setValues(id, { ...v, belonging: Math.max(0, v.belonging - EVICTION_BELONGING) });
      }
    }
  }
  const deaths = events.filter((e) => e.kind === 'death');
  if (deaths.length === 0) return;
  deps.mourn(deaths.length);
  const partition = deps.partition();
  for (const d of deaths) {
    const id = partition.tileToNeighborhood[deps.map.idx(d.x, d.y)] ?? 0;
    if (id > 0 && id <= deps.civic.count()) {
      const v = deps.civic.getValues(id);
      deps.civic.setValues(id, { ...v, belonging: Math.max(0, v.belonging - DEATH_BELONGING) });
    }
    griefAround(deps.live, deps.map, d.x, d.y);
  }
  deps.news(deaths.length === 1 ? 'A resident died on the street' : `${deaths.length} residents died on the street`);
}
