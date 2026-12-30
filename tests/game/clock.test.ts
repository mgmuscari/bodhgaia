import { describe, it, expect, afterEach } from 'vitest';
import { createGameClock } from '../../src/game/clock';
import { bindGameClock, gameSec, setGameHour, resetGameTime } from '../../src/ui/gameTime';
import { gameClock } from '../../src/ui/lighting';
import { createPowerController } from '../../src/app/power';
import { createEconomyController } from '../../src/app/economy';
import { GameMap } from '../../src/engine/map';
import { ParcelStore } from '../../src/engine/fabric';
import { createTechState } from '../../src/tech/state';
import { TECH_TREE } from '../../src/tech/tree';
import { computeNeighborhoods } from '../../src/civic/neighborhoods';
import { createCivicState } from '../../src/civic/state';

// One game clock, owned by the game (src/game/clock.ts): its offset is its own, so two games in one context never
// share an hour. The ui's gameSec/setGameHour read whichever clock the host bound — not a second offset.

describe('the game clock', () => {
  afterEach(() => resetGameTime());

  it('is wall time until an hour is set, 06:00 at second 0', () => {
    const c = createGameClock();
    expect(c.sec(5000)).toBe(5);
    expect(c.hour(0)).toBe(6);
  });

  it('two clocks keep their own offsets', () => {
    const a = createGameClock();
    const b = createGameClock();
    a.setHour(0, 10_000);
    expect(a.hour(10_000)).toBe(0);
    expect(b.hour(10_000)).toBe(gameClock(10).hour); // untouched: plain wall time
  });

  it('the ui reads the bound clock, and setGameHour moves it', () => {
    const c = createGameClock();
    bindGameClock(c);
    setGameHour(22, 50_000);
    expect(c.hour(50_000)).toBe(22);
    expect(gameClock(gameSec(50_000)).hour).toBe(22);
    resetGameTime(); // back to a fresh unbound clock
    expect(gameSec(5000)).toBe(5);
    expect(c.hour(50_000)).toBe(22); // the game's clock keeps its hour
  });

  it('power and the economy count hours on an injected clock, not the module one', () => {
    const c = createGameClock();
    c.setHour(0, 0); // 18 h ahead of the module clock
    const map = new GameMap(8, 8);
    const parcels = new ParcelStore();
    const power = createPowerController({ map, parcels, publish: () => {}, nowSec: () => c.sec(0), secAt: c.sec });
    expect(power.maybeResolveHour(100)).toBe(false); // same slot on the game's clock (the module clock would agree too)
    const partition = computeNeighborhoods(map);
    let hours = 0;
    const economy = createEconomyController({
      map,
      parcels,
      tech: createTechState(TECH_TREE),
      civic: createCivicState(partition),
      sim: {},
      live: { occupancy: new Map(), landValue: new Map(), policeViolence: new Map() },
      powerGrid: power.grid,
      initial: null,
      autosave: () => {},
      ui: { practiceGranted: () => {}, hourRefreshed: () => void hours++, pulse: () => {} },
      nowSec: () => c.sec(0),
      secAt: c.sec,
    });
    // one game hour later on the game's clock: one economy hour, whatever the module clock says
    bindGameClock(createGameClock()); // a different clock bound: must not be read
    setGameHour(12, 0);
    economy.advance(7_000);
    expect(hours).toBe(1);
  });
});
