// The route of a followed mover, drawn (PURE — pure-ui allowlist; Maddy 2026-12-03: "following a walker, driver,
// train, etc should show the paths associated with them"): a dashed trail of single art pixels from the mover along
// the tiles it has still to go (live/follow.ts followRoute), through their centres, marching the way it's going —
// pixels on the art grid, drawn like the fireworks' sparks.

/** Art pixels between two dots of the trail, and the ms the dashes take to march one pixel on. */
export const ROUTE_DOT_EVERY = 4;
const MARCH_MS = 60;
/** How far ahead the trail is drawn, in tiles. */
export const ROUTE_MAX_TILES = 64;
const ART = 16; // art pixels per tile (camera BASE_TILE)

/** The trail's dots (art-pixel world coords: tile × 16) from `from` (tile coords, the mover's drawn centre) along
 *  `route` (tile indices on a map `W` wide) at time `t` ms. */
export function routeDots(from: { x: number; y: number }, route: readonly number[], W: number, t: number): { x: number; y: number }[] {
  if (route.length === 0) return [];
  const pts: [number, number][] = [[from.x * ART, from.y * ART]];
  for (const i of route.slice(0, ROUTE_MAX_TILES)) {
    const x = i % W;
    pts.push([x * ART + ART / 2, ((i - x) / W) * ART + ART / 2]);
  }
  const out: { x: number; y: number }[] = [];
  let next = Math.floor(t / MARCH_MS) % ROUTE_DOT_EVERY; // distance along the trail of the next dot
  let walked = 0;
  for (let k = 1; k < pts.length; k++) {
    const [ax, ay] = pts[k - 1]!;
    const [bx, by] = pts[k]!;
    const len = Math.hypot(bx - ax, by - ay);
    while (next <= walked + len) {
      const f = len === 0 ? 0 : (next - walked) / len;
      out.push({ x: Math.round(ax + (bx - ax) * f), y: Math.round(ay + (by - ay) * f) });
      next += ROUTE_DOT_EVERY;
    }
    walked += len;
  }
  return out;
}
