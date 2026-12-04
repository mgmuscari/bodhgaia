// Garbage trucks (Maddy 2026-10-21: "trash cluttering the streets. makes me wonder about garbage trucks"): the piles
// left on the street (an eviction's things, live/evictions.ts) stay until they're cleared. A sanitation depot keeps up
// to TRUCKS_PER_DEPOT trucks on the road, each sent to the nearest pile within DEPOT_REACH no other truck has taken:
// out, a moment loading (the pile is gone), back to the depot, gone. A pile beyond every depot's reach stays.
// Routine rounds (Maddy 2026-10-21, "not seeing trucks at the dump"): every ROUND_EVERY each depot also sends one
// truck to the homes of a street in its reach for their household garbage, hauled to the landfill like any load —
// so the dump is busy and fills steadily. Only homes in reach are served (the depots sit in the greenlined districts).
// Live layer: writes only its own state.

import type { GameMap } from '../engine/map';
import type { AmbientState, GarbageTruck } from './types';
import { BuiltKind, isRoadKind } from '../engine/fabric';
import { ZoneType, zoneTypeOf } from '../engine/zone';
import { roadPath } from './pathing';
import { board, drive, roadNear } from './trucks';
import { seconds } from './tuning';

/** How far (Manhattan, tiles) a depot's trucks go for a pile. */
export const DEPOT_REACH = 25;
/** Trucks a depot keeps on the road at once. */
export const TRUCKS_PER_DEPOT = 2;
/** Substeps a truck stands at a pile, loading it (~2.5 s). */
export const LOAD = seconds(2.5);
/** The truckloads a new city's landfill already holds — decades of the city's garbage (live/fields/pollution.ts
 *  seedDecay) — and the fill at which its harm has doubled (it keeps harming more past it, to that double). */
export const LANDFILL_HISTORY = 60;
export const LANDFILL_FULL = 300;

/** Drop the fill of a landfill that is gone — capped (Rezone: Park) or bulldozed: what's buried stops harming. */
export function pruneLandfills(state: AmbientState, map: GameMap): void {
  for (const t of [...state.landfill.keys()]) if (map.built[t] !== BuiltKind.Landfill) state.landfill.delete(t);
}

/** How much worse a landfill's harm is for its fill: 1 when empty, 2 once full. */
export function landfillHarm(state: AmbientState): number {
  return 1 + Math.min(1, landfillFill(state) / LANDFILL_FULL);
}

/** Substeps a truck stands at the landfill, dumping (~2 s). */
export const DUMP = seconds(2);
/** The share of every load a compost hub and a maker space each keep out of the landfill, and the ceiling. */
export const COMPOST_DIVERT = 0.15;
export const MAKER_DIVERT = 0.1;
export const DIVERT_MAX = 0.8;
/** How far (Manhattan, tiles) from its stop a round picks up the litter. */
export const LITTER_REACH = 4;
/** How often (substeps) each depot sends a truck on its round — every three game hours (a day is ~157 s). */
export const ROUND_EVERY = seconds((157 / 24) * 3);
/** How often (substeps) the depots look for work. */
const DISPATCH_EVERY = seconds(1);

/** The depots' anchor tiles (each 2×2 depot once: its top-left tile). */
function depots(map: GameMap): number[] {
  const out: number[] = [];
  for (let t = 0; t < map.built.length; t++) {
    if (map.built[t] !== BuiltKind.SanitationDepot) continue;
    const x = t % map.width;
    const y = (t - x) / map.width;
    const leftIsDepot = x > 0 && map.built[t - 1] === BuiltKind.SanitationDepot && map.parcel[t - 1] === map.parcel[t];
    const upIsDepot = y > 0 && map.built[t - map.width] === BuiltKind.SanitationDepot && map.parcel[t - map.width] === map.parcel[t];
    if (!leftIsDepot && !upIsDepot) out.push(t);
  }
  return out;
}

/** Send trucks out, drive them, clear the piles they reach. Once a substep. */
export function stepGarbage(state: AmbientState, map: GameMap): void {
  state.garbageTick = (state.garbageTick ?? 0) + 1;
  if (state.garbageTick % DISPATCH_EVERY === 0 && state.evictedPiles?.length) dispatch(state, map);
  if (state.garbageTick % ROUND_EVERY === 0) sendRounds(state, map, state.garbageTick / ROUND_EVERY);
  const trucks = state.garbageTrucks;
  if (!trucks?.length) return;
  state.garbageTrucks = trucks.filter((k) => {
    if (k.job === 'out') {
      if (drive(k, map)) {
        k.job = 'loading';
        k.wait = LOAD;
        k.path = undefined;
      }
      return true;
    }
    if (k.job === 'loading') {
      if (--k.wait > 0) return true;
      if (k.round) pickUpLitter(state, map, k.pile);
      else state.evictedPiles = (state.evictedPiles ?? []).filter((p) => p.x !== k.pile.x || p.y !== k.pile.y); // loaded up
      // to the landfill with the load (Maddy 2026-10-21), if the city has one it can reach; else straight home
      const fill = nearestLandfill(map, Math.round(k.x), Math.round(k.y));
      const here = { x: Math.round(k.x), y: Math.round(k.y) };
      const gate = fill === null ? null : landfillGate(map, fill, here, k.home, state.traffic);
      if (fill !== null && gate && board(k, gate.path, map)) {
        k.job = 'haul';
        k.landfill = fill;
        return true;
      }
      if (fill !== null && gate && gate.at.x === here.x && gate.at.y === here.y) {
        dump(state, map, fill); // already at its gate
      }
      return homeward(k);
    }
    if (k.job === 'haul') {
      if (drive(k, map)) {
        k.job = 'dumping';
        k.wait = DUMP;
        k.path = undefined;
      }
      return true;
    }
    if (k.job === 'dumping') {
      if (--k.wait > 0) return true;
      if (k.landfill !== undefined) dump(state, map, k.landfill);
      return homeward(k);
    }
    return !drive(k, map); // home at the depot: gone
  });

  /** Set a truck on its way back to the depot; false if it's there already (or can't get there): gone. */
  function homeward(k: GarbageTruck): boolean {
    const back = roadPath(map, Math.round(k.x), Math.round(k.y), k.home.x, k.home.y, state.traffic);
    if (!back || !board(k, back, map)) return false;
    k.job = 'back';
    return true;
  }
}

/** Where a truck at `from` pulls up to dump at landfill `t` (its anchor), to go home to `home` after: the nearest road
 *  tile by it with a route both in and home — the redlined frontage it sits on is often the freeway, and a truck that
 *  stopped on a carriageway with no way off it vanished at the dump (caught live). Null if there's none. */
export function landfillGate(
  map: GameMap,
  t: number,
  from: { x: number; y: number },
  home: { x: number; y: number },
  traffic?: Parameters<typeof roadPath>[5],
): { at: { x: number; y: number }; path: number[] } | null {
  const ax = t % map.width;
  const ay = (t - ax) / map.width;
  const near: { x: number; y: number; d: number }[] = [];
  for (let y = ay - 3; y < ay + 6; y++) {
    for (let x = ax - 3; x < ax + 6; x++) {
      if (!map.inBounds(x, y) || !isRoadKind(map.built[map.idx(x, y)]!)) continue;
      const dx = x < ax ? ax - x : x > ax + 2 ? x - ax - 2 : 0;
      const dy = y < ay ? ay - y : y > ay + 2 ? y - ay - 2 : 0;
      near.push({ x, y, d: dx + dy });
    }
  }
  near.sort((a, b) => a.d - b.d || map.idx(a.x, a.y) - map.idx(b.x, b.y));
  for (const g of near.slice(0, GATE_TRIES)) {
    const path = roadPath(map, from.x, from.y, g.x, g.y, traffic);
    if (path && roadPath(map, g.x, g.y, home.x, home.y, traffic)) return { at: { x: g.x, y: g.y }, path };
  }
  return null;
}
/** Road tiles by a landfill a truck tries as its gate, nearest first. */
const GATE_TRIES = 8;

/** The landfill nearest (x, y) — its anchor tile (top-left) — or null if the city has none. */
function nearestLandfill(map: GameMap, x: number, y: number): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  for (let t = 0; t < map.built.length; t++) {
    if (map.built[t] !== BuiltKind.Landfill) continue;
    const tx = t % map.width;
    const ty = (t - tx) / map.width;
    if (tx > 0 && map.built[t - 1] === BuiltKind.Landfill) continue; // the anchor only
    if (ty > 0 && map.built[t - map.width] === BuiltKind.Landfill) continue;
    const d = Math.abs(tx - x) + Math.abs(ty - y);
    if (d < bestD) {
      best = t;
      bestD = d;
    }
  }
  return best;
}

/** The share of a load kept out of the landfill: each compost hub and maker space in the city takes some, to a ceiling. */
export function divertShare(map: GameMap): number {
  const seen = new Set<number>();
  let compost = 0;
  let makers = 0;
  for (let t = 0; t < map.built.length; t++) {
    const k = map.built[t];
    if (k !== BuiltKind.CompostHub && k !== BuiltKind.MakerSpace) continue;
    const id = map.parcel[t]!;
    if (id !== 0 && seen.has(id)) continue;
    seen.add(id);
    if (k === BuiltKind.CompostHub) compost++;
    else makers++;
  }
  return Math.min(DIVERT_MAX, compost * COMPOST_DIVERT + makers * MAKER_DIVERT);
}

/** A load reaches landfill `t`: it fills by what wasn't diverted. */
function dump(state: AmbientState, map: GameMap, t: number): void {
  state.landfill.set(t, (state.landfill.get(t) ?? 0) + (1 - divertShare(map)));
}

/** All the city's landfills' fill, in loads. */
export function landfillFill(state: AmbientState): number {
  let n = 0;
  for (const v of state.landfill.values()) n += v;
  return n;
}

function dispatch(state: AmbientState, map: GameMap): void {
  const trucks = (state.garbageTrucks ??= []);
  const taken = new Set(trucks.map((k) => `${k.pile.x},${k.pile.y}`));
  for (const d of depots(map)) {
    const out = trucks.filter((k) => k.depot === d).length;
    for (let n = out; n < TRUCKS_PER_DEPOT; n++) {
      const dx = d % map.width;
      const dy = (d - dx) / map.width;
      let best: { x: number; y: number } | null = null;
      let bestD = Infinity;
      for (const p of state.evictedPiles ?? []) {
        if (taken.has(`${p.x},${p.y}`)) continue;
        const dist = Math.abs(p.x - dx) + Math.abs(p.y - dy);
        if (dist > DEPOT_REACH || dist >= bestD) continue;
        best = p;
        bestD = dist;
      }
      if (!best) break;
      const from = roadNear(map, dx, dy, 2, 2);
      const to = roadNear(map, best.x, best.y, 1, 1);
      if (!from || !to) break;
      const path = roadPath(map, from.x, from.y, to.x, to.y, state.traffic);
      const k: GarbageTruck = { x: from.x, y: from.y, dir: 1, tx: from.x, ty: from.y, job: 'out', home: from, wait: 0, depot: d, pile: { x: best.x, y: best.y } };
      taken.add(`${best.x},${best.y}`);
      if (!path || !board(k, path, map)) {
        // at the depot's own door: loaded where it stands
        state.evictedPiles = (state.evictedPiles ?? []).filter((p) => p.x !== best!.x || p.y !== best!.y);
        continue;
      }
      trucks.push(k);
    }
  }
}

/** Each depot with a truck to spare and none already on its round sends one to the homes of a street in its reach —
 *  a different one each round (`n`), so its whole area is served in turn. */
function sendRounds(state: AmbientState, map: GameMap, n: number): void {
  const trucks = (state.garbageTrucks ??= []);
  for (const d of depots(map)) {
    const mine = trucks.filter((k) => k.depot === d);
    if (mine.length >= TRUCKS_PER_DEPOT || mine.some((k) => k.round)) continue;
    const dx = d % map.width;
    const dy = (d - dx) / map.width;
    const homes: number[] = [];
    for (let y = Math.max(0, dy - DEPOT_REACH); y <= Math.min(map.height - 1, dy + DEPOT_REACH); y++) {
      for (let x = Math.max(0, dx - DEPOT_REACH); x <= Math.min(map.width - 1, dx + DEPOT_REACH); x++) {
        if (Math.abs(x - dx) + Math.abs(y - dy) > DEPOT_REACH) continue;
        const t = map.idx(x, y);
        if (zoneTypeOf(map.built[t]!) === ZoneType.Residential) homes.push(t);
      }
    }
    if (!homes.length) continue;
    const h = homes[(n * 7919 + d) % homes.length]!; // stride through the area round by round
    const from = roadNear(map, dx, dy, 2, 2);
    const to = roadNear(map, h % map.width, Math.floor(h / map.width), 1, 1);
    if (!from || !to) continue;
    const path = roadPath(map, from.x, from.y, to.x, to.y, state.traffic);
    const k: GarbageTruck = { x: from.x, y: from.y, dir: 1, tx: from.x, ty: from.y, job: 'out', home: from, wait: 0, depot: d, pile: to, round: true };
    if (path && board(k, path, map)) trucks.push(k);
  }
}

/** A round's crew picks up the litter within LITTER_REACH of its stop — the path stays worn. Never at a camp: the
 *  things beside the tents are people's belongings, and taking them would be a sweep. */
function pickUpLitter(state: AmbientState, map: GameMap, at: { x: number; y: number }): void {
  for (let y = at.y - LITTER_REACH; y <= at.y + LITTER_REACH; y++) {
    for (let x = at.x - LITTER_REACH; x <= at.x + LITTER_REACH; x++) {
      if (!map.inBounds(x, y) || Math.abs(x - at.x) + Math.abs(y - at.y) > LITTER_REACH) continue;
      const t = map.idx(x, y);
      if ((state.camps?.get(t) ?? 0) > 0) continue;
      state.litter.delete(t);
    }
  }
}
