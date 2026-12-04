// Click to follow (Maddy 2026-12-03: "struggling to find/follow a garbage truck"): in Inspect, a click on a moving
// vehicle or person picks it (pickMover); the host keeps the camera on its drawn position (followPoint) until the
// player pans, presses Escape, or it's gone (stillOut). Live layer: reads its own state, writes nothing.

import type { AmbientState, Mover, GarbageTruck, Train } from './types';
import type { GameMap } from '../engine/map';
import { trackTraversable } from './trains';
import { DIR_DX, DIR_DY, opposite } from './geometry';
import { TravelMode } from '../citizens/modes';

export type FollowKind = 'car' | 'cruiser' | 'walker' | 'fire-truck' | 'ambulance' | 'food-van' | 'garbage-truck' | 'pupil' | 'train' | 'tram';

/** A mover being followed, and which list it lives in. A train is followed by its locomotive (`m`, its first car). */
export interface Followed {
  kind: FollowKind;
  m: Mover;
  train?: Train;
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
  // a train, by any of its cars: the camera rides the locomotive
  for (const t of state.trains) {
    for (const m of t.cars ?? []) {
      const d = (m.x - tx) ** 2 + (m.y - ty) ** 2;
      if (d < bestD && t.cars?.[0]) {
        bestD = d;
        best = { kind: t.family === 'tram' ? 'tram' : 'train', m: t.cars[0], train: t };
      }
    }
  }
  return best;
}

/** Still on the map: in its list, and visible. */
export function stillOut(state: AmbientState, f: Followed): boolean {
  if (f.train) return state.trains.includes(f.train);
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
    case 'train':
      return 'Train';
    case 'tram':
      return 'Streetcar';
    case 'walker':
      return f.m.mode === TravelMode.Bike ? 'Someone cycling' : 'Someone walking';
  }
}

/** How far ahead (tiles) a train's route is traced before giving up (a loop with no junction). */
const TRACK_AHEAD = 64;

/** The tiles it has still to go, nearest first: a committed route's remainder (cars, trucks, walkers on a planned
 *  walk), the straight way to the door (a last-mile walker), or for a train the track ahead until a junction (where
 *  it picks its way) or the end of the line. Empty when it has no plan (a cruiser on patrol). */
export function followRoute(map: GameMap, f: Followed): number[] {
  if (f.train) return trackAhead(map, f.train);
  const m = f.m;
  if (m.path && m.leg !== undefined && m.leg - 1 < m.path.length) return m.path.slice(Math.max(0, m.leg - 1));
  if (m.walkTo) {
    const out: number[] = [];
    const x0 = Math.round(m.x);
    const y0 = Math.round(m.y);
    const x1 = Math.round(m.walkTo.x);
    const y1 = Math.round(m.walkTo.y);
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let k = 1; k <= n; k++) {
      const x = x0 + Math.round(((x1 - x0) * k) / n);
      const y = y0 + Math.round(((y1 - y0) * k) / n);
      if (map.inBounds(x, y)) out.push(map.idx(x, y));
    }
    return out;
  }
  return [];
}

function trackAhead(map: GameMap, t: Train): number[] {
  const family = t.family ?? 'rail';
  const out: number[] = [];
  let x = t.tx;
  let y = t.ty;
  let dir = t.dir;
  for (let k = 0; k < TRACK_AHEAD && map.inBounds(x, y); k++) {
    out.push(map.idx(x, y));
    const ways = [0, 1, 2, 3].filter((d) => d !== opposite(dir) && trackTraversable(map, x + DIR_DX[d]!, y + DIR_DY[d]!, family));
    if (ways.length !== 1) break; // a junction (it picks its way) or the end of the line
    dir = ways[0]!;
    x += DIR_DX[dir]!;
    y += DIR_DY[dir]!;
  }
  return out;
}
