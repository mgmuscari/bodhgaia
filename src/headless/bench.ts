// The JIT-off measurement (headless-sim-bundle.md §4), bundled separately (`vite build -c vite.headless.config.ts
// --mode bench` → dist-headless/bodhgaia-bench.js) and run by scripts/bench-jsc.sh under the jsc shell. It drives the
// bridge exactly as a host would and prints one JSON line per result. Timing reads the jsc shell's preciseTime when it
// exists (seconds); the sim never sees it.
//
//   jsc [--useJIT=false] bodhgaia-bench.js -- bench 64 96 128 176 224
//   jsc [--useJIT=false] bodhgaia-bench.js -- hash bodhi oakland acorn

import * as B from './index';
import { createGame } from '../game/game';
import { createFeed } from './feed';

declare const preciseTime: (() => number) | undefined;
declare const print: ((s: string) => void) | undefined;

const clock = (): number => (typeof preciseTime === 'function' ? preciseTime() * 1000 : Date.now());
const emit = (o: unknown): void => (typeof print === 'function' ? print(JSON.stringify(o)) : (globalThis as { console: { log(s: string): void } }).console.log(JSON.stringify(o)));

const time = (fn: () => void): number => {
  const t0 = clock();
  fn();
  return clock() - t0;
};
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const r2 = (x: number): number => Math.round(x * 100) / 100;

const FRAME = 1000 / 30;
const WARM_FRAMES = 300; // 10 s of life: the agents fill in before anything is timed
const FRAMES = 150; // 5 s timed

// The bench drives what the bridge's calls drive (createGame born at the host's time, createFeed, advance, capture)
// directly, so it can time the feed's two halves: the tile diff and the agent pack.
export function bench(size: number): void {
  const phases: Record<string, number> = {};
  const prof = {
    phase<T>(name: string, fn: () => T): T {
      const t0 = clock();
      try {
        return fn();
      } finally {
        phases[name] = (phases[name] ?? 0) + clock() - t0;
      }
    },
  };
  let game!: ReturnType<typeof createGame>;
  const createWorld = time(() => (game = createGame({ seed: 'bodhi', size: { width: size, height: size }, save: null, caps: {}, bornAt: 0 })));
  const feedSrc = createFeed(game, prof);
  const feedFirst = time(() => void feedSrc.snapshotChanges());
  let t = 0;
  for (let k = 0; k < WARM_FRAMES; k++) game.advance((t += FRAME));
  feedSrc.snapshotChanges();
  for (const k of Object.keys(phases)) delete phases[k];
  const adv: number[] = [];
  const feed: number[] = [];
  let agents = 0;
  for (let k = 0; k < FRAMES; k++) {
    adv.push(time(() => game.advance((t += FRAME))));
    feed.push(time(() => (agents = feedSrc.snapshotChanges().agentCount)));
  }
  const tiles = (phases.tiles ?? 0) / FRAMES;
  const agentPack = (phases.agents ?? 0) / FRAMES;
  // 100 ticks: ten ecology cadences and two civic ones (the median of single ticks is the cheap off-cadence tick)
  const tick: number[] = [];
  for (let k = 0; k < 100; k++) tick.push(time(() => game.stepSim(1)));
  const save: number[] = [];
  for (let k = 0; k < 5; k++) save.push(time(() => void JSON.stringify(game.capture())));
  // one second of play: 30 advances at 30 Hz (they carry the ~10 sim ticks and the 30 live steps) + 30 feeds
  const perSecond = 30 * mean(adv) + 30 * mean(feed);
  emit({
    kind: 'bench',
    size,
    agents,
    createWorld: r2(createWorld),
    stepSim1: { mean: r2(mean(tick)), max: r2(Math.max(...tick)) },
    advance: { median: r2(median(adv)), mean: r2(mean(adv)), max: r2(Math.max(...adv)) },
    feedSteady: { median: r2(median(feed)), mean: r2(mean(feed)), tiles: r2(tiles), agents: r2(agentPack) },
    feedFirst: r2(feedFirst),
    save: r2(median(save)),
    perSecond: r2(perSecond),
  });
}

export function hashes(seeds: string[]): void {
  for (const seed of seeds) {
    const h = B.createWorld(seed, 128, 0);
    B.stepSim(h, 120);
    emit({ kind: 'hash', seed, size: 128, ticks: 120, world: B.hash(h), save: B.digest(h) });
    B.dispose(h);
  }
}

/** The live layer across engines: 20 s of advance at 30 Hz at 128 (live steps, economy hours, deaths' costs), then
 *  the world hash and the save digest — run under jsc AND node (V8) by bench-jsc.sh and compared. */
export function frames(seeds: string[]): void {
  for (const seed of seeds) {
    const h = B.createWorld(seed, 128, 0);
    let t = 0;
    for (let k = 0; k < 600; k++) B.advance(h, (t += FRAME));
    emit({ kind: 'frames', seed, size: 128, seconds: 20, world: B.hash(h), save: B.digest(h) });
    B.dispose(h);
  }
}

const args = ((globalThis as { arguments?: string[] }).arguments ?? []).slice();
const cmd = args.shift();
if (cmd === 'bench') for (const s of args) bench(Number(s));
else if (cmd === 'hash') hashes(args);
else if (cmd === 'frames') frames(args);
else if (cmd === 'selftest') emit({ kind: 'selftest', ...JSON.parse(B.selfTest()) });
