// Sideshows (Maddy 2026-10-21): cars spinning donuts in a crossing — where each car is and which way it faces, at a
// moment, and the tire marks the crossing keeps.
import { describe, it, expect } from 'vitest';
import { donutPoses, skidLevel } from '../../src/ui/sideshowContent';

const site = { x: 9, y: 9, w: 4, h: 4 }; // a 2×2 crossing and its approaches

describe('donuts', () => {
  it('one pose per car, each inside the crossing, facing one of the 8 headings', () => {
    for (const cars of [1, 2, 3, 4]) {
      const ps = donutPoses(site, cars, 7, 1234);
      expect(ps).toHaveLength(cars);
      for (const p of ps) {
        expect(p.x).toBeGreaterThan(site.x + 0.5);
        expect(p.x).toBeLessThan(site.x + site.w - 0.5);
        expect(p.y).toBeGreaterThan(site.y + 0.5);
        expect(p.y).toBeLessThan(site.y + site.h - 0.5);
        expect(Number.isInteger(p.dir8) && p.dir8 >= 0 && p.dir8 < 8).toBe(true);
      }
    }
  });

  it('a car goes all the way round, turning through every heading, within a couple of seconds', () => {
    const dirs = new Set<number>();
    for (let t = 0; t < 2000; t += 40) dirs.add(donutPoses(site, 1, 7, t)[0]!.dir8);
    expect(dirs.size).toBe(8);
  });

  it('is the same at the same moment', () => {
    expect(donutPoses(site, 3, 5, 999)).toEqual(donutPoses(site, 3, 5, 999));
  });
});

describe('tire marks', () => {
  it('show from a light scuff to a dark tangle as they build, and none when faded', () => {
    expect(skidLevel(0)).toBe(0);
    expect(skidLevel(10)).toBe(0);
    expect(skidLevel(40)).toBe(1);
    expect(skidLevel(120)).toBe(2);
    expect(skidLevel(255)).toBe(3);
  });
});

import { skidMarks } from '../../src/ui/snesTileset';
describe('tire-mark art', () => {
  const inked = (level: number, v: number) => {
    const p = skidMarks(level, v);
    let n = 0;
    for (let i = 3; i < p.data.length; i += 4) if (p.data[i]! > 0) n++;
    return n;
  };
  it('more rubber as the marks build, a different tangle per variant', () => {
    for (let v = 0; v < 3; v++) {
      expect(inked(1, v)).toBeGreaterThan(4);
      expect(inked(2, v)).toBeGreaterThan(inked(1, v));
      expect(inked(3, v)).toBeGreaterThan(inked(2, v));
    }
    expect(Buffer.from(skidMarks(3, 0).data).equals(Buffer.from(skidMarks(3, 1).data))).toBe(false);
  });
});

// Headlights on the spinning cars at night (Maddy 2026-10-21 follow-up): each donut car lights the way its body faces,
// so the beams sweep round the crowd. The heading as a vector, for the headlight cast.
import { headingVec } from '../../src/ui/sideshowContent';
import { heading8 } from '../../src/ui/snesAgents';
describe('a donut car’s headlights', () => {
  it('point the way the car is drawn facing, for all 8 headings', () => {
    for (let d = 0; d < 8; d++) {
      const v = headingVec(d);
      expect(heading8(v.hx, v.hy)).toBe(d);
      expect(Math.hypot(v.hx, v.hy)).toBeCloseTo(1);
    }
  });
});

// A screech (Maddy 2026-10-21 follow-up): a sideshow on screen lets out a tire screech every few seconds — distant,
// on the effects bus, the host playing one per screech this schedule puts in the frame.
import { screechesBetween, SCREECH_EVERY_MS } from '../../src/ui/sideshowContent';
import { CUES, CUE_NAMES } from '../../src/audio/sfx';
describe('a sideshow’s screeches', () => {
  it('come every few seconds, about one per SCREECH_EVERY_MS', () => {
    const n = screechesBetween(7, 0, 60_000);
    expect(n).toBeGreaterThanOrEqual(Math.floor(60_000 / SCREECH_EVERY_MS) - 1);
    expect(n).toBeLessThanOrEqual(Math.ceil(60_000 / SCREECH_EVERY_MS) + 1);
  });
  it('counted frame by frame, add up to the whole — none lost or doubled between frames', () => {
    let sum = 0;
    for (let t = 0; t < 60_000; t += 33) sum += screechesBetween(7, t, t + 33);
    expect(sum).toBe(screechesBetween(7, 0, 60_033));
  });
  it('two sideshows screech at different moments', () => {
    const a: number[] = [];
    const b: number[] = [];
    for (let t = 0; t < 20_000; t += 100) {
      if (screechesBetween(1, t, t + 100)) a.push(t);
      if (screechesBetween(2, t, t + 100)) b.push(t);
    }
    expect(a).not.toEqual(b);
  });
  it('is a cue on the effects bus', () => {
    expect(CUE_NAMES).toContain('screech');
    expect(CUES.screech.length).toBeGreaterThan(0);
  });
});
