import { describe, it, expect } from 'vitest';
import { referenceGame } from './reference';
import { BuiltKind } from '../../src/engine/fabric';
import { ZoneType, zoneTypeOf } from '../../src/engine/zone';
import type { SaveV1 } from '../../src/save/snapshot';

// Targeted scenarios for the rules that move into src/game for OWNERSHIP (they mutate sim, econ, civic or live
// state but were wired in main.ts as if they were ui): mourning a death, a granted practice re-solving the grid, a
// finished site re-solving the grid and the smog sources, the schooling lift on jobs, and rent displacement. The
// frames fixture can't reach them (20 s of bodhi has no death and no grant). Each runs on the 1.4.0 reference
// wiring first; the createGame half lands with the commit that moves the rule, and compares save digests.

const SEED = 'bodhi';
const SIZE = 64;
type Ref = ReturnType<typeof referenceGame>;

const firstHome = (g: Ref) => {
  const p = g.world.parcels.aliveIndices().map((i) => g.world.parcels.get(i)).find((q) => zoneTypeOf(q.kind) === ZoneType.Residential)!;
  return { x: p.x, y: p.y };
};
const placeFirst = (g: Ref, kind: BuiltKind, n = 1): { x: number; y: number }[] => {
  const at: { x: number; y: number }[] = [];
  for (let y = 2; y < SIZE - 4 && at.length < n; y++) for (let x = 2; x < SIZE - 4 && at.length < n; x++) if (g.applyTool(`build-${kind}`, x, y).ok) at.push({ x, y });
  return at;
};
const rich = (g: Ref): void => {
  g.economy.wallet.funds = 10_000_000;
  g.tech.effort = 100_000;
};

describe('scenario: a death is mourned (reference)', () => {
  it('costs approval and the neighbourhood belonging', () => {
    const g = referenceGame(SEED, SIZE);
    g.frame(1000 / 30);
    const home = firstHome(g);
    const hood = g.partition().tileToNeighborhood[g.world.map.idx(home.x, home.y)]!;
    const approval = g.economy.run().state.approval;
    const belonging = g.civic.getValues(hood).belonging;
    g.pushEvent({ kind: 'death', x: home.x, y: home.y, w: 1, h: 1 });
    g.frame(2000 / 30);
    expect(g.economy.run().state.approval).toBeLessThan(approval);
    expect(g.civic.getValues(hood).belonging).toBeLessThan(belonging);
  });
});

describe('scenario: a granted practice re-solves the grid (reference)', () => {
  it('grants within the hours and solves power at the grant', () => {
    const g = referenceGame(SEED, SIZE);
    rich(g);
    expect(g.economy.beginPractice('walkable-streets')).toBe(true);
    let solvesAtGrant = -1;
    for (let h = 0; h < 200 && !g.tech.unlocked.has('walkable-streets'); h++) {
      rich(g);
      const before = g.ran.power;
      g.runHour();
      if (g.tech.unlocked.has('walkable-streets')) solvesAtGrant = g.ran.power - before;
    }
    expect(g.ran.granted).toBe(1);
    expect(solvesAtGrant).toBeGreaterThan(0);
  });
});

describe('scenario: a finished site becomes its building and re-solves the grid (reference)', () => {
  it('a pantry site rises within the hours', () => {
    const g = referenceGame(SEED, SIZE);
    rich(g);
    const [at] = placeFirst(g, BuiltKind.Pantry);
    expect(g.world.map.built[g.world.map.idx(at!.x, at!.y)]).toBe(BuiltKind.Site);
    for (let h = 0; h < 50 && g.ran.built === 0; h++) {
      rich(g);
      g.runHour();
    }
    expect(g.ran.built).toBe(1);
    expect(g.world.map.built[g.world.map.idx(at!.x, at!.y)]).toBe(BuiltKind.Pantry);
  });
});

describe('scenario: schools lift the jobs (reference)', () => {
  it('after schools teach for a while, the economy reads a lift ≠ 1', () => {
    const g = referenceGame(SEED, SIZE);
    rich(g);
    expect(placeFirst(g, BuiltKind.School, 3)).toHaveLength(3);
    for (let h = 0; h < 30; h++) {
      rich(g);
      g.runHour();
    }
    g.stepSim(1000); // civic ticks: the schools teach (health → stepLearning)
    g.runHour();
    expect(g.ran.jobsLift.some((l) => l !== 1)).toBe(true);
  });
});

describe('scenario: rent displaces people from real homes (reference)', () => {
  it('a city under rent pressure loses households into the unhoused', () => {
    const save: SaveV1 = referenceGame(SEED, SIZE).capture();
    save.econ.state.rent = 0.95;
    const g = referenceGame(SEED, SIZE, save);
    const unhoused = g.live.state.unhoused;
    for (let h = 0; h < 5; h++) g.runHour();
    expect(g.ran.displaced).toBeGreaterThan(0);
    expect(g.live.state.unhoused).toBeGreaterThan(unhoused);
  });
});
