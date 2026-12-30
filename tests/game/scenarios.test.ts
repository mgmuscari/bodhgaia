import { describe, it, expect } from 'vitest';
import { referenceGame } from './reference';
import { createGame, type Game } from '../../src/game/game';
import { BuiltKind, hashWorld } from '../../src/engine/fabric';
import { ZoneType, zoneTypeOf } from '../../src/engine/zone';
import { saveDigest, type SaveV1 } from '../../src/save/snapshot';
import type { ToolId } from '../../src/tools/tools';
import type { LiveEvent } from '../../src/live/types';
import type { CityMode } from '../../src/engine/mode';
import fixture from './fixtures/hash120.json';

// Targeted scenarios for the rules that moved into src/game for OWNERSHIP (they mutate sim, econ, civic or live
// state but were wired in main.ts as if they were ui): mourning a death, a granted practice re-solving the grid, a
// finished site re-solving the grid and the smog sources, the schooling lift on jobs, and rent displacement. The
// frames fixture can't reach them (20 s of bodhi has no death and no grant). Each scenario runs on the 1.4.0
// reference wiring (tests/game/reference.ts) AND on createGame, asserts the rule's effect on both, and requires
// their save digests (and world hashes) to agree.

const SEED = 'bodhi';
const SIZE = 64;

/** What a scenario drives — the reference and the game expose the same seams. */
interface Driver {
  world: Game['city']['world'];
  tech: Game['city']['tech'];
  civic: Game['city']['civic'];
  live: Game['live'];
  economy: Game['economy'];
  partition(): Game['city']['sim']['partition'];
  applyTool(id: ToolId, tx: number, ty: number): { ok: boolean };
  runHour(): void;
  pushEvent(e: LiveEvent): void;
  frame(now: number): void;
  stepSim(n: number): void;
  /** Grid solves so far (the reference counts publishes; the game counts its 'power' events). */
  powerSolves(): number;
  capture(): SaveV1;
}

function ref(save: SaveV1 | null = null, mode?: CityMode): Driver {
  const g = referenceGame(SEED, SIZE, save, mode);
  return { ...g, powerSolves: () => g.ran.power };
}

function game(save: SaveV1 | null = null, mode?: CityMode): Driver {
  const g = createGame({ seed: SEED, size: { width: SIZE, height: SIZE }, save, mode, caps: {}, startMs: 0 }); // the reference's frame clock starts at 0
  let solves = 0;
  const drain = (): void => {
    for (const e of g.drainEvents()) if (e.kind === 'power') solves++;
  };
  return {
    world: g.city.world,
    tech: g.city.tech,
    civic: g.city.civic,
    live: g.live,
    economy: g.economy,
    partition: () => g.city.sim.partition,
    applyTool: (id, tx, ty) => g.applyTool(id, tx, ty),
    runHour: () => g.economy.runHour(),
    pushEvent: (e) => g.live.state.events!.push(e),
    frame: (now) => g.advance(now),
    stepSim: (n) => g.stepSim(n),
    powerSolves: () => (drain(), solves),
    capture: () => g.capture(),
  };
}

const DRIVERS = { reference: ref, game } as const;

type Pinned = Exclude<keyof typeof fixture.scenarios, '_doc'>;

/** Run `scenario` on both; each must land on the end state pinned from the pre-move tree. */
function parity(name: Pinned, scenario: (d: Driver) => void, save: SaveV1 | null = null, mode?: CityMode): void {
  const want = fixture.scenarios[name];
  for (const mk of [ref, game]) {
    const d = mk(save, mode);
    scenario(d);
    expect({ world: hashWorld(d.world), save: saveDigest(d.capture()) }, mk === ref ? 'reference' : 'game').toEqual(want);
  }
}

const firstHome = (d: Driver) => {
  const p = d.world.parcels.aliveIndices().map((i) => d.world.parcels.get(i)).find((q) => zoneTypeOf(q.kind) === ZoneType.Residential)!;
  return { x: p.x, y: p.y };
};
const placeFirst = (d: Driver, kind: BuiltKind, n = 1): { x: number; y: number }[] => {
  const at: { x: number; y: number }[] = [];
  for (let y = 2; y < SIZE - 4 && at.length < n; y++) for (let x = 2; x < SIZE - 4 && at.length < n; x++) if (d.applyTool(`build-${kind}`, x, y).ok) at.push({ x, y });
  return at;
};
const rich = (d: Driver): void => {
  d.economy.wallet.funds = 10_000_000;
  d.tech.effort = 100_000;
};

const mourn = (d: Driver) => {
  d.frame(1000 / 30);
  const home = firstHome(d);
  const hood = d.partition().tileToNeighborhood[d.world.map.idx(home.x, home.y)]!;
  const approval = d.economy.run().state.approval;
  const belonging = d.civic.getValues(hood).belonging;
  d.pushEvent({ kind: 'death', x: home.x, y: home.y, w: 1, h: 1 });
  d.frame(2000 / 30);
  expect(d.economy.run().state.approval).toBeLessThan(approval);
  expect(d.civic.getValues(hood).belonging).toBeLessThan(belonging);
};

const grant = (d: Driver) => {
  rich(d);
  expect(d.economy.beginPractice('walkable-streets')).toBe(true);
  let solvesAtGrant = -1;
  for (let h = 0; h < 200 && !d.tech.unlocked.has('walkable-streets'); h++) {
    rich(d);
    const before = d.powerSolves();
    d.runHour();
    if (d.tech.unlocked.has('walkable-streets')) solvesAtGrant = d.powerSolves() - before;
  }
  expect(d.tech.unlocked.has('walkable-streets')).toBe(true);
  expect(solvesAtGrant).toBeGreaterThan(0);
};

const built = (d: Driver) => {
  rich(d);
  const [at] = placeFirst(d, BuiltKind.Pantry);
  const tile = d.world.map.idx(at!.x, at!.y);
  expect(d.world.map.built[tile]).toBe(BuiltKind.Site);
  let solvesAtRise = -1;
  for (let h = 0; h < 50 && d.world.map.built[tile] === BuiltKind.Site; h++) {
    rich(d);
    const before = d.powerSolves();
    d.runHour();
    if (d.world.map.built[tile] !== BuiltKind.Site) solvesAtRise = d.powerSolves() - before;
  }
  expect(d.world.map.built[tile]).toBe(BuiltKind.Pantry);
  expect(solvesAtRise).toBeGreaterThan(0);
};

const schools = (d: Driver) => {
  rich(d);
  expect(placeFirst(d, BuiltKind.School, 3)).toHaveLength(3);
  for (let h = 0; h < 30; h++) {
    rich(d);
    d.runHour();
  }
  d.stepSim(1000); // civic ticks: the schools teach (health → stepLearning)
  d.runHour();
  expect(d.live.state.learning.size).toBeGreaterThan(0);
};

const displace = (d: Driver) => {
  const unhoused = d.live.state.unhoused;
  for (let h = 0; h < 5; h++) d.runHour();
  expect(d.economy.run().state.displaced).toBeGreaterThan(0);
  expect(d.live.state.unhoused).toBeGreaterThan(unhoused);
};

const plant = (d: Driver) => {
  rich(d);
  const solves = d.powerSolves();
  expect(placeFirst(d, BuiltKind.CoalPlant)).toHaveLength(1);
  expect(d.powerSolves()).toBeGreaterThan(solves); // the tool path re-solves the grid
  for (let k = 1; k <= 60; k++) d.frame((k * 1000) / 30); // two seconds of life: the plume smogs the air
  expect([...d.live.state.pollution.values()].some((v) => v > 0)).toBe(true);
};

// The difficulty: the history the live layer inherits (historyPct) and every tool's price (pricedTool).
const GENTLE: CityMode = { difficulty: 'gentle', sandbox: false };
const HARD: CityMode = { difficulty: 'hard', sandbox: false };
const settle = (d: Driver) => d.stepSim(120);
const hardBuild = (d: Driver) => {
  const funds = d.economy.wallet.funds;
  expect(placeFirst(d, BuiltKind.RoadStreet)).toHaveLength(1); // a priced tool, charged at the hard price
  expect(d.economy.wallet.funds).toBeLessThan(funds);
  d.runHour();
  d.runHour();
  d.stepSim(120);
};

// A repair (a rezone to park) credits its neighbourhood's ring, stamped with the tick it was made on.
const repair = (d: Driver) => {
  d.stepSim(33); // ticks 0..32: the stamp is 32, not 0
  rich(d);
  const part = d.partition().tileToNeighborhood;
  let hood = 0;
  for (let y = 2; y < SIZE - 2 && !hood; y++)
    for (let x = 2; x < SIZE - 2 && !hood; x++) if ((part[d.world.map.idx(x, y)] ?? 0) > 0 && d.applyTool(`convert-${BuiltKind.Park}`, x, y).ok) hood = part[d.world.map.idx(x, y)]!;
  expect(hood).toBeGreaterThan(0);
  expect(d.civic.exportCells()[hood - 1]!.ring).toContain(32);
  d.frame(1000 / 30);
};
// (built → recomputePlantEmitters is unreachable today: no site kind is a power plant — plants are bought outright, so
// the tool path's re-derive is the one that matters, pinned by the plant scenario.)

const rentSave = (): SaveV1 => {
  const s = ref().capture();
  s.econ.state.rent = 0.95;
  return s;
};

describe('ownership scenarios: each rule runs on both, and both land in the same state', () => {
  for (const [name, mk] of Object.entries(DRIVERS)) {
    it(`${name}: a death is mourned — approval and the hood's belonging fall`, () => mourn(mk()));
    it(`${name}: a granted practice re-solves the grid at the grant`, () => grant(mk()));
    it(`${name}: a finished site becomes its building and re-solves the grid`, () => built(mk()));
    it(`${name}: schools teach on the civic cadence`, () => schools(mk()));
    it(`${name}: a placed coal plant re-solves the grid and smogs the air`, () => plant(mk()));
    it(`${name}: a repair credits its neighbourhood, stamped with the tick`, () => repair(mk()));
    it(`${name}: rent displaces households into the unhoused`, () => displace(mk(rentSave())));
  }

  it('the reference reads a jobs lift ≠ 1 after the schools teach (non-vacuous for the indicators check)', () => {
    const g = referenceGame(SEED, SIZE);
    const d = { ...g, powerSolves: () => g.ran.power };
    schools(d);
    expect(g.ran.jobsLift.some((l) => l !== 1)).toBe(true);
  });

  it('mourn: both land on the pinned end state', () => parity('mourn', mourn));
  it('grant: both land on the pinned end state', () => parity('grant', grant));
  it('built: both land on the pinned end state', () => parity('built', built));
  it('plant: both land on the pinned end state (the smog sources re-derived on placement)', () => parity('plant', plant));
  it('repair: both land on the pinned end state', () => parity('repair', repair));
  it('gentle: a gentle city settles to the pinned state (its lighter history)', () => parity('gentle', settle, null, GENTLE));
  it('hard: a hard city builds at hard prices and settles to the pinned state', () => parity('hard', hardBuild, null, HARD));
  it('displace: both land on the pinned end state', () => parity('displace', displace, rentSave()));
  it('schools: both land on the pinned end state (the lift feeds econ state)', () => parity('schools', schools));
  it('schools: the same jobs indicator on both (readable secondary)', () => {
    const a = ref();
    const b = game();
    schools(a);
    schools(b);
    expect(b.economy.budgetView().indicators).toEqual(a.economy.budgetView().indicators);
  });
});
