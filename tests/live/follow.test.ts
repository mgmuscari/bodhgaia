// Click to follow (Maddy 2026-12-03: "struggling to find/follow a garbage truck"): in Inspect, a click on a moving
// vehicle or person picks it; the camera keeps it centred until the player pans, presses Escape, or it's gone.
import { describe, expect, it } from 'vitest';
import { createAmbientState, type GarbageTruck } from '../../src/live/types';
import { pickMover, stillOut, followPoint, followLabel } from '../../src/live/follow';

const truck = (x: number, y: number, job: GarbageTruck['job'], round = true): GarbageTruck => ({
  x, y, dir: 1, tx: x, ty: y, job, home: { x: 0, y: 0 }, wait: 0, depot: 0, pile: { x: 0, y: 0 }, round,
});

describe('picking a mover to follow', () => {
  it('picks the mover on the clicked tile, nearest first', () => {
    const s = createAmbientState();
    const near = truck(10, 5, 'haul');
    s.garbageTrucks = [truck(13, 5, 'out'), near];
    const f = pickMover(s, 10, 5);
    expect(f?.m).toBe(near);
    expect(f?.kind).toBe('garbage-truck');
  });

  it('nothing when no mover is on the tile — the click inspects the tile as before', () => {
    const s = createAmbientState();
    s.garbageTrucks = [truck(13, 5, 'out')];
    expect(pickMover(s, 10, 5)).toBeNull();
  });

  it('is still out while it is in its list, and gone once it leaves it', () => {
    const s = createAmbientState();
    const k = truck(10, 5, 'back');
    s.garbageTrucks = [k];
    const f = pickMover(s, 10, 5)!;
    expect(stillOut(s, f)).toBe(true);
    s.garbageTrucks = [];
    expect(stillOut(s, f)).toBe(false);
  });

  it('follows the drawn position: between the last substep and this one', () => {
    const s = createAmbientState();
    const k = truck(11, 5, 'haul');
    k.snap = { x: 10, y: 5, dir: 1, tx: 11, ty: 5 };
    s.garbageTrucks = [k];
    const p = followPoint(pickMover(s, 11, 5)!, 0.5);
    expect(p.x).toBeCloseTo(11); // 10.5 interpolated, +0.5 to the tile centre
    expect(p.y).toBeCloseTo(5.5);
  });

  it('says what a garbage truck is doing', () => {
    const s = createAmbientState();
    s.garbageTrucks = [truck(10, 5, 'haul')];
    expect(followLabel(pickMover(s, 10, 5)!)).toMatch(/garbage truck.*round.*landfill/i);
    s.garbageTrucks = [truck(10, 5, 'out', false)];
    expect(followLabel(pickMover(s, 10, 5)!)).toMatch(/pile/i);
  });
});

// Following shows the way (Maddy 2026-12-03: "following a walker, driver, train, etc should show the paths associated
// with them"): the route still ahead — a car's or a truck's committed road route, a walker's committed walk, the
// last-mile walk to a door — and for a train, the track ahead to the next junction (it picks its way there).
import { GameMap } from '../../src/engine/map';
import { BuiltKind, placeTransport } from '../../src/engine/fabric';
import { followRoute } from '../../src/live/follow';
import type { Train } from '../../src/live/types';
describe('the route ahead of what you follow', () => {
  it('a truck on a committed route: the tiles it has still to drive', () => {
    const map = new GameMap(20, 10);
    const s = createAmbientState();
    const k = truck(3, 5, 'haul');
    k.path = [map.idx(2, 5), map.idx(3, 5), map.idx(4, 5), map.idx(5, 5), map.idx(6, 5)];
    k.leg = 3; // committed to (3,5)→(4,5); (5,5) next
    s.garbageTrucks = [k];
    expect(followRoute(map, pickMover(s, 3, 5)!)).toEqual([map.idx(4, 5), map.idx(5, 5), map.idx(6, 5)]);
  });

  it('a last-mile walker: the straight way to the door', () => {
    const map = new GameMap(20, 10);
    const s = createAmbientState();
    s.peds.push({ x: 3, y: 5, dir: 1, tx: 3, ty: 5, walkTo: { x: 6, y: 5 } });
    const r = followRoute(map, pickMover(s, 3, 5)!);
    expect(r.at(-1)).toBe(map.idx(6, 5));
  });

  it('a train is followed by any of its cars; its route is the track ahead, to the junction', () => {
    const map = new GameMap(30, 12);
    for (let x = 0; x < 30; x++) placeTransport(map, x, 5, BuiltKind.Rail);
    for (let y = 0; y < 12; y++) placeTransport(map, 20, y, BuiltKind.Rail); // a junction at (20,5)
    const s = createAmbientState();
    const t: Train = { cells: [map.idx(10, 5), map.idx(9, 5), map.idx(8, 5)], hx: 10, hy: 5, tx: 11, ty: 5, dir: 1, family: 'rail' };
    t.cars = [
      { x: 10, y: 5, dir: 1, tx: 11, ty: 5 },
      { x: 9, y: 5, dir: 1, tx: 10, ty: 5 },
      { x: 8, y: 5, dir: 1, tx: 9, ty: 5 },
    ];
    s.trains.push(t);
    const f = pickMover(s, 8, 5)!; // the last car
    expect(f.kind).toBe('train');
    expect(f.m).toBe(t.cars[0]); // the camera rides the locomotive
    expect(stillOut(s, f)).toBe(true);
    const r = followRoute(map, f);
    expect(r[0]).toBe(map.idx(11, 5));
    expect(r.at(-1)).toBe(map.idx(20, 5)); // to the junction, no further
    s.trains = [];
    expect(stillOut(s, f)).toBe(false);
  });

  it('nothing ahead: an empty route', () => {
    const map = new GameMap(20, 10);
    const s = createAmbientState();
    s.cruisers.push({ x: 3, y: 5, dir: 1, tx: 4, ty: 5 });
    expect(followRoute(map, pickMover(s, 3, 5)!)).toEqual([]);
  });
});
