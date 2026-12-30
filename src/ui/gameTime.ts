// Game time as the ui reads it: the sun, the night, the renderer and the opening read the clock the host BOUND —
// the running game's own (src/game/clock.ts) — never a second offset. Unbound (tests), a fresh clock at plain wall
// time. Pure but for the binding; no DOM.

import { createGameClock, type GameClock } from '../game/clock';

let bound: GameClock = createGameClock();

/** The host binds the running game's clock (main.ts, once the game exists). */
export function bindGameClock(clock: GameClock): void {
  bound = clock;
}

/** In-game seconds at wall time `wallMs` (default now) on the bound clock. */
export function gameSec(wallMs: number = performance.now()): number {
  return bound.sec(wallMs);
}

/** Move the bound clock FORWARD to the next start of in-game `hour` (0..23) at wall time `wallMs`. */
export function setGameHour(hour: number, wallMs: number = performance.now()): void {
  bound.setHour(hour, wallMs);
}

/** Back to a fresh, unbound clock at plain wall time (tests). */
export function resetGameTime(): void {
  bound = createGameClock();
}
