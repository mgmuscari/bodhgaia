// The follow camera (Maddy 2026-12-03): Inspect on a moving vehicle or person follows it — the camera stays on it
// until the player drags the map, presses Escape, or it's gone. Zooming keeps following.
import { describe, expect, it } from 'vitest';
import { Camera } from '../../src/ui/camera';
import { createAmbientState, type GarbageTruck } from '../../src/live/types';
import { createFollow } from '../../src/app/follow';

function setup() {
  const camera = new Camera({ mapWidth: 128, mapHeight: 128, viewportWidth: 640, viewportHeight: 480, zoom: 2 });
  const state = createAmbientState();
  const k: GarbageTruck = { x: 60, y: 60, dir: 1, tx: 60, ty: 60, job: 'haul', home: { x: 0, y: 0 }, wait: 0, depot: 0, pile: { x: 0, y: 0 }, round: true };
  state.garbageTrucks = [k];
  const status: (string | null)[] = [];
  const follow = createFollow({ camera, state: () => state, on: () => true, setStatus: (s) => status.push(s) });
  const centre = () => ({ x: camera.x + camera.viewportWidth / camera.tileSize / 2, y: camera.y + camera.viewportHeight / camera.tileSize / 2 });
  return { camera, state, k, follow, status, centre };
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
