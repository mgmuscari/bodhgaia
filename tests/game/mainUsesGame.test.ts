import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

// One rule set (headless-sim-bundle.md, Consequences): main.ts hosts the game — it must not construct what the game
// owns, nor run a rule the game owns (by state ownership: anything writing sim, economy, civic or live state).
// Grep-level, like the architecture guard. Phase B adds: no createRng(seed).fork( beyond 'city-name'/'opening-night'.

const code = fs
  .readFileSync('src/main.ts', 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '');

const CONSTRUCTORS = ['createCity(', 'createSimTick(', 'createLive(', 'createPowerController(', 'createEconomyController(', 'createHealthController('];
const RULES = ['power.recompute(', 'recomputePlantEmitters(', 'startBuild(', 'recordRepair(', 'mourn(', 'stepLearning(', 'displaceFromHomes(', 'handleEvents('];

describe('main.ts hosts the game (phase A)', () => {
  it('builds it with createGame', () => {
    expect(code).toContain('createGame(');
  });
  for (const token of [...CONSTRUCTORS, ...RULES]) {
    it(`never calls ${token}`, () => {
      expect(code.includes(token), `src/main.ts calls ${token}`).toBe(false);
    });
  }
});
