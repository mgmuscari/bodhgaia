// App shell: the FRAME — the requestAnimationFrame body. It advances the game (src/game: the power hour, the economy
// hour, the fixed-tick sim, and the live layer on its OWN clock), lets the host act on the game's events, then paints
// (CPU composite → GPU map → GPU glow → GPU smog) and runs the sim-gated dock sync.

import type { Camera } from '../ui/camera';
import { gameSec } from '../ui/gameTime';
import type { Renderer } from '../ui/renderer';
import type { GpuRenderer } from '../ui/gpuRenderer';
import type { SmogOverlay } from '../ui/smogOverlay';
import type { AmbientState } from '../live/types';
import type { WorldState } from '../worldgen/pipeline';

// The fixed tick moved to src/game/simTick.ts (the headless game owns it); re-exported for its existing callers.
export { createSimTick, SIM_TICK_MS, type SimTickCtx, type SimTicker } from '../game/simTick';

/** Wear/junk/tents/murk are baked into the cached base: their changed tiles are re-drawn on this slow cadence (ms). */
export const BASE_REFRESH_MS = 2000;

/** The slice of the view (src/app/view.ts) the frame paints through. */
export interface FrameView {
  renderer: Pick<
    Renderer,
    'refreshLiveMarks' | 'renderFrame' | 'render' | 'baseCanvas' | 'baseVersion' | 'basePatch' | 'emissionLayers' | 'emissiveBuildingList' | 'headlightBeams'
  >;
  camera: Camera;
  gpu(): Pick<GpuRenderer, 'render' | 'renderAgents'> | null;
  smog(): Pick<SmogOverlay, 'render'> | null;
  width(): number;
  height(): number;
  isDirty(): boolean;
  clean(): void;
}

export interface FrameCtx {
  /** The game (src/game): every clock advanced to `now` — the live step only iff `live` (the tab is showing). */
  game: { advance(now: number, live: boolean): void; takeChanged(): boolean };
  /** Act on the game's events (news, a dirty base, the grid, the CCTV feed…) — before the paint reads them. */
  drain: (now: number) => void;
  view: FrameView & { markDirty(): void };
  live: { readonly on: boolean; state: AmbientState };
  world: WorldState;
  hidden: () => boolean;
  /** The sim-gated sync (tools.syncDock). */
  syncDock: () => void;
  /** After the map is drawn: the live event feed's CCTV inset. Optional. */
  afterRender?: (now: number) => void;
  /** After the GPU map, glow and smog: the CCTV inset's own GPU viewport. Optional. */
  afterGpu?: (now: number) => void;
  /** DEV: time each phase (createFrameProfile). Omitted in a release build. */
  prof?: FrameProfile;
}

/** Per-phase frame timings (DEV): `phase` runs and times a slice of the frame, `endFrame` closes the frame, `report` is
 *  the mean ms per phase over the last `window` frames, with their `total` and how many `frames` it averages. CPU time
 *  only — the GPU's own work runs after its calls return. */
export interface FrameProfile {
  phase<T>(name: string, fn: () => T): T;
  endFrame(): void;
  report(): Record<string, number>;
}

export function createFrameProfile(clock: () => number = () => performance.now(), window = 120): FrameProfile {
  let current = new Map<string, number>();
  const frames: Map<string, number>[] = [];
  return {
    phase(name, fn) {
      const t0 = clock();
      try {
        return fn();
      } finally {
        current.set(name, (current.get(name) ?? 0) + clock() - t0);
      }
    },
    endFrame() {
      frames.push(current);
      if (frames.length > window) frames.shift();
      current = new Map();
    },
    report() {
      const sum: Record<string, number> = {};
      for (const f of frames) for (const [k, v] of f) sum[k] = (sum[k] ?? 0) + v;
      const out: Record<string, number> = {};
      let total = 0;
      for (const [k, v] of Object.entries(sum)) {
        out[k] = v / Math.max(1, frames.length);
        total += out[k]!;
      }
      out.total = total;
      out.frames = frames.length;
      return out;
    },
  };
}

/** The rAF frame body (the caller re-requests the next frame after it). */
export function createFrame(ctx: FrameCtx): (now: number) => void {
  const { view, live, world } = ctx;
  const { renderer, camera } = view;
  let lastBaseRefresh = 0;
  const P = ctx.prof;
  const run = <T>(name: string, fn: () => T): T => (P ? P.phase(name, fn) : fn());
  return (now) => {
    // the power hour, the economy hour, the sim, and — with life on and the tab showing — the live step (the game
    // times its own phases); then the host acts on what it reported, before anything paints
    const showing = live.on && !ctx.hidden();
    ctx.game.advance(now, !ctx.hidden());
    run('events', () => ctx.drain(now));
    // Wear/junk/tents/murk are baked into the cached base (under the agents); refresh them on a slow cadence so
    // newly-worn ground + encampments appear even with a static camera (they evolve over many seconds). Only the
    // tiles whose mark changed are re-drawn (and re-uploaded to the GPU).
    if (now - lastBaseRefresh > BASE_REFRESH_MS) {
      lastBaseRefresh = now;
      renderer.refreshLiveMarks();
    }
    const gpu = view.gpu();
    if (showing) {
      // Continuous ambient path (the live layer stepped inside the game's advance): composite + sprites. The base
      // rebuilds inside renderFrame iff invalidated, so this stays cheap.
      run('render2d', () => renderer.renderFrame(world, camera, live.state));
      view.clean();
      run('cctv', () => ctx.afterRender?.(now));
    } else if (view.isDirty() || gpu) {
      // Ambient-OFF path: repaint only when something changed. With GPU on we still run the composite (it
      // produces/clears the base the GPU samples) each frame the base is dirty.
      if (view.isDirty()) run('render2d', () => renderer.render(world, camera));
      view.clean();
    }
    const w = view.width();
    const h = view.height();
    // GPU hybrid: render the WebGL map EVERY frame (animates via u_time), AFTER the CPU base pass so it samples
    // the freshest baked tiles. The base re-uploads only when its version changed.
    run('gpuMap', () => gpu?.render(camera, w, h, gameSec(now), renderer.baseCanvas(), renderer.baseVersion(), renderer.basePatch(), renderer.emissionLayers()));
    // GPU glow: headlights, cruiser bars and lit windows cast onto the ground (the agents are pixel art above).
    if (gpu && live.on) run('gpuGlow', () => gpu.renderAgents(live.state, camera, w, h, gameSec(now), renderer.emissiveBuildingList(), renderer.headlightBeams()));
    // GPU smog overlay (z2, above sprites): the atmospheric haze.
    const smog = view.smog();
    // the haze is part of the map: drawn every frame so it follows the camera — with life off the pollution field
    // simply holds still (Maddy 2026-10-08: it froze in place on screen and the map slid under it)
    if (smog) run('smog', () => smog.render(camera, w, h, now / 1000, live.state.pollution, live.state.wind, live.state.toxic));
    run('cctv', () => ctx.afterGpu?.(now));
    // Sim-gated (Y5): re-derive the dock/panel signatures ONLY when a sim tick has run since the last sync.
    if (ctx.game.takeChanged()) run('dock', () => ctx.syncDock());
    P?.endFrame();
  };
}

/** Drive `frame` from requestAnimationFrame: the body runs, THEN the next frame is requested. */
/** The shortest time between drawn frames: 30 fps on every device — the life layer steps 30 times a second, so each
 *  frame carries exactly one step (Maddy 2026-10-09: a 20-Hz life under 30-fps frames beat — one step, then two — and
 *  tore the intro's scroll on a phone). `touch` is kept for a device-specific rate, should one be wanted again. */
export function frameInterval(_touch: boolean): number {
  return 1000 / 30;
}

/** A display refresh this close to the cap's interval still counts as due (refresh timestamps jitter). */
const FRAME_SLACK_MS = 2;

/** Run `frame` on display refreshes — at most one per `minFrameMs` (0: every refresh). A skipped refresh does no work;
 *  the next frame's longer step catches the clocks up (Maddy 2026-10-08: a 120-Hz phone heated up drawing 120 frames
 *  a second of a city that moves 20 steps a second). */
export function runFrames(frame: (now: number) => void, raf: (cb: (now: number) => void) => void, minFrameMs = 0): void {
  let last = -Infinity;
  const loop = (now: number): void => {
    if (now - last >= minFrameMs - FRAME_SLACK_MS) {
      last = now;
      frame(now);
    }
    raf(loop);
  };
  raf(loop);
}
