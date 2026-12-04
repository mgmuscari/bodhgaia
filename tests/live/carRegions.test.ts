// Two-way driving regions (2026-12-03): a freeway's outer lane may exit sideways onto any street beside it, but is
// joined only from behind or at a ramp — so a pocket of streets beside a freeway with no ramp of its own is a one-way
// trap: cars could drive in, park, and never leave, and their drivers couldn't walk out across the freeway. A drive
// is possible only between tiles that can each be driven to from the other (the same region); cars never park where
// they couldn't drive back out.
import { describe, expect, it } from 'vitest';
import { GameMap } from '../../src/engine/map';
import { BuiltKind, placeTransport } from '../../src/engine/fabric';
import { roadPath } from '../../src/live/pathing';
import { carRegion } from '../../src/live/network';
import { createAmbientState } from '../../src/live/types';
import { stopReach } from '../../src/live/agents';

/** A 3-wide freeway (rows 5–7) with a ramp across it at x=15, a street below (row 9) joined to the ramp, and a
 *  pocket of street above it (x 4..8, row 4 and row 3) touching only the freeway's top lane. */
function trap(): GameMap {
  const m = new GameMap(30, 12);
  for (let x = 0; x < 30; x++) for (const y of [5, 6, 7]) m.built[m.idx(x, y)] = BuiltKind.RoadHighway;
  for (const y of [5, 6, 7]) m.built[m.idx(15, y)] = BuiltKind.RoadRamp;
  for (let x = 0; x < 30; x++) placeTransport(m, x, 9, BuiltKind.RoadStreet);
  placeTransport(m, 15, 8, BuiltKind.RoadStreet);
  placeTransport(m, 15, 4, BuiltKind.RoadStreet);
  for (let x = 4; x <= 8; x++) for (const y of [3, 4]) placeTransport(m, x, y, BuiltKind.RoadStreet);
  return m;
}

describe('two-way driving regions', () => {
  it('the fixture is a trap: in by the freeway, no way back out', () => {
    const m = trap();
    expect(roadPath(m, 20, 9, 6, 3)).not.toBeNull();
    expect(roadPath(m, 6, 3, 20, 9)).toBeNull();
  });

  it('the pocket is its own region; the streets joined both ways share one', () => {
    const m = trap();
    const r = carRegion(m);
    expect(r[m.idx(20, 9)]).toBe(r[m.idx(2, 9)]);
    expect(r[m.idx(20, 9)]).toBe(r[m.idx(15, 4)]); // over the ramp, both ways
    expect(r[m.idx(6, 3)]).not.toBe(r[m.idx(20, 9)]);
  });

  it('a stop in the pocket is not reachable by car from the city, nor the city from the pocket', () => {
    const m = trap();
    m.built[m.idx(6, 2)] = BuiltKind.Offices; // work in the pocket
    m.built[m.idx(25, 10)] = BuiltKind.Offices; // work in the city
    const state = createAmbientState();
    expect(stopReach(state, m, 25, 9, { x: 6, y: 2 })).toBeNull();
    expect(stopReach(state, m, 6, 3, { x: 25, y: 10 })).toBeNull();
    expect(stopReach(state, m, 2, 9, { x: 25, y: 10 })).not.toBeNull(); // within the city, fine
  });
});
