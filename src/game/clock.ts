// The game clock: in-game seconds as wall time plus the game's own offset, so the opening can begin a city at night
// (bodhgaia-opening.md) and the day runs on from there. Owned by the game — two games in one context keep their own
// hours. Wall time is always passed in: the clock never reads a timer (a bare JSContext has none).

import { DAYSPEED, gameClock } from '../ui/lighting';

/** Wall seconds in one in-game hour. */
export const HOUR_SEC = (2 * Math.PI) / (DAYSPEED * 24);

export interface GameClock {
  /** In-game seconds at wall time `wallMs`. */
  sec(wallMs: number): number;
  /** The in-game hour 0..23 at wall time `wallMs`. */
  hour(wallMs: number): number;
  /** Move FORWARD to the next start of in-game `hour` (0..23) at wall time `wallMs`. Never backwards: the economy
   *  and the power grid count in-game hours and would stall waiting for a clock that had gone back. */
  setHour(hour: number, wallMs: number): void;
}

/** What a game-side controller tells time by — ONE required dep (power, the economy): in-game seconds at a wall
 *  time, and the wall time of the game's latest advance. Both from the same game's clock; no fallback. */
export interface GameTime {
  secAt(wallMs: number): number;
  now(): number;
}

export function createGameClock(): GameClock {
  let offsetSec = 0;
  const sec = (wallMs: number): number => wallMs / 1000 + offsetSec;
  return {
    sec,
    hour: (wallMs) => gameClock(sec(wallMs)).hour,
    setHour: (hour, wallMs) => {
      const hoursSinceStart = sec(wallMs) / HOUR_SEC; // gameClock reads 06:00 at game second 0
      const hourOfDay = (((6 + hoursSinceStart) % 24) + 24) % 24;
      const ahead = (((hour - hourOfDay) % 24) + 24) % 24; // hours forward to the start of `hour`
      offsetSec += ahead * HOUR_SEC + 1e-6;
    },
  };
}
