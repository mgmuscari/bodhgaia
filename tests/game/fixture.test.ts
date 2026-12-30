import { describe, it, expect } from 'vitest';
import { referenceGame, frameTimes } from './reference';
import fixture from './fixtures/hash120.json';

// The goldens the headless game (src/game) is held to, recorded from the composition main.ts built by hand at
// release 1.4.0 (tests/game/reference.ts) before any of it moved. This test keeps that reference path honest;
// tests/game/core.test.ts holds createGame to the same numbers. NEVER re-pin these: a moved hash is a changed rule.

describe('the world + save fixture (release 1.4.0 composition)', () => {
  for (const [seed, want] of Object.entries(fixture.sim)) {
    it(`${seed}: ${fixture.ticks} sim ticks land on the recorded hashes`, () => {
      const g = referenceGame(seed, fixture.size);
      expect(g.hashes()).toEqual(want.start);
      g.stepSim(fixture.ticks);
      expect(g.hashes()).toEqual(want.after);
    });
  }

  it(`bodhi: ${fixture.frameSeconds} s of frames land on the recorded hashes`, () => {
    const g = referenceGame('bodhi', fixture.size);
    for (const t of frameTimes(fixture.frameSeconds)) g.frame(t);
    expect(g.hashes()).toEqual(fixture.frames.bodhi);
  });

  it('is non-vacuous: the ticks move every seed, and the frames move more than the ticks alone', () => {
    for (const want of Object.values(fixture.sim)) {
      expect(want.after.world).not.toBe(want.start.world);
      expect(want.after.save).not.toBe(want.start.save);
    }
    expect(fixture.frames.bodhi.save).not.toBe(fixture.sim.bodhi.after.save);
  });
});
