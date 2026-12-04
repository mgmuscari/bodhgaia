// The route of a followed mover, drawn (Maddy 2026-12-03): a trail of single art pixels from the mover along its
// route, dashed and marching the way it's going — pixels on the art grid, like the fireworks' sparks.
import { describe, expect, it } from 'vitest';
import { routeDots, ROUTE_DOT_EVERY } from '../../src/ui/routeContent';

describe('route dots', () => {
  const W = 20;
  const route = [W * 5 + 4, W * 5 + 5, W * 5 + 6]; // east along row 5
  it('run from the mover along the route, on the art grid', () => {
    const dots = routeDots({ x: 3.5, y: 5.5 }, route, W, 0);
    expect(dots.length).toBeGreaterThan(5);
    for (const d of dots) {
      expect(Number.isInteger(d.x) && Number.isInteger(d.y)).toBe(true); // art pixels
      expect(d.y).toBe(5 * 16 + 8); // along the tile centres
      expect(d.x).toBeGreaterThanOrEqual(3.5 * 16);
      expect(d.x).toBeLessThanOrEqual(6.5 * 16);
    }
  });
  it('march the way it is going', () => {
    const a = routeDots({ x: 3.5, y: 5.5 }, route, W, 0).map((d) => d.x);
    const b = routeDots({ x: 3.5, y: 5.5 }, route, W, 150).map((d) => d.x);
    expect(b[0]!).toBeGreaterThan(a[0]!);
    expect(b[0]! - a[0]!).toBeLessThan(ROUTE_DOT_EVERY);
  });
  it('none without a route', () => {
    expect(routeDots({ x: 3.5, y: 5.5 }, [], W, 0)).toEqual([]);
  });
});
