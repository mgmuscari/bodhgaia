import { describe, it, expect } from 'vitest';
import { createGame } from '../../src/game/game';
import { hashWorld } from '../../src/engine/fabric';
import { saveDigest } from '../../src/save/snapshot';
import { frameTimes } from './reference';
import fixture from './fixtures/hash120.json';

// Game core parity: createGame is held to the fixture recorded from the 1.4.0 hand-wired composition
// (tests/game/fixture.test.ts, tests/game/reference.ts) — the map AND the save digest (tech, civic, econ, live).

const game = (seed: string) => createGame({ seed, size: { width: fixture.size, height: fixture.size }, save: null, caps: {} });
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
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
    const first = g.drainEvents();
    expect(first.some((e) => e.kind === 'power')).toBe(true);
    expect(g.drainEvents()).toEqual([]);
  });

  it('coalesces dirty to one per drain, and reports cadence ticks', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
    g.drainEvents();
    g.stepSim(60);
    const ev = g.drainEvents();
    expect(ev.filter((e) => e.kind === 'dirty').length).toBeLessThanOrEqual(1);
    expect(ev.filter((e) => e.kind === 'simTick' && e.civic)).toHaveLength(1); // tick 50
    expect(ev.filter((e) => e.kind === 'simTick')).toHaveLength(5); // ticks 0..59: eco at 10..50 (+civic at 50)
  });

  it('life off: advance runs power, economy and sim, but no live step and no events drained', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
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
    const a = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {}, startHour: 0 });
    const b = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
    expect(a.clock.hour(0)).toBe(0);
    expect(b.clock.hour(0)).toBe(6);
  });

  it('save → load round-trips the world and the save digest — even saved again before a tick fires', () => {
    const a = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
    a.stepSim(60);
    const s = a.capture();
    const b = createGame({ seed: 'ignored', size: { width: 16, height: 16 }, save: JSON.parse(JSON.stringify(s)), caps: {} });
    expect(hashWorld(b.city.world)).toBe(hashWorld(a.city.world));
    expect(saveDigest(b.capture())).toBe(saveDigest(s));
    expect(b.name).toBe(a.name);
  });

  it('a resumed game reports its saved tick before any tick fires (capture and repair stamps read it)', () => {
    const a = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
    a.stepSim(77);
    const b = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: a.capture(), caps: {} });
    expect(b.tick).toBe(76);
    expect(b.capture().tick).toBe(76);
  });

  it('an unknown tool is refused without touching the world', () => {
    const g = createGame({ seed: 'bodhi', size: { width: 64, height: 64 }, save: null, caps: {} });
    const before = hashWorld(g.city.world);
    expect(g.applyTool('build-99999' as never, 3, 3)).toEqual({ ok: false, reason: 'unknown-tool' });
    expect(hashWorld(g.city.world)).toBe(before);
  });
});
