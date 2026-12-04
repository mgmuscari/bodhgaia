// Click to follow (Maddy 2026-12-03: "struggling to find/follow a garbage truck"): in Inspect, a click on a moving
// vehicle or person picks it (pickMover); the host keeps the camera on its drawn position (followPoint) until the
// player pans, presses Escape, or it's gone (stillOut). Live layer: reads its own state, writes nothing.

import type { AmbientState, Mover, GarbageTruck } from './types';
import { TravelMode } from '../citizens/modes';

export type FollowKind = 'car' | 'cruiser' | 'walker' | 'fire-truck' | 'ambulance' | 'food-van' | 'garbage-truck' | 'pupil';

/** A mover being followed, and which list it lives in. */
export interface Followed {
  kind: FollowKind;
  m: Mover;
}

/** How near (tiles, from the clicked tile's centre to the mover's) a click picks a mover: its own tile only, so a
 *  click on a building beside the street still inspects the building. */
export const FOLLOW_PICK = 0.75;

function lists(state: AmbientState): [FollowKind, readonly Mover[]][] {
  return [
    ['garbage-truck', state.garbageTrucks ?? []],
    ['fire-truck', state.trucks ?? []],
    ['ambulance', state.ambulances ?? []],
    ['food-van', state.vans ?? []],
    ['cruiser', state.cruisers],
    ['car', state.cars],
    ['pupil', state.pupils ?? []],
    ['walker', state.peds],
  ];
}

/** Out where it can be seen: not parked, not indoors, not riding inside a car or a train. */
function visible(m: Mover): boolean {
  return !m.parked && m.phase !== 'inside' && m.phase !== 'driving' && m.phase !== 'riding' && m.phase !== 'transit';
}

/** The mover drawn nearest the centre of tile (tx, ty), within FOLLOW_PICK; null if none. Vehicles win ties (listed
 *  first), and a nearer mover beats a farther one. */
export function pickMover(state: AmbientState, tx: number, ty: number, r = FOLLOW_PICK): Followed | null {
  let best: Followed | null = null;
  let bestD = r * r;
  for (const [kind, ms] of lists(state)) {
    for (const m of ms) {
      if (!visible(m)) continue;
      const d = (m.x - tx) ** 2 + (m.y - ty) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { kind, m };
      }
    }
  }
  return best;
}

/** Still on the map: in its list, and visible. */
export function stillOut(state: AmbientState, f: Followed): boolean {
  for (const [kind, ms] of lists(state)) if (kind === f.kind) return ms.includes(f.m) && visible(f.m);
  return false;
}

/** Where it's drawn now — `alpha` of the way from the last substep to this one — as the centre of its tile. */
export function followPoint(f: Followed, alpha: number): { x: number; y: number } {
  const { m } = f;
  const sx = m.snap?.x ?? m.x;
  const sy = m.snap?.y ?? m.y;
  return { x: sx + (m.x - sx) * alpha + 0.5, y: sy + (m.y - sy) * alpha + 0.5 };
}

/** What it is, and what it's doing — the dock's status line while it's followed. */
export function followLabel(f: Followed): string {
  switch (f.kind) {
    case 'garbage-truck': {
      const k = f.m as GarbageTruck;
      const job = k.round
        ? { out: 'on its round, out to the homes', loading: 'on its round, collecting', haul: 'on its round, hauling to the landfill', dumping: 'dumping at the landfill', back: 'heading back to the depot' }[k.job]
        : { out: 'out to a pile on the street', loading: 'loading a pile', haul: 'hauling a pile to the landfill', dumping: 'dumping at the landfill', back: 'heading back to the depot' }[k.job];
      return `Garbage truck — ${job}`;
    }
    case 'fire-truck':
      return 'Fire truck';
    case 'ambulance':
      return 'Ambulance';
    case 'food-van':
      return 'Food-bank van';
    case 'cruiser':
      return 'Police cruiser';
    case 'car':
      return 'Car';
    case 'pupil':
      return 'A child on the walk to school';
    case 'walker':
      return f.m.mode === TravelMode.Bike ? 'Someone cycling' : 'Someone walking';
  }
}
