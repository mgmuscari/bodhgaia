// App shell: the live event feed's host (bodhgaia-opening.md). The game (src/game) runs each live event's costs —
// a death mourned, an eviction's belonging, the news — and hands the host the events; every one is queued here for
// the CCTV inset in the lower right, which shows it for a few seconds at the closest zoom that fits.

import { renderScale } from '../ui/layout';
import { touchScreen } from '../ui/touch';
import type { WorldState } from '../worldgen/pipeline';
import type { GameMap } from '../engine/map';
import type { AmbientState, LiveEvent } from '../live/types';
import { CctvQueue, CCTV_W, CCTV_H, cctvFrame, cctvLabel, cctvGoTo } from '../ui/cctvContent';
import { Camera } from '../ui/camera';
import { Renderer } from '../ui/renderer';
import type { SkinImages } from '../ui/tilesetLoader';
import { mountCctv } from '../ui/cctv';
import { toGlRect } from '../ui/glRect';
import { gameSec } from '../ui/gameTime';
import type { GpuRenderer } from '../ui/gpuRenderer';
import type { SmogOverlay } from '../ui/smogOverlay';

// The costs moved to the game (src/game/liveCosts.ts); re-exported for their existing callers.
export { DEATH_BELONGING, EVICTION_BELONGING, handleEvents, type EventCostDeps } from '../game/liveCosts';

export interface EventsDeps {
  map: GameMap;
  live: AmbientState;
  world: WorldState;
  skin: SkinImages;
  /** The main view's power grid, mirrored so the feed shows the same lit/dark blocks. */
  powered(): ReadonlySet<number>;
  /** The in-game time for the caption. */
  clock(): string;
  /** Whether the feed may show now (the opening keeps it off). Default on. */
  cctvOn?(): boolean;
  /** Take the main view to (x, y) at `zoom` — clicking the feed. */
  goTo?(x: number, y: number, zoom: number): void;
  /** The main view: its 2D canvas (the map pane's box), its renderer (to keep its sprites out of the inset), and
   *  the GPU map + smog when the GPU path is on (the inset then draws as a second GPU viewport). */
  main?: {
    canvas: HTMLCanvasElement;
    renderer: Pick<Renderer, 'setHole' | 'setMark'>;
    gpu(): GpuRenderer | null;
    smog(): SmogOverlay | null;
  };
}

export interface EventsController {
  /** Queue the game's drained live events for the inset (their costs already ran in the game). */
  push(events: readonly LiveEvent[], now: number): void;
  /** Draw the inset (call once per frame, after the main render). */
  frame(now: number): void;
  /** The inset's GPU viewport (call after the main GPU map, glow and smog). */
  gpuPass(now: number): void;
}

export function createEventsController(deps: EventsDeps): EventsController {
  const queue = new CctvQueue();
  const cctv = mountCctv(document.body);
  // Going there: the main view frames the event, marks it with the feed's reticle, and the feed steps aside — it would
  // otherwise sit over the view of the very thing it showed (Maddy 2026-10-21).
  cctv.onClick(() => {
    if (!shown) return;
    const pane = deps.main?.canvas.getBoundingClientRect();
    const g = cctvGoTo(shown, pane?.width || window.innerWidth, pane?.height || window.innerHeight);
    deps.goTo?.(g.x, g.y, g.zoom);
    deps.main?.renderer.setMark(shown, performance.now());
    queue.dismiss();
    close();
  });
  let renderer: Renderer | null = null;
  let camera: Camera | null = null;
  let shown: LiveEvent | null = null;
  let gpuOn = false;
  /** The inset's rect on the main pane: CSS px (the 2D hole) and GL device px (the GPU viewport). */
  let hole: { css: { x: number; y: number; w: number; h: number }; gl: { x: number; y: number; w: number; h: number } } | null = null;

  const placeHole = (): void => {
    const main = deps.main;
    if (!main) return;
    const pane = main.canvas.getBoundingClientRect();
    const box = cctv.canvas.getBoundingClientRect();
    hole = {
      css: { x: box.left - pane.left, y: box.top - pane.top, w: box.width, h: box.height },
      gl: toGlRect(box, pane, renderScale(window.devicePixelRatio, touchScreen())),
    };
    main.renderer.setHole(gpuOn ? hole.css : null);
  };
  const close = (): void => {
    if (shown) cctv.hide();
    shown = null;
    hole = null;
    deps.main?.renderer.setHole(null);
  };

  return {
    push(events, now) {
      if (events.length > 0 && deps.cctvOn?.() !== false) queue.push([...events], now); // the opening's own death isn't replayed after
    },
    frame(now) {
      const ev = deps.cctvOn?.() === false ? null : queue.current(now);
      if (!ev) return close();
      if (!renderer) {
        renderer = new Renderer(cctv.canvas, deps.skin);
        renderer.resize(CCTV_W, CCTV_H, renderScale(window.devicePixelRatio, touchScreen()));
        camera = new Camera({ mapWidth: deps.map.width, mapHeight: deps.map.height, viewportWidth: CCTV_W, viewportHeight: CCTV_H });
      }
      // GPU on: the inset's 2D layer draws only the sprites; its ground is a second viewport on the GPU map
      // The inset draws itself on the CPU (its own base, light and night): the main GPU canvas now renders one pixel per
      // art pixel of the MAIN view (the performance pass, Maddy 2026-10-08), too coarse for an inset at another zoom.
      const wantGpu = false;
      if (wantGpu !== gpuOn) {
        gpuOn = wantGpu;
        renderer.setGpuMode(gpuOn);
        renderer.invalidateBase();
        cctv.setTransparent(gpuOn);
        if (shown) placeHole();
      }
      if (ev !== shown) {
        const f = cctvFrame(ev, CCTV_W, CCTV_H);
        camera!.centerOn(f.cx, f.cy, f.zoom);
        renderer.invalidateBase();
        renderer.setPowerGrid(new Set(deps.powered()));
        cctv.show(cctvLabel(ev), deps.clock());
        shown = ev;
        placeHole();
      }
      renderer.renderFrame(deps.world, camera!, deps.live);
    },
    gpuPass(now) {
      const main = deps.main;
      const gpu = main?.gpu();
      if (!shown || !gpuOn || !gpu || !renderer || !camera || !hole) return;
      const t = gameSec(now);
      gpu.renderInset(hole.gl, camera, CCTV_W, CCTV_H, t, renderer.baseCanvas(), renderer.baseVersion(), deps.live, renderer.emissiveBuildingList(), renderer.headlightBeams());
      main!.smog()?.renderInset(hole.gl, camera, CCTV_W, CCTV_H, now / 1000, deps.live.wind);
    },
  };
}
