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
