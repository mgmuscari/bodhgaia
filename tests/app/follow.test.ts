// The follow camera (Maddy 2026-12-03): Inspect on a moving vehicle or person follows it — the camera stays on it
// until the player drags the map, presses Escape, or it's gone. Zooming keeps following.
import { describe, expect, it } from 'vitest';
import { Camera } from '../../src/ui/camera';
import { createAmbientState, type GarbageTruck } from '../../src/live/types';
import { createFollow } from '../../src/app/follow';
import { GameMap } from '../../src/engine/map';

function setup() {
  const camera = new Camera({ mapWidth: 128, mapHeight: 128, viewportWidth: 640, viewportHeight: 480, zoom: 2 });
  const state = createAmbientState();
  const k: GarbageTruck = { x: 60, y: 60, dir: 1, tx: 60, ty: 60, job: 'haul', home: { x: 0, y: 0 }, wait: 0, depot: 0, pile: { x: 0, y: 0 }, round: true };
  state.garbageTrucks = [k];
  const status: (string | null)[] = [];
  const routes: ({ tiles: readonly number[] } | null)[] = [];
  const map = new GameMap(128, 128);
  const follow = createFollow({ camera, state: () => state, map: () => map, on: () => true, setStatus: (s) => status.push(s), setRoute: (r) => routes.push(r), moved: () => moves.n++ });
  const moves = { n: 0 };
  const centre = () => ({ x: camera.x + camera.viewportWidth / camera.tileSize / 2, y: camera.y + camera.viewportHeight / camera.tileSize / 2 });
  return { camera, state, k, follow, status, centre, routes, map, moves };
}

describe('the follow camera', () => {
  it('a click on a mover follows it: the camera stays centred on it as it drives', () => {
    const t = setup();
    expect(t.follow.pick(60, 60)).toMatch(/Garbage truck/);
    t.follow.frame();
    t.k.x = 70;
    t.k.snap = undefined;
    t.follow.frame();
    expect(t.centre().x).toBeCloseTo(70.5);
    expect(t.centre().y).toBeCloseTo(60.5);
  });

  it('a click on no mover follows nothing', () => {
    const t = setup();
    expect(t.follow.pick(20, 20)).toBeNull();
    expect(t.follow.active()).toBe(false);
  });

  it('dragging the map stops it', () => {
    const t = setup();
    t.follow.pick(60, 60);
    t.follow.frame();
    t.camera.pan(100, 0);
    t.k.x = 65;
    t.follow.frame();
    expect(t.follow.active()).toBe(false);
    expect(t.status.at(-1)).toBeNull(); // no stale "following" left on the status line
  });

  it('Escape stops it and clears the status line', () => {
    const t = setup();
    t.follow.pick(60, 60);
    t.follow.frame();
    t.follow.stop();
    expect(t.follow.active()).toBe(false);
    expect(t.status.at(-1)).toBeNull();
  });

  it('zooming keeps following', () => {
    const t = setup();
    t.follow.pick(60, 60);
    t.follow.frame();
    t.camera.zoomAt(10, 10, +1);
    t.k.x = 65;
    t.follow.frame();
    expect(t.follow.active()).toBe(true);
    expect(t.centre().x).toBeCloseTo(65.5);
  });

  it('it stops when the mover is gone, and says so for a truck home at its depot', () => {
    const t = setup();
    t.follow.pick(60, 60);
    t.k.job = 'back';
    t.follow.frame();
    t.state.garbageTrucks = [];
    t.follow.frame();
    expect(t.follow.active()).toBe(false);
    expect(t.status.at(-1)).toMatch(/back at the depot/);
  });

  it('the status line follows what the truck is doing', () => {
    const t = setup();
    t.follow.pick(60, 60);
    t.follow.frame();
    t.k.job = 'dumping';
    t.follow.frame();
    expect(t.status.at(-1)).toMatch(/dumping/);
  });
});

describe('the route on the map while following', () => {
  it('is shown while following, the way still ahead, and cleared when it stops', () => {
    const t = setup();
    t.k.path = [t.map.idx(60, 60), t.map.idx(61, 60), t.map.idx(62, 60), t.map.idx(63, 60)];
    t.k.leg = 2;
    t.follow.pick(60, 60);
    t.follow.frame();
    expect(t.routes.at(-1)?.tiles).toEqual([t.map.idx(61, 60), t.map.idx(62, 60), t.map.idx(63, 60)]);
    t.follow.stop();
    expect(t.routes.at(-1)).toBeNull();
  });
});

// Caught in play (Maddy 2026-12-03: "the map stays static while all the sprites on top move around"): moving the
// camera must tell the view the map has to be redrawn, as a pan does (input onChange → markDirty).
describe('the map follows too', () => {
  it('every frame the follow moves the camera, the view is told', () => {
    const t = setup();
    t.follow.pick(60, 60);
    t.follow.frame();
    const n = t.moves.n;
    t.k.x = 64;
    t.follow.frame();
    expect(n).toBeGreaterThan(0);
    expect(t.moves.n).toBeGreaterThan(n);
  });
});
