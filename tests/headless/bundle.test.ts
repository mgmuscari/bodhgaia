import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'vite';
import fixture from '../game/fixtures/hash120.json';

// The bare-context smoke (verification item 5): the headless bundle, built exactly as `npm run build:headless`
// builds it, run in a vm context holding NOTHING but the JS builtins — no window, document, performance, timers,
// TextEncoder or console. If the bundle reaches for any of them (directly or through anything src/game composes), it
// throws here. This is the gate on transitive DOM use, not the allowlist.

interface Feed {
  chunks: Int32Array;
  tiles: Uint16Array;
  agents: Float32Array;
  agentKinds: Uint16Array;
  agentIds: Uint32Array;
  agentCount: number;
  powerChanged: boolean;
  powered: Int32Array;
  events: string;
}
interface Bridge {
  BRIDGE_VERSION: number;
  createWorld(seed: string, size: number, nowMs: number, modeJson?: string): number;
  load(json: string, nowMs: number): number;
  save(h: number, savedAt?: number): string;
  advance(h: number, nowMs: number): void;
  stepSim(h: number, n: number): void;
  applyTool(h: number, id: string, tx: number, ty: number): number;
  snapshotChanges(h: number): Feed;
  hash(h: number): string;
  digest(h: number): string;
  info(h: number): string;
  contract(): string;
  selfTest(): string;
}

let B: Bridge;
let ctx: vm.Context;
let code = '';

beforeAll(async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bodhgaia-headless-'));
  await build({ configFile: path.resolve('vite.headless.config.ts'), logLevel: 'silent', build: { outDir } });
  code = fs.readFileSync(path.join(outDir, 'bodhgaia-sim.js'), 'utf8');
  ctx = vm.createContext({}); // nothing but the builtins
  vm.runInContext('delete globalThis.console', ctx); // V8 (like JSC) builds one in; take it away to exercise the stand-in
  for (const g of ['window', 'document', 'performance', 'setTimeout', 'requestAnimationFrame', 'TextEncoder', 'console']) {
    expect(vm.runInContext(`typeof ${g}`, ctx), g).toBe('undefined');
  }
  vm.runInContext(code, ctx, { filename: 'bodhgaia-sim.js' });
  B = vm.runInContext('Bodhgaia', ctx) as Bridge;
}, 120_000);

describe('the headless bundle in a bare context', () => {
  it('names no Web API at all — not even on a path the smoke never runs', () => {
    const live = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); // prose may say "window"
    for (const name of ['performance.', 'window.', 'document.', 'localStorage', 'requestAnimationFrame', 'setTimeout(']) {
      expect(live.includes(name), `the bundle mentions ${name}`).toBe(false);
    }
  });

  it('exposes globalThis.Bodhgaia at bridge version 1, and its contract', () => {
    expect(B.BRIDGE_VERSION).toBe(1);
    expect(JSON.parse(B.contract()).bridgeVersion).toBe(1);
  });

  it('createWorld, stepSim, advance ×30, snapshotChanges, save, load — and the round trip keeps the hash', () => {
    const h = B.createWorld('bodhi', 64, 0);
    B.stepSim(h, 10);
    for (let k = 1; k <= 30; k++) B.advance(h, (k * 1000) / 30);
    const f = B.snapshotChanges(h);
    expect(f.chunks.length).toBe(16);
    expect(f.agentCount).toBe(f.agentIds.length);
    const h2 = B.load(B.save(h), 0);
    expect(B.hash(h2)).toBe(B.hash(h));
    expect(B.digest(h2)).toBe(B.digest(h));
  });

  it('reproduces the 1.4.0 fixture: 120 ticks at 128 land on the recorded world hashes', () => {
    for (const [seed, want] of Object.entries(fixture.sim)) {
      const h = B.createWorld(seed, fixture.size, 0);
      expect(B.hash(h)).toBe(want.start.world);
      B.stepSim(h, fixture.ticks);
      expect(B.hash(h)).toBe(want.after.world);
    }
  });

  it('a host epoch far from 0: the first advance runs no economy hour, no autosave, no tick', () => {
    const h = B.createWorld('bodhi', 64, 3.6e8);
    B.snapshotChanges(h); // drain the birth events
    B.advance(h, 3.6e8 + 33);
    const kinds = (JSON.parse(B.snapshotChanges(h).events) as { kind: string }[]).map((e) => e.kind);
    expect(kinds).not.toContain('hour');
    expect(kinds).not.toContain('autosave');
    expect(JSON.parse(B.info(h)).tick).toBe(0);
  });

  it('selfTest() passes in the bare context: the bundle agrees with the V8 hashes baked into it', () => {
    const r = JSON.parse(B.selfTest()) as { pass: boolean; cases: { name: string; pass: boolean }[] };
    expect(r.cases.filter((c) => !c.pass).map((c) => c.name)).toEqual([]);
    expect(r.pass).toBe(true);
  });

  it('the feed arrays are real typed arrays the host can read without a copy', () => {
    const h = B.createWorld('bodhi', 64, 0);
    const f = B.snapshotChanges(h);
    const TA = vm.runInContext('[Int32Array, Uint16Array, Float32Array, Uint32Array]', ctx) as unknown[];
    expect(f.chunks).toBeInstanceOf(TA[0] as never);
    expect(f.tiles).toBeInstanceOf(TA[1] as never);
    expect(f.agents).toBeInstanceOf(TA[2] as never);
    expect(f.agentIds).toBeInstanceOf(TA[3] as never);
    expect(f.powerChanged).toBe(true); // the birth solve
    expect(f.powered).toBeInstanceOf(TA[0] as never);
  });
});
