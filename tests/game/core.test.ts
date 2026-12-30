import { describe, it, expect } from 'vitest';
import { createGame } from '../../src/game/game';
import { hashWorld, BuiltKind } from '../../src/engine/fabric';
import { availableTools } from '../../src/tools/tools';
import { isRepairTool } from '../../src/ui/repairTools';
import { TECH_TREE } from '../../src/tech/tree';
import { createGame as mk, cityHomes } from '../../src/game/game';
import type { CityMode } from '../../src/engine/mode';
import { ZoneType, zoneTypeOf } from '../../src/engine/zone';
import { createFrameProfile } from '../../src/app/loop';
import { saveDigest } from '../../src/save/snapshot';
import { frameTimes } from './reference';
import fixture from './fixtures/hash120.json';

// Game core parity: createGame is held to the fixture recorded from the 1.4.0 hand-wired composition
// (tests/game/fixture.test.ts, tests/game/reference.ts) — the map AND the save digest (tech, civic, econ, live).

// startMs 0: the reference's frame clock starts at 0 (the fixture's semantics)
const game = (seed: string) => createGame({ seed, size: { width: fixture.size, height: fixture.size }, save: null, caps: {}, startMs: 0 });
const hashes = (g: ReturnType<typeof game>) => ({ world: hashWorld(g.city.world), save: saveDigest(g.capture()) });

describe('createGame: core parity with the 1.4.0 composition', () => {
  for (const [seed, want] of Object.entries(fixture.sim)) {
    it(`${seed}: stepSim(${fixture.ticks}) lands on the recorded hashes`, () => {
      const g = game(seed);
      expect(hashes(g)).toEqual(want.start);
      g.stepSim(fixture.ticks);
      expect(hashes(g)).toEqual(want.after);
      expect(g.tick).toBe(fixture.ticks - 1); // ticks 0..119 fired
    });
  }

  it(`bodhi: ${fixture.frameSeconds} s of advance() lands on the recorded hashes`, () => {
    const g = game('bodhi');
    for (const t of frameTimes(fixture.frameSeconds)) g.advance(t);
    expect(hashes(g)).toEqual(fixture.frames.bodhi);
  });
});

describe('createGame: the host-facing surface', () => {
  it('a fresh game queues the grid publish and the inherited crisis; a drain empties the queue', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    const first = g.drainEvents();
    expect(first.some((e) => e.kind === 'power')).toBe(true);
    expect(g.drainEvents()).toEqual([]);
  });

  it('coalesces dirty to one per drain, and reports cadence ticks', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    g.drainEvents();
    g.stepSim(60);
    const ev = g.drainEvents();
    expect(ev.filter((e) => e.kind === 'dirty').length).toBeLessThanOrEqual(1);
    expect(ev.filter((e) => e.kind === 'simTick' && e.civic)).toHaveLength(1); // tick 50
    expect(ev.filter((e) => e.kind === 'simTick')).toHaveLength(5); // ticks 0..59: eco at 10..50 (+civic at 50)
  });

  it('life off: advance runs power, economy and sim, but no live step and no events drained', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    g.live.on = false;
    g.live.state.events!.push({ kind: 'death', x: 1, y: 1, w: 1, h: 1 });
    g.advance(1000);
    expect(g.tick).toBeGreaterThan(0);
    expect(g.live.state.events).toHaveLength(1); // held until life is on, as the frame did
    g.live.on = true;
    g.advance(1000 / 30 + 1000);
    expect(g.live.state.events).toHaveLength(0);
  });

  it('two games in one context keep their own clocks', () => {
    const a = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startHour: 0, startMs: 0 });
    const b = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    expect(a.clock.hour(0)).toBe(0);
    expect(b.clock.hour(0)).toBe(6);
  });

  it('save → load round-trips the world and the save digest — even saved again before a tick fires', () => {
    const a = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    a.stepSim(60);
    const s = a.capture();
    const b = createGame({ seed: 'ignored', size: { width: 16, height: 16 }, save: JSON.parse(JSON.stringify(s)), caps: {}, startMs: 0 });
    expect(hashWorld(b.city.world)).toBe(hashWorld(a.city.world));
    expect(saveDigest(b.capture())).toBe(saveDigest(s));
    expect(b.name).toBe(a.name);
  });

  it('a resumed game reports its saved tick before any tick fires (capture and repair stamps read it)', () => {
    const a = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    a.stepSim(77);
    const b = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: a.capture(), caps: {}, startMs: 0 });
    expect(b.tick).toBe(76);
    expect(b.capture().tick).toBe(76);
  });

  it("the tool path credits a repair to its tile's neighbourhood, stamped with the tick", () => {
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    for (const n of TECH_TREE) g.city.tech.grant(n.id);
    g.economy.wallet.funds = 10_000_000;
    g.city.tech.effort = 100_000;
    g.stepSim(33);
    const repair = availableTools(g.city.tech).find((t) => isRepairTool(t) && t.id.startsWith('build-'))!;
    const rings = () => g.city.civic.exportCells().map((c) => c.ring.join(','));
    const before = rings();
    let at: { x: number; y: number } | null = null;
    const part = g.city.sim.partition.tileToNeighborhood;
    for (let y = 2; y < 60 && !at; y++) for (let x = 2; x < 60 && !at; x++) if ((part[g.city.world.map.idx(x, y)] ?? 0) > 0 && g.applyTool(repair.id, x, y).ok) at = { x, y };
    expect(at).not.toBeNull();
    const hood = part[g.city.world.map.idx(at!.x, at!.y)]!;
    expect(hood).toBeGreaterThan(0);
    expect(g.city.civic.exportCells()[hood - 1]!.ring).toContain(32);
    const after = rings();
    expect(after.filter((r, i) => r !== before[i])).toHaveLength(1);
  });

  it('prices every tool by the city mode: hard costs more than standard, gentle less', () => {
    const spent = (mode?: CityMode): number => {
      const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, mode, startMs: 0 });
      g.economy.wallet.funds = 1_000_000;
      const before = g.economy.wallet.funds;
      for (let y = 2; y < 60; y++) for (let x = 2; x < 60; x++) if (g.applyTool(`build-${BuiltKind.RoadStreet}`, x, y).ok) return before - g.economy.wallet.funds;
      throw new Error('no street placed');
    };
    const standard = spent();
    expect(standard).toBeGreaterThan(0);
    expect(spent({ difficulty: 'hard', sandbox: false })).toBeGreaterThan(standard);
    expect(spent({ difficulty: 'gentle', sandbox: false })).toBeLessThan(standard);
  });

  it('takeChanged reports once after ANY sim tick (the dock tracks effort per tick, not per cadence)', () => {
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    expect(g.takeChanged()).toBe(false);
    g.stepSim(1); // tick 0: no cadence, no simTick event
    expect(g.drainEvents().some((e) => e.kind === 'simTick')).toBe(false);
    expect(g.takeChanged()).toBe(true);
    expect(g.takeChanged()).toBe(false);
  });

  it('cityHomes counts the residential parcels a seed generates (the seed chooser)', () => {
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    const homes = cityHomes('bodhi', { width: 64, height: 64 });
    expect(homes).toBeGreaterThan(0);
    const parcels = g.city.world.parcels;
    expect(homes).toBe(parcels.aliveIndices().filter((i) => zoneTypeOf(parcels.kindAt(i)) === ZoneType.Residential).length);
  });

  it('a game given a profiler times its own phases of an advance', () => {
    let t = 0;
    const prof = createFrameProfile(() => (t += 1), 8);
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0, prof });
    g.advance(1000 / 30);
    prof.endFrame();
    const r = prof.report();
    for (const k of ['power', 'econ', 'sim', 'live']) expect(r[k], k).toBeGreaterThan(0);
  });

  it('born at a host epoch (no startMs), the clocks anchor on the first advance: a slow boot fires no catch-up ticks', () => {
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, bornAt: 0 });
    g.advance(5000); // seconds after create (a slow boot, a JIT-off createWorld): anchors, fires nothing
    expect(g.tick).toBe(0);
    expect(g.takeChanged()).toBe(false);
    g.advance(5000 + 250);
    expect(g.takeChanged()).toBe(true); // from there the sim runs on: 250 ms → ticks 0, 1
    expect(g.tick).toBe(1);
  });

  it('a host epoch far from 0 (bornAt): the first advance runs no economy hour, no autosave, no tick', () => {
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, bornAt: 3.6e8 });
    g.drainEvents();
    g.advance(3.6e8 + 33);
    const ev = g.drainEvents();
    expect(ev.filter((e) => e.kind === 'hour')).toEqual([]);
    expect(ev.filter((e) => e.kind === 'autosave')).toEqual([]);
    expect(g.tick).toBe(0);
    expect(g.economy.run().state.tick).toBe(0);
  });

  it('the same with the host wall clock (wallNow) far from 0', () => {
    let now = 3.6e8;
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, wallNow: () => now });
    g.drainEvents();
    now += 33;
    g.advance(now);
    expect(g.drainEvents().some((e) => e.kind === 'hour' || e.kind === 'autosave')).toBe(false);
    expect(g.economy.run().state.tick).toBe(0);
  });

  it('advance steps its phases in order: power hour → economy hour → sim → live', () => {
    const log: string[] = [];
    const prof = { phase: <T>(name: string, fn: () => T): T => (log.push(name), fn()) };
    const g = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0, prof });
    g.advance(1000 / 30);
    expect(log).toEqual(['power', 'econ', 'sim', 'live']);
    log.length = 0;
    g.live.on = false;
    g.advance(2000 / 30);
    expect(log).toEqual(['power', 'econ', 'sim']); // life off: no live step
  });

  it('ticksRun counts every tick this game ran — monotonic, even across a resumed tick number', () => {
    const a = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    a.stepSim(5);
    expect(a.ticksRun).toBe(5);
    const b = mk({ seed: 'bodhi', size: { width: 64, height: 64 }, save: a.capture(), caps: {}, startMs: 0 });
    expect(b.ticksRun).toBe(0);
    b.stepSim(1);
    expect(b.tick).toBe(4); // the saved tick fires again (backlog: a resume re-fires the saved tick)
    expect(b.ticksRun).toBe(1);
  });

  it('an unknown tool is refused without touching the world', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startMs: 0 });
    const before = hashWorld(g.city.world);
    expect(g.applyTool('build-99999' as never, 3, 3)).toEqual({ ok: false, reason: 'unknown-tool' });
    expect(hashWorld(g.city.world)).toBe(before);
  });
});
