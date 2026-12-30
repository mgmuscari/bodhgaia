# Review — headless sim bundle, phase A

Design: `docs/design/headless-sim-bundle.md` · Bench: `docs/design/headless-sim-bundle.bench.md` ·
Branch `feature/headless-sim-bundle`, 26 implementation commits (`8dcbbb36`…`3a867e1d`), 2026-12-29/30.

**Result: holds.** The verifier checked every phase-A item against running code, on clean `git archive`
exports. The reviewer's final assessment: holds against all of the design's Consequences.

## Verification (verifier, independent of the implementer's runs)

| # | Item | Verdict |
|---|---|---|
| — | Gates | 3348 tests, typecheck, build and build:headless all pass. No fixture re-pinned (additions only); the live golden test is unchanged since 1.4.0. |
| 1 | Guard | `src/game` and `src/headless` are scanned fail-closed. The transitive no-`ui/gameTime` walk follows re-exports. |
| 2 | Core parity | `hash120` plus 9 scenario constants, recorded at `e2a8f5b2` (pre-move) and re-derived by the verifier. Knocking out any of 15 moved rules fails a test, except the unreachable site-built→plant-emitters path, which is covered via the tool path instead. |
| 3 | main.ts uses Game | The guard test fails 14/15 on the old `main.ts` and passes now. |
| 4 | Hour parity | Phase B. |
| 5 | Bare context | Save→load round-trips byte for byte in `vm.createContext({})` and in jsc with the JIT off. The bundle has no Web API references. |
| 6 | Feed | Dirty chunks match an independent 7-layer diff exactly (0 missed, 0 extra) for roads, bulldoze, sites, 600 sim ticks and 80 s of live play, including after the epoch gate. |
| 7 | Cross-engine | V8 (source), V8 (bundle), JSC with JIT and JSC without JIT are identical: sim120 × 3 seeds (equal to the fixture) and 20 s of live play × 3 seeds × 21 checkpoints, including the float agent buffer. `selfTest()` passes 6/6 under jsc. |
| 8 | Live game | A 1.4.0-written save resumes on the new build (via the CURRENT slot and via .bodhi import) with tick, effort, approval, funds, sites and map identical. After the resume, news, garbage, crashes and a dock-built site all behave as before. FPS 60 vs 60.5. Maddy's tab was never touched. |
| 9 | Bench | The HEAD rerun is within 7% of the committed table, and every within-budget verdict is the same. |

Not exercised live: placing a repair (no repair tool exists before a practice; pinned headless), dock
affordability flipping (early tools are funds-priced), and the headset's own JSC build.

## What the review changed

- **The Game boundary moved from a constructor list to state ownership.** Callbacks that looked like UI
  wiring were game rules: `jobsLift`, health→`stepLearning`, `economy.built`, practice grant→power re-solve,
  the tools' apply path, and the costs of mourning. Left in `main.ts`, they would have given the headset a
  different game from the web. They now live in `Game`, and only notifications cross the boundary.
- **The parity test had to pin independent, pre-move values, not compare against a live reference.** The
  original N=120 check compared a run against a second run, so no world-hash golden existed. A live
  reference built from the same `src/app` modules this PR edits would only compare the moved code with
  itself. So scenario constants were recorded in a worktree at `e2a8f5b2`, and both sides must hit them.
  Knockouts then found tests that passed with their rule removed: event handling (no deaths in the window),
  finished site→power, difficulty, repair credit, and the dropped frame-phase pin. Each got a scenario that
  fails without its rule.
- **A clock with one owner and a required birth time.** The offset moved into `Game`. Power, economy and
  live take a required clock, with no `performance.now` fallback. Game code is barred from importing
  `ui/gameTime`, checked transitively. Then two follow-on bugs: the sim clock started at construction, so
  a slow boot ran catch-up ticks; and the economy and power epoch was wall 0, so the headset's first
  `advance` would have run 6 catch-up hours and fired an autosave. The birth time is now a required typed
  union, and `createWorld` and `load` take `nowMs`.
- **The bridge contract is self-describing.** `contract()` names every column, dtype and code table, so
  adding a kind or a column is additive. Ids are `Uint32` (Float32 is exact only to 2^24). Fields added
  during the build: `crossing` (a street over a highway or track writes only that layer), `powered`
  plus `powerChanged` (blackouts), and props (stalls, the fallen, memorials, piles, fires).
  `RENDER_COVERAGE` fails a test if the renderer reads a live field the feed doesn't classify.
- **The feed gate: an epoch, not hooks.** The feed re-hashes only when `mapEpoch` moves (any sim tick,
  hour, power solve or tool). Every sim tick bumps it, so an unhooked writer still shows up within
  ≤100 ms. A test pins the invariant this relies on (live-only steps never write the map). This took 96
  JIT-off from 359 to 269 ms/s.
- **`selfTest()`** makes headset determinism a one-tap check on device.
- **Behavior changes, each in its own named commit:** a resumed city saves its real tick, not 0
  (`01de070e`, release-notes line for 1.4.1). Events from the hourly closures still in `main.ts` are costed
  one frame later (~33 ms) until phase B.

## Bench → decision

On this Mac (M5 Pro), JIT off, budget 250 ms/s: **64 at 30 Hz fits (124)**; 96 is 269, 128 is 397. With
the JIT on, every size fits. Lead call: map size, feed rate and live rate are **host choices**, so this repo
doesn't tune for them. 96 should fit if the host packs agents or steps life at 15 Hz (both estimates, not
measured). An on-device bench plus `selfTest()` decides.

## Carried forward

- **Phase B:** when fire, flood and community move into `Game`:
  - drive the live-never-writes test through `advance()` frames that fire no tick;
  - bump `mapEpoch` on their writes (fire ruins at `growth/fire.ts:146`, flood water);
  - keep the sim ticking whenever life runs, since the ≤100 ms bound depends on it;
  - cover life-off in the hour-parity fixture.

  Until then the headset has no community, fire or flood, so no sideshows, stalls or fire props appear.
- **Backlog (pre-existing in 1.4.0):** a resume re-fires the saved tick (`a91ca642`). The learning map
  doesn't round-trip exactly through save and load (`055c3e28`).
- **Small:** `bench-jsc.sh` needs a git checkout (`bench-report.mjs:44`). Parcel condition (decay visuals)
  is a v2 feed field.
