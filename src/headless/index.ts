// The headless bundle's entry (headless-sim-bundle.md §2): the game for a native host, as `globalThis.Bodhgaia` in
// a bare JavaScriptCore context. A handle is a small integer; every call takes one. Wall time is always passed in —
// nothing here reads a timer — and the save is plain JSON (SaveV1, unchanged: a .bodhi file moves between the
// browser and the headset; gzip is the host's job).

import { createGame, type Game } from '../game/game';
import { parseMode } from '../engine/mode';
import { hashWorld } from '../engine/fabric';
import { parseSave, saveDigest } from '../save/snapshot';
import type { ToolId } from '../tools/tools';
import { createFeed, type Feed, type FeedSource } from './feed';
import { BRIDGE_VERSION, TOOL_REASONS, contract as bridgeContract } from './contract';
import { runSelfTest } from './selfTest';

export { BRIDGE_VERSION };
export type { Feed };

// JSC has a console of its own; a context without one gets a silent stand-in the host may replace.
const g = globalThis as { console?: unknown };
if (g.console === undefined) g.console = { log() {}, info() {}, warn() {}, error() {}, debug() {} };

interface Session {
  game: Game;
  feed: FeedSource;
}
const sessions = new Map<number, Session>();
let nextHandle = 1;

const open = (game: Game): number => {
  const h = nextHandle++;
  sessions.set(h, { game, feed: createFeed(game) });
  return h;
};
const session = (h: number): Session => {
  const s = sessions.get(h);
  if (!s) throw new Error(`Bodhgaia: no world with handle ${h}`);
  return s;
};

/** A new city from a seed: `size`×`size` tiles, born at host wall time `nowMs` (the clock advance will be called
 *  on — the economy and the grid count hours from it); `modeJson` (optional) is
 *  {"difficulty":"gentle|standard|hard","sandbox":bool}. */
export function createWorld(seed: string, size: number, nowMs: number, modeJson?: string): number {
  const mode = modeJson ? parseMode(JSON.parse(modeJson)) : undefined;
  return open(createGame({ seed, size: { width: size, height: size }, save: null, mode, caps: {}, bornAt: nowMs }));
}

/** A city from a save (SaveV1 JSON, any version parseSave migrates), born at host wall time `nowMs`. */
export function load(saveJson: string, nowMs: number): number {
  const save = parseSave(saveJson);
  return open(createGame({ seed: save.seed, size: { width: save.width, height: save.height }, save, caps: {}, bornAt: nowMs }));
}

/** The save, as JSON. `savedAt` (ms since epoch) is the host's: pure code has no clock. */
export function save(h: number, savedAt = 0): string {
  return JSON.stringify(session(h).game.capture({ savedAt }));
}

/** Advance every clock to wall time `nowMs` (the first call anchors the clocks and fires nothing). */
export function advance(h: number, nowMs: number): void {
  session(h).game.advance(nowMs);
}

/** Exactly n sim ticks, no live step (tests, the bench, hash checks). */
export function stepSim(h: number, n: number): void {
  session(h).game.stepSim(n);
}

/** Apply a tool (`inspect`, `bulldoze`, `build-<kind>`, `convert-<kind>`) at (tx, ty): 0 ok, else a TOOL_REASONS code. */
export function applyTool(h: number, toolId: string, tx: number, ty: number): number {
  const r = session(h).game.applyTool(toolId as ToolId, tx, ty);
  return r.ok ? 0 : Math.max(1, TOOL_REASONS.indexOf(r.reason ?? 'unknown-tool'));
}

/** What changed since the last call: dirty chunks, every agent, the events. Arrays are valid until the next call. */
export function snapshotChanges(h: number): Feed {
  return session(h).feed.snapshotChanges();
}

/** This world's facts, as JSON: size, chunk grid, seed, name, tick. */
export function info(h: number): string {
  const { game, feed } = session(h);
  const map = game.city.world.map;
  return JSON.stringify({ width: map.width, height: map.height, chunkCols: feed.chunkCols, chunkRows: feed.chunkRows, seed: game.seed, name: game.name, tick: game.tick });
}

/** The canonical world hash (map + parcels) — the cross-engine determinism check. */
export function hash(h: number): string {
  return hashWorld(session(h).game.city.world);
}

/** The save digest (tech, civic, economy, live stocks too). */
export function digest(h: number): string {
  return saveDigest(session(h).game.capture());
}

/** Forget a world. */
export function dispose(h: number): void {
  sessions.delete(h);
}

/** The bridge contract, as JSON — read once at boot; index every column and code by name. */
export function contract(): string {
  return JSON.stringify(bridgeContract());
}

/** The on-device determinism check: re-runs short sim and live runs and compares them with the hashes V8 produced,
 *  baked into the bundle. JSON {pass, bridgeVersion, cases: [{name, pass, want, got}]}. A second or so with the JIT off. */
export function selfTest(): string {
  return runSelfTest(BRIDGE_VERSION);
}
