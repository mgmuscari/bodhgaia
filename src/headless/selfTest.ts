// selfTest(): the on-device determinism check (headless-sim-bundle.md, lead). A few short runs — each seed's sim for
// 30 ticks at 64, then 3 s of life at 30 Hz — whose world hash and save digest V8 produced are baked into the bundle
// (selfTest.json, imported at build time). The host's engine re-runs them: equal means JSC rounds every operation the
// game uses exactly as V8 does, on THIS device. `selfTestCases()` is the recipe; the JSON holds its V8 output, and
// tests/headless/selfTest.test.ts holds the source to it.

import { createGame } from '../game/game';
import { hashWorld } from '../engine/fabric';
import { saveDigest } from '../save/snapshot';
import baked from './selfTest.json';

export const SELF_TEST_SEEDS = ['bodhi', 'oakland', 'acorn'] as const;
const SIZE = 64;
const FRAME = 1000 / 30;

export interface SelfTestCase {
  name: string;
  world: string;
  save: string;
}

/** Run every case on this engine. */
export function selfTestCases(): SelfTestCase[] {
  const out: SelfTestCase[] = [];
  for (const seed of SELF_TEST_SEEDS) {
    const g = createGame({ seed, size: { width: SIZE, height: SIZE }, save: null, caps: {}, startMs: 0 });
    g.stepSim(30);
    out.push({ name: `${seed}/sim`, world: hashWorld(g.city.world), save: saveDigest(g.capture()) });
    let t = 0;
    for (let k = 0; k < 90; k++) g.advance((t += FRAME));
    out.push({ name: `${seed}/live`, world: hashWorld(g.city.world), save: saveDigest(g.capture()) });
  }
  return out;
}

export function runSelfTest(bridgeVersion: number): string {
  const got = selfTestCases();
  const cases = got.map((g) => {
    const want = baked.cases.find((c) => c.name === g.name);
    const pass = !!want && want.world === g.world && want.save === g.save;
    return { name: g.name, pass, want: want ? { world: want.world, save: want.save } : null, got: { world: g.world, save: g.save } };
  });
  const pass = cases.length === baked.cases.length && cases.every((c) => c.pass);
  return JSON.stringify({ pass, bridgeVersion, cases });
}
