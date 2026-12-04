// App shell: the follow camera (Maddy 2026-12-03: "struggling to find/follow a garbage truck"). Inspect on a moving
// vehicle or person (live/follow.ts pickMover) follows it: each frame the camera centres on where it's drawn, and the
// status line says what it's doing. It stops when the player drags the map (the camera moved but the zoom didn't),
// presses Escape (stop), or the mover is gone. Zooming keeps following.

import type { Camera } from '../ui/camera';
import type { AmbientState } from '../live/types';
import type { GarbageTruck } from '../live/types';
import type { GameMap } from '../engine/map';
import { followLabel, followPoint, followRoute, pickMover, stillOut, type Followed } from '../live/follow';
import { ambientAlpha } from '../live/poses';

export interface FollowDeps {
  camera: Camera;
  state(): AmbientState;
  map(): GameMap;
  /** Life is on (nothing moves otherwise). */
  on(): boolean;
  setStatus(text: string | null): void;
  /** The route to draw from the followed mover (ui/routeContent.ts) — null when nothing is followed. */
  setRoute(route: { from: { x: number; y: number }; tiles: readonly number[] } | null): void;
  /** The follow moved the camera: the map must be redrawn, as after a pan (the view's markDirty). */
  moved(): void;
}

export interface FollowCamera {
  /** A click on tile (tx, ty): follow the mover there and return its status line; null (follow nothing) if none. */
  pick(tx: number, ty: number): string | null;
  /** Once a frame: keep the camera on it, or let it go. */
  frame(): void;
  stop(): void;
  active(): boolean;
}

const HINT = ' · following (drag or Esc to stop)';

export function createFollow(d: FollowDeps): FollowCamera {
  let f: Followed | null = null;
  let set: { x: number; y: number; zoom: number } | null = null; // where the follow last put the camera
  let said: string | null = null;
  const say = (s: string): void => {
    if (s === said) return;
    said = s;
    d.setStatus(s);
  };
  const reset = (): void => {
    if (f) d.setRoute(null);
    f = null;
    set = null;
    said = null;
  };
  /** Let it go, and take "following" off the status line. */
  const stop = (): void => {
    if (f) d.setStatus(null);
    reset();
  };
  return {
    pick(tx, ty) {
      reset(); // the click's own readout replaces the status line
      f = d.on() ? pickMover(d.state(), tx, ty) : null;
      if (!f) return null;
      said = followLabel(f) + HINT;
      return said;
    },
    frame() {
      if (!f) return;
      const { camera } = d;
      if (!d.on() || !stillOut(d.state(), f)) {
        const home = f.kind === 'garbage-truck' && (f.m as GarbageTruck).job === 'back';
        d.setStatus(home ? 'Garbage truck — back at the depot' : null);
        reset();
        return;
      }
      if (set && camera.zoom === set.zoom && (camera.x !== set.x || camera.y !== set.y)) {
        stop(); // the player took the map
        return;
      }
      const p = followPoint(f, ambientAlpha(d.state()));
      const bx = camera.x;
      const by = camera.y;
      camera.centerOn(p.x, p.y);
      if (camera.x !== bx || camera.y !== by) d.moved(); // the map moves with it, not just the sprites (caught in play)
      set = { x: camera.x, y: camera.y, zoom: camera.zoom };
      d.setRoute({ from: p, tiles: followRoute(d.map(), f) }); // the way it still has to go
      say(followLabel(f) + HINT);
    },
    stop,
    active: () => f !== null,
  };
}
