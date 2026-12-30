# Headless sim bundle + change feed

**Status:** PHASE A BUILT (review: `docs/reviews/headless-sim-bundle.md`) · **Weight:** design · **Test command:** `npx vitest run && npm run typecheck && npm run build:headless`

For the native visionOS port (`bodhgaia-vision`, RealityKit, run on Maddy's own headset). The TS sim runs in a
JavaScriptCore `JSContext` there, with no JIT. This repo ships the sim as one JS file and defines the contract
across the bridge. Swift is out of scope except for that contract.

## Situation

The deterministic *modules* are already headless: `engine`, `worldgen`, `tech`, `tools`, `civic`, `growth`,
`economy`, `ecology`, `live` and `save/snapshot.ts` are guarded DOM-free by `tests/architecture.test.ts`. The
*game* is not. **`src/main.ts` is the composition root (841 lines), and a large share of the game's rules live
in it as closures between DOM wiring:**

- the hourly draws: `drawCrashesNow`, `drawCrimeNow`, `drawSpillsNow`, `runFoodNow`, `garbageNow`
  (`src/main.ts:562-621`), each with its own `createRng(seed).fork(...)` stream;
- `createWeather`, `createFloodController`, `createCommunity` and `createFireController` are wired at
  `main.ts:629-670`, gated by `disastersOn()`, which reads `settings`, `night` and `tutorial`;
- the frame body (`createFrame`, `src/app/loop.ts`) interleaves the three clocks (power hour, economy hour,
  sim fixed tick, live step) with the 2D and GPU render passes.

**The clocks are wall time, not ticks.** `gameSec()` (`src/ui/gameTime.ts`) defaults to `performance.now()`,
which does not exist in a bare `JSContext`. The sim runs at `SIM_TICK_MS = 100` through `FixedTickLoop`. The
live layer steps on its own wall clock (`src/app/live.ts`, `deps.now ?? performance.now`). The economy and the
power grid count in-game hours from `gameSec`.

So a bundle written as a separate set of entry points would have to *re-implement* `main.ts`'s orchestration.
The two would drift on the first new hourly system. That is the missing abstraction this design builds.

## Proposal

### 1. `src/game/`: the headless game (the abstraction)

A DOM-free composition root that owns everything `main.ts` composes *except* view, input, panels, audio and
storage. Both `main.ts` and the headless bundle consume it, so there is one source of game rules.

```ts
// src/game/game.ts
export interface GameDeps {
  seed: string; size: { width: number; height: number }; save: SaveV1 | null; mode?: CityMode;
  caps: Partial<LiveCaps>;
  /** Host flags: disasters setting, and "a scripted opening is running" (suppresses draws). */
  disastersOn(): boolean; scriptedActive(): boolean;
}
export interface Game {
  readonly city: City; readonly live: LiveLayer; readonly power: PowerController; readonly economy: EconomyController;
  /** Advance every clock to wall time `nowMs` — power hour, economy hour, sim ticks, live step, hourly draws. */
  advance(nowMs: number): void;
  /** Deterministic: run exactly n sim ticks, no live step (tests, bench, hash checks). */
  stepSim(n: number): void;
  applyTool(id: ToolId, tx: number, ty: number): ApplyResult;   // via tools/tools.ts applyTool + the economy wallet
  capture(cameraHint?: {x:number;y:number;zoom:number}): SaveV1; // save/snapshot.ts captureGame
  /** Outbound events the host renders (news lines, deaths, fires…): drained per advance. */
  drainEvents(): GameEvent[];
  readonly tick: number;
}
```

- **Clock injection.** `game/` always passes `nowMs` explicitly (`gameSec(nowMs)`, `live.step(nowMs)`,
  `createLive({ now })`, `createPowerController({ nowSec })`). It never relies on the `performance.now()`
  default. The architecture guard scans `src/game/` fail-closed and bans `performance`, `window`, `document`,
  `localStorage`, `requestAnimationFrame` and `setTimeout`.
- **Boundary by state ownership** (review, 2026-12-29). Every callback that mutates sim, economy, civic or live
  state is a rule and lives in `Game`: `jobsLift`, health→`stepLearning`, `economy.built`,
  `practiceGranted`→`power.recompute`, tools' `placed`/`siteLaid`/`repaired`, and the rule half of the
  events controller's mourning (costs, belonging, grief). `app/tools.ts` calls `game.applyTool`. The game
  clock's offset is owned by `Game`, and the ui reads it through the host.
- **Callbacks become events.** `news.push`, `markDirty`, `mourn` and the camera `goTo` become `GameEvent`s
  (`{kind:'news', text} | {kind:'dirty'} | {kind:'focus', x, y}`…). `main.ts` drains them into the news
  ticker, the renderer and the camera. Swift drains them across the bridge.
- **Two phases, both in this design:**
  - **A, core.** `createCity`, `createSimTick`'s tick body, `createLive`, power, economy, `applyTool`,
    save/load. `main.ts` is migrated onto `Game` in this phase, so nothing is duplicated.
  - **B, the hour.** The hourly closures in `main.ts:562-621`, plus fire, flood, weather and community, move
    into `src/game/hours.ts` as one `runHour(game, hour)`. Their rng fork labels are unchanged
    (`'spill'`, `'crash'`, `'crime'`, `'garbage'`, `'weather'`, `'fire'`, `'community'`, `'disaster-hours'`),
    so same-seed behavior is byte-identical.
- **Stays in `main.ts`:** view and renderer, input, panels, tutorial, opening and night (they reach the game
  only through `scriptedActive()`), sound, the CCTV inset, autosave/storage (`save/store.ts`), the dev handle.

### 2. `src/headless/`: the bundle entry and the change feed

```ts
// src/headless/index.ts → globalThis.Bodhgaia
export const BRIDGE_VERSION = 1;
createWorld(seed: string, size: number, nowMs: number, modeJson?: string): Handle  // host time required (review)
load(saveJson: string, nowMs: number): Handle  // parseSave → createGame({ save })
save(h): string                                // JSON.stringify(game.capture())
advance(h, nowMs): void
stepSim(h, n): void
applyTool(h, toolId, tx, ty): number           // 0 ok, else a reason code (table exported)
snapshotChanges(h): Feed
contract(): string                             // JSON, once at boot: BRIDGE_VERSION, layer order + dtypes, agent
                                               // columns + stride, and every code table (BuiltKind → name/footprint/
                                               // voxel hints, agent kinds, tool reasons, event kinds)
```

**Feed** is one plain object whose fields are typed arrays. JSC's C API reads them without a copy
(`JSObjectGetTypedArrayBytesPtr`, `JavaScriptCore/JSTypedArray.h`):

| Field | Type | Meaning |
|---|---|---|
| `chunks` | `Int32Array` | dirty chunk indices (16×16 tiles, row-major chunk grid) |
| `tiles` | `Uint16Array` | per dirty chunk, 256 tiles × stride 7: `elev` (quantized 0..1023), `water`, `landCover`, `built`, `deck`, `crossing`, `parcel`. `crossing` was added in build: a street over a highway or track writes only that layer |
| `powered` | `Int32Array` | the powered anchor tiles, filled only on feeds after a power event and empty otherwise (blackouts, unpowered markers) |
| `agents` | `Float32Array` | stride 4: `x, y, hx, hy` (posed as the web poses them) |
| `agentKinds` | `Uint16Array` | parallel kind codes from `contract()`, covering every mover the web draws (16 in v1) |
| `props` | `Float32Array` | stride 4: `x, y, w, h`, with parallel kinds: stalls, the collapsed and the fallen, memorials, piles, fires. `RENDER_COVERAGE` pins that every field the renderer reads is classified |
| `agentIds` | `Uint32Array` | parallel ids (Float32 is exact only to 2^24) |
| `agentCount` | number | rows in `agents` |
| `events` | string | JSON of `drainEvents()`: small, rare, fine as JSON |

- **Dirty detection by diff, not by hooks.** Keep a per-chunk FNV hash (`fnv1aBytes`,
  `src/engine/map.ts:23`) of the six layer slices. On `snapshotChanges`, re-hash and emit the chunks that
  changed. This catches every writer: the fabric single-writers, flood water, revival and decay. `engine` and
  the world hash stay untouched. The first call emits every chunk.
- **Agent poses** reuse `computeFramePoses` (`src/ui/framePoses.ts:56`) with a full-map `WorldRect`, so cars
  turn and peds lane-offset exactly as they do on the web. Trains and birds are packed from `ambient.trains` and
  `ambient.birds` directly.
- **The agents buffer is reused** across calls and grown only by doubling, so the steady state allocates
  nothing.

### 3. Build

- `vite.headless.config.ts`: `build.lib` with entry `src/headless/index.ts`, `formats: ['iife']`,
  `name: 'Bodhgaia'`, `target: 'es2022'`, `outDir: 'dist-headless'`, file `bodhgaia-sim.js`. No CSS, no assets.
- `package.json`: `"build:headless": "vite build -c vite.headless.config.ts"`.
- The bundle may not reference DOM or Web APIs. Polyfill only what JSC lacks and the code needs: a `console`
  shim the host may replace. `save()` returns plain JSON, and gzip is Swift's job (`.bodhi` files stay
  interchangeable).

### 4. JIT-off measurement

`scripts/bench-jsc.sh`: build, then run `src/headless/bench.ts` (bundled separately) under
`/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc`, with `--useJIT=false` and
without it. It covers sizes 64, 96, 128, 176 and 224 (`MAP_SIZES`, `src/ui/settings.ts:48`), fixed seed and
mode. It reports the median ms for: `createWorld`, one `stepSim(1)`, one live step at 30 Hz, one
`snapshotChanges` (steady and first call), and `save`. It writes `docs/design/headless-sim-bundle.bench.md`.

**Budget (per second of play, one core):** 10 sim ticks + 30 live steps + 30 feeds ≤ **250 ms** with JIT off.
That leaves three quarters of a core for Swift meshing and RealityKit. The largest size inside the budget
becomes the headset's maximum. If even 64 misses, the live step rate drops to 15 Hz before anything else
changes; the JSContext decision is not reopened.

## Consequences

- **One rule set.** After phase A, `main.ts` must not construct `createCity`, `createSimTick`, `createLive`,
  power or the economy directly. After phase B, no `createRng(seed).fork(...)` remains in `main.ts`. A test
  checks both (grep-level, like the architecture guard).
- **Determinism holds across hosts.** The same seed, size and N `stepSim` ticks give the same `hashWorld` in
  vitest (V8) and in the bundle under `jsc` (JSC). This is the load-bearing claim of the whole port.
- **Byte-identical web game.** Moving the hourly closures must not change a single draw. The golden tests
  pinned at release 1.4.0 must pass unedited. *Never re-pin a golden in this work*: a moved golden means a
  changed rule.
- **The save format does not change.** `SaveV1` / `SAVE_VERSION = 4` is reused as-is, so a `.bodhi` file
  moves between browser and headset.
- **The live layer stays out of the hash.** The feed only *reads* `ambient` and the map.
- **One-way-ish door: the bridge contract.** BuiltKind codes, the layer order and the strides become an ABI
  Swift compiles against. It is versioned (`BRIDGE_VERSION`). Swift reads names and footprints from
  `contract()` instead of hardcoding enum numbers, so adding a kind is not a break, while renumbering one is.
  Treat a contract change as a version bump plus a Swift change.
- **`main.ts` migration is a wide refactor** across the game's root, with no new behavior. It is the cost of
  not duplicating the rules. It is reversible, and it is the riskiest step for the playtest loop.

## Verification

Gates: `npx vitest run`, `npm run typecheck`, `npm run build`, `npm run build:headless`.

1. **Guard.** RED: `tests/architecture.test.ts` gains `src/game` and `src/headless`, scanned fail-closed, with
   the DOM and timer globals banned. It fails until a file exists that would violate it (self-check fixture,
   like the existing guard self-check).
2. **Game core parity.** RED: `tests/game/core.test.ts`. No world-hash golden exists yet: the N=120 test at
   `tests/civic/compose.test.ts:71` compares a run against a second run. So *first*, in its own commit,
   record a `hashWorld` fixture from the current `createCity` + `simTick` ×120 path for seeds `bodhi`,
   `oakland` and `acorn` at size 128. Then `createGame` plus `stepSim(120)` must match that fixture, both `hashWorld` and a hash of `capture()` (minus savedAt, camera and name).
   Transitive no-DOM use through `src/app/*` and `ui/lighting.ts` is gated by item 5's bare-context smoke
   test, not by the allowlist.
3. **main.ts uses Game.** RED: a test asserting `src/main.ts` contains no `createCity(`, `createSimTick(` or
   `createLive(`, nor calls the state-owning callbacks Game now holds (jobsLift, stepLearning, power.recompute, the tools apply path) (phase A), and no `createRng(seed).fork(` (phase B), except the cosmetic `'city-name'` and
   `'opening-night'` forks.
4. **Hour parity.** RED: `tests/game/hours.test.ts`. For a fixed seed with disasters on, `runHour` over 48
   hours yields the same event sequence and `hashWorld` as a fixture recorded from the *current* `main.ts`
   closures **before** they move (record first, in its own commit).
5. **Bare-context smoke.** RED: `tests/headless/bundle.test.ts` builds the bundle and runs it in
   `vm.createContext({})` (no `window`, `performance`, `document` or `TextEncoder` beyond JS builtins).
   `createWorld('bodhi', 64)`, `stepSim(10)`, `advance` ×30, `snapshotChanges`, `save`, `load` all run, and
   the round-tripped `hashWorld` matches.
6. **Feed correctness.** RED: `tests/headless/feed.test.ts`. The first feed covers all chunks. A feed with
   nothing changed emits zero chunks. `applyTool` placing a road at (tx, ty) dirties exactly chunk
   `⌊ty/16⌋·cw + ⌊tx/16⌋` (plus a neighbor when it is on an edge and autotiling touches it). `agentCount`
   equals the posed cars + cruisers + peds + train cells + birds.
7. **Cross-engine determinism.** `scripts/bench-jsc.sh --hash` prints `hashWorld` after 120 ticks for seeds
   `bodhi`, `oakland` and `acorn` at 128 under jsc, JIT on and off. They equal vitest's values.
8. **Live game unchanged.** In Maddy's running city (dev server, no `?new`), it resumes, ticks, and the hourly
   news, fires and garbage still occur. Probe FPS with a 2 s rAF counter before and after: no regression
   beyond noise.
9. **Measurement lands.** `headless-sim-bundle.bench.md` exists with the table and the max size it implies.

**What would show this wrong:** item 7 differing (some op is not exactly rounded across engines, so the
whole port would stand on sand), or item 4 needing a re-pin (the move changed rules).

## Open

- **Decided (Maddy, 2026-12-29):** ship A, then B, as separate PRs. Phase A unblocks the headset. Phase B
  follows straight after (not deferred).
- **Risk:** the hourly closures read `live.state.*Hour` marks and `gameClock(gameSec())` at frame time.
  Moving them to `advance(nowMs)` changes *when within a frame* they run, though not which hour. Item 4 is the
  check.
- **Risk:** `computeFramePoses` lives in `ui/`. If it is not on the pure-ui allowlist, it moves to `live/` (a
  pure move), rather than headless importing an unguarded `ui` module.
- **Out of scope:** the Swift app, the meshing, RealityKit, input, the visionOS panels, save sync between
  devices, and live marks (wear, litter, building health) in the feed. Those are a v2 field set, appended to
  the contract under `BRIDGE_VERSION` 2.
