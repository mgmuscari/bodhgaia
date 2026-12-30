import { describe, it, expect } from 'vitest';
import * as B from '../../src/headless/index';
import baked from '../../src/headless/selfTest.json';

// selfTest(): the on-device determinism check (lead). The bundle carries the hashes V8 produces for a few short runs
// (src/headless/selfTest.json, baked in at build time) and re-runs them on the host's engine — one tap on the
// headset says whether JSC agrees. Here (V8) it must pass; tests/headless/bundle.test.ts runs it in the bare context.

describe('selfTest()', () => {
  it('passes on V8, case by case, against the baked constants', () => {
    const r = JSON.parse(B.selfTest()) as { pass: boolean; bridgeVersion: number; cases: { name: string; pass: boolean; want: unknown; got: unknown }[] };
    expect(r.bridgeVersion).toBe(1);
    expect(r.cases.length).toBe(baked.cases.length);
    for (const c of r.cases) expect(c.got, c.name).toEqual(c.want);
    expect(r.pass).toBe(true);
  });

  it('covers the sim and the live layer for each seed (non-vacuous: the runs move the state)', () => {
    const names = baked.cases.map((c) => c.name);
    for (const seed of ['bodhi', 'oakland', 'acorn']) {
      expect(names).toContain(`${seed}/sim`);
      expect(names).toContain(`${seed}/live`);
    }
    for (const seed of ['bodhi', 'oakland', 'acorn']) {
      const sim = baked.cases.find((c) => c.name === `${seed}/sim`)!;
      const live = baked.cases.find((c) => c.name === `${seed}/live`)!;
      expect(live.save).not.toBe(sim.save);
    }
  });

  it('is listed in the contract', () => {
    expect(JSON.parse(B.contract()).api).toContain('selfTest');
  });
});
