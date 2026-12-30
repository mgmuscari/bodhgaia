import { describe, it, expect } from 'vitest';
import * as B from '../../src/headless/index';
import { createGame } from '../../src/game/game';
import { createFeed, AGENT_KINDS, AGENT_STRIDE, CHUNK, TILE_STRIDE, TILE_COLUMNS, PROP_KINDS, PROP_STRIDE, RENDER_COVERAGE } from '../../src/headless/feed';
import { donutPoses } from '../../src/ui/sideshowContent';
import fs from 'node:fs';
import { BuiltKind, hashWorld, isRoadKind } from '../../src/engine/fabric';
import { offStreet } from '../../src/live/types';
import { trainPoses } from '../../src/live/poses';
import { saveDigest } from '../../src/save/snapshot';

// The change feed (verification item 6) and the bridge surface. The feed is the host's whole view of the city: the
// chunks whose tiles changed, every agent the web draws, and the events.

const SIZE = 64;
const newGame = () => createGame({ seed: 'bodhi', size: { width: SIZE, height: SIZE }, save: null, caps: {}, startMs: 0 });
const col = (name: (typeof TILE_COLUMNS)[number]) => TILE_COLUMNS.indexOf(name);

describe('the feed: tiles by diff', () => {
  it('the first feed covers every chunk; a feed with nothing changed covers none', () => {
    const feed = createFeed(newGame());
    const first = feed.snapshotChanges();
    expect(first.chunks.length).toBe((SIZE / CHUNK) ** 2);
    expect(first.tiles.length).toBe(first.chunks.length * CHUNK * CHUNK * TILE_STRIDE);
    expect(feed.snapshotChanges().chunks.length).toBe(0);
  });

  it('packs each tile as the map holds it (built, parcel, water; elevation quantized)', () => {
    const g = newGame();
    const map = g.city.world.map;
    const f = createFeed(g).snapshotChanges();
    for (const [x, y] of [[0, 0], [17, 5], [40, 33], [63, 63]] as const) {
      const c = Math.floor(y / CHUNK) * (SIZE / CHUNK) + Math.floor(x / CHUNK);
      const k = [...f.chunks].indexOf(c);
      const o = k * CHUNK * CHUNK * TILE_STRIDE + ((y % CHUNK) * CHUNK + (x % CHUNK)) * TILE_STRIDE;
      const i = map.idx(x, y);
      expect(f.tiles[o + col('built')]).toBe(map.built[i]);
      expect(f.tiles[o + col('parcel')]).toBe(map.parcel[i]);
      expect(f.tiles[o + col('water')]).toBe(map.water[i]);
      expect(f.tiles[o + col('elev')]).toBe(Math.round(map.elevation[i]! * 1023));
    }
  });

  it('a road placed inside a chunk dirties exactly that chunk (and a neighbour only when on its edge)', () => {
    const g = newGame();
    g.economy.wallet.funds = 1_000_000;
    const feed = createFeed(g);
    feed.snapshotChanges();
    const map = g.city.world.map;
    let at: { x: number; y: number } | null = null;
    for (let y = 0; y < SIZE && !at; y++)
      for (let x = 0; x < SIZE && !at; x++) {
        const interior = x % CHUNK >= 2 && x % CHUNK <= 13 && y % CHUNK >= 2 && y % CHUNK <= 13;
        const open = map.built[map.idx(x, y)] === BuiltKind.None && map.water[map.idx(x, y)] === 0;
        const besideRoad = isRoadKind(map.built[map.idx(x + 1, y)]!) || isRoadKind(map.built[map.idx(x - 1, y)]!);
        if (interior && open && besideRoad && g.applyTool(`build-${BuiltKind.RoadStreet}`, x, y).ok) at = { x, y };
      }
    expect(at).not.toBeNull();
    const f = feed.snapshotChanges();
    expect([...f.chunks]).toEqual([Math.floor(at!.y / CHUNK) * (SIZE / CHUNK) + Math.floor(at!.x / CHUNK)]);
  });

  it('catches a writer that is not the tool path: a site the economy raises reappears with its chunk', () => {
    const g = newGame();
    g.economy.wallet.funds = 10_000_000;
    g.city.tech.effort = 100_000;
    const map = g.city.world.map;
    let at = -1;
    for (let y = 2; y < SIZE - 2 && at < 0; y++) for (let x = 2; x < SIZE - 2 && at < 0; x++) if (g.applyTool(`build-${BuiltKind.Pantry}`, x, y).ok) at = map.idx(x, y);
    const feed = createFeed(g);
    feed.snapshotChanges();
    expect(map.built[at]).toBe(BuiltKind.Site);
    for (let h = 0; h < 50 && map.built[at] === BuiltKind.Site; h++) {
      g.city.tech.effort = 100_000;
      g.economy.runHour(); // the economy's finishSite — no tool, no hook
    }
    expect(map.built[at]).toBe(BuiltKind.Pantry);
    const x = at % SIZE;
    const y = Math.floor(at / SIZE);
    expect([...feed.snapshotChanges().chunks]).toContain(Math.floor(y / CHUNK) * (SIZE / CHUNK) + Math.floor(x / CHUNK));
  });

  it('a street laid across a highway writes only the crossing layer — and the feed carries it', () => {
    const g = newGame();
    g.economy.wallet.funds = 1_000_000;
    const map = g.city.world.map;
    const feed = createFeed(g);
    feed.snapshotChanges();
    let at = -1;
    for (let i = 0; i < map.built.length && at < 0; i++) {
      if (map.built[i] !== BuiltKind.RoadHighway) continue;
      const before = map.built[i];
      if (g.applyTool(`build-${BuiltKind.RoadStreet}`, i % SIZE, Math.floor(i / SIZE)).ok && map.built[i] === before && map.crossing[i] !== 0) at = i;
    }
    if (at < 0) return; // no crossable highway in this seed's 64² (the column is still published)
    expect(feed.snapshotChanges().chunks.length).toBeGreaterThan(0);
  });
});

describe('the feed: re-hashed at most once per sim tick (lead: the 10 Hz lever)', () => {
  it('a feed with no sim tick, tool or economy hour since the last one reuses the last diff (no re-hash)', () => {
    const g = newGame();
    const feed = createFeed(g);
    feed.snapshotChanges();
    const map = g.city.world.map;
    const i = map.idx(5, 5);
    map.landCover[i] = (map.landCover[i]! + 1) % 4; // a direct write — no tick, no tool, no hour
    expect(feed.snapshotChanges().chunks.length).toBe(0); // not re-hashed yet
  });

  it('a write from ANY source appears by the next tick\'s feed (≤ 100 ms of play)', () => {
    const g = newGame();
    const feed = createFeed(g);
    g.advance(1000 / 30);
    feed.snapshotChanges();
    const map = g.city.world.map;
    const i = map.idx(37, 21);
    map.landCover[i] = (map.landCover[i]! + 1) % 4; // a direct write, as a future writer outside the tool path would
    const ran = g.ticksRun;
    let t = 1000 / 30;
    let seen = false;
    for (let k = 0; k < 4 && !seen; k++) {
      g.advance((t += 1000 / 30));
      seen = [...feed.snapshotChanges().chunks].includes(Math.floor(21 / CHUNK) * (SIZE / CHUNK) + Math.floor(37 / CHUNK));
    }
    expect(seen).toBe(true);
    expect(g.ticksRun - ran).toBeLessThanOrEqual(1); // within one sim tick
  });
});

describe('the feed gate rests on: the live layer never writes the map', () => {
  it('300 live-only steps (10 s of life, no sim tick, no hour, no solve) leave hashWorld — every feed layer — unchanged', () => {
    const g = newGame();
    for (let k = 1; k <= 60; k++) g.advance((k * 1000) / 30); // a populated street first
    const before = hashWorld(g.city.world); // map.snapshot covers elevation, water, landCover, built, deck, parcel, crossing
    const epoch = g.mapEpoch;
    let t = 2000;
    for (let k = 0; k < 300; k++) g.live.step((t += 1000 / 30));
    expect(g.live.state.cars.length + g.live.state.peds.length).toBeGreaterThan(0); // non-vacuous
    expect(hashWorld(g.city.world)).toBe(before);
    expect(g.mapEpoch).toBe(epoch); // nor did anything bump the epoch
  });

  it('mapEpoch moves on a sim tick, a power solve, an economy hour and a successful tool — not on a refused one', () => {
    const g = newGame();
    g.economy.wallet.funds = 1_000_000;
    let e = g.mapEpoch;
    g.stepSim(1);
    expect(g.mapEpoch).toBeGreaterThan(e);
    e = g.mapEpoch;
    g.power.recompute();
    expect(g.mapEpoch).toBeGreaterThan(e);
    e = g.mapEpoch;
    g.economy.runHour();
    expect(g.mapEpoch).toBeGreaterThan(e);
    e = g.mapEpoch;
    expect(g.applyTool('build-1', -3, -3).ok).toBe(false);
    expect(g.mapEpoch).toBe(e);
    let ok = false;
    for (let y = 2; y < SIZE - 2 && !ok; y++) for (let x = 2; x < SIZE - 2 && !ok; x++) ok = g.applyTool(`build-${BuiltKind.RoadStreet}`, x, y).ok;
    expect(ok).toBe(true);
    expect(g.mapEpoch).toBeGreaterThan(e);
  });
});

describe('the feed: agents', () => {
  it('agentCount is every mover the web draws: cars, cruisers, street peds, service vehicles, pupils, train cells, drones, birds', () => {
    const g = newGame();
    for (let k = 1; k <= 300; k++) g.advance((k * 1000) / 30); // ten seconds of life
    const st = g.live.state;
    const f = createFeed(g).snapshotChanges();
    const trainCells = st.trains.reduce((n, tr) => n + trainPoses(tr, SIZE, 1).length, 0);
    const birds = st.birds.reduce((n, fl) => n + fl.birds.length, 0);
    const expected =
      st.cars.length +
      st.cruisers.length +
      st.peds.filter((p) => !offStreet(p)).length +
      (st.trucks?.length ?? 0) +
      (st.ambulances?.length ?? 0) +
      (st.vans?.length ?? 0) +
      (st.garbageTrucks?.length ?? 0) +
      (st.pupils?.length ?? 0) +
      trainCells +
      (st.drones?.length ?? 0) +
      birds +
      (st.wanderer ? 1 : 0) +
      (st.gatherings ?? []).filter((x) => x.kind === 'sideshow' && !x.leaving).reduce((n, x) => n + donutPoses(x.site, x.cars ?? 1, x.id, 0).length, 0);
    expect(st.cars.length + st.peds.length).toBeGreaterThan(0); // non-vacuous
    expect(f.agentCount).toBe(expected);
    expect(f.agents.length).toBe(expected * AGENT_STRIDE);
    expect(f.agentKinds.length).toBe(expected);
    expect(f.agentIds.length).toBe(expected);
    const kinds = new Set([...f.agentKinds].map((k) => AGENT_KINDS[k]));
    expect(kinds.has('car') || kinds.has('ped')).toBe(true);
  });

  it('ids are unique within a feed and stable across feeds for the same mover', () => {
    const g = newGame();
    for (let k = 1; k <= 150; k++) g.advance((k * 1000) / 30);
    const feed = createFeed(g);
    const a = feed.snapshotChanges();
    const firstIds = new Set(a.agentIds);
    expect(firstIds.size).toBe(a.agentCount);
    const car = g.live.state.cars[0]!;
    const idOf = (f: typeof a) => {
      const st = g.live.state;
      const k = st.cars.indexOf(car);
      return f.agentIds[k]; // cars come first, in list order
    };
    const id1 = idOf(a);
    g.advance(151 * (1000 / 30));
    const b = feed.snapshotChanges();
    if (g.live.state.cars.includes(car)) expect(idOf(b)).toBe(id1);
  });

  it('reuses its buffers: a steady feed returns views over the same memory', () => {
    const g = newGame();
    for (let k = 1; k <= 60; k++) g.advance((k * 1000) / 30);
    const feed = createFeed(g);
    const a = feed.snapshotChanges();
    const b = feed.snapshotChanges();
    expect(b.agents.buffer).toBe(a.agents.buffer);
    expect(b.agentIds.buffer).toBe(a.agentIds.buffer);
  });
});

describe('the feed: the powered anchors (the dark blocks and red pips)', () => {
  it('carries the grid on a feed after it was re-solved, and nothing otherwise', () => {
    const g = newGame();
    g.economy.wallet.funds = 1_000_000;
    const feed = createFeed(g);
    const first = feed.snapshotChanges(); // the birth solve
    expect(first.powerChanged).toBe(true);
    expect([...first.powered].sort((a, b) => a - b)).toEqual([...g.power.grid().poweredAnchors].sort((a, b) => a - b));
    const quiet = feed.snapshotChanges();
    expect(quiet.powerChanged).toBe(false);
    expect(quiet.powered.length).toBe(0);
    let placed = false;
    for (let y = 2; y < SIZE - 4 && !placed; y++) for (let x = 2; x < SIZE - 4 && !placed; x++) placed = g.applyTool(`build-${BuiltKind.CoalPlant}`, x, y).ok;
    expect(placed).toBe(true);
    const after = feed.snapshotChanges(); // the tool path re-solved the grid
    expect(after.powerChanged).toBe(true);
    expect(after.powered.length).toBe(g.power.grid().poweredAnchors.size);
  });
});

describe('the feed covers everything the web renderer draws', () => {
  it('every ambient field src/ui/renderer.ts reads is classified in RENDER_COVERAGE (an agent kind, a prop kind, or why not)', () => {
    const renderer = fs.readFileSync('src/ui/renderer.ts', 'utf8');
    const read = new Set([...renderer.matchAll(/\bambient\.([a-zA-Z]+)/g)].map((m) => m[1]!));
    read.add('cruisers').add('peds'); // drawn from computeFramePoses(ambient, …)
    const missing = [...read].filter((f) => !(f in RENDER_COVERAGE));
    expect(missing, `drawn by the renderer, not in the feed: ${missing.join(', ')}`).toEqual([]);
    for (const [field, cover] of Object.entries(RENDER_COVERAGE)) {
      if (Array.isArray(cover)) for (const k of cover) expect([...AGENT_KINDS, ...PROP_KINDS] as string[], `${field} → ${k}`).toContain(k);
    }
  });

  it('carries the sideshow cars (movers) and the stalls, the collapsed, the fallen, memorials, piles and fires (props)', () => {
    const g = newGame();
    g.advance(1000 / 30);
    const st = g.live.state;
    st.gatherings = [
      { id: 7, kind: 'sideshow', site: { x: 10, y: 10, w: 4, h: 4 }, hood: 0, age: 0, life: 100, leaving: false, cars: 3 } as never,
      { id: 8, kind: 'craft-fair', site: { x: 30, y: 30, w: 3, h: 3 }, hood: 0, age: 0, life: 100, leaving: false } as never,
    ];
    st.dying = [{ x: 5, y: 6, t: 0, from: {} }, { x: 6, y: 6, t: 0, from: {}, carried: true }];
    st.fallen = [{ x: 7, y: 8, t: 0 }];
    st.memorials = [{ x: 9, y: 9, age: 0 }];
    st.evictedPiles = [{ x: 11, y: 12, seed: 1, age: 0 }];
    st.burning = [{ x: 20, y: 21, w: 2, h: 2 }];
    const feed = createFeed(g);
    const f = feed.snapshotChanges();
    const kinds = [...f.propKinds].map((k) => PROP_KINDS[k]);
    expect(kinds.filter((k) => k === 'stall')).toHaveLength(4);
    expect(kinds.filter((k) => k === 'collapsed')).toHaveLength(1); // the one an ambulance carries isn't lying there
    for (const k of ['fallen', 'memorial', 'pile', 'fire'] as const) expect(kinds.filter((x) => x === k)).toHaveLength(1);
    const fire = kinds.indexOf('fire');
    expect([...f.props.subarray(fire * PROP_STRIDE, fire * PROP_STRIDE + 4)]).toEqual([20, 21, 2, 2]);
    const cars = [...f.agentKinds].map((k) => AGENT_KINDS[k]).filter((k) => k === 'sideshow-car');
    expect(cars).toHaveLength(3);
    // their ids are stable feed to feed (per gathering and car; the injected sideshow wouldn't survive a live step)
    const idsOf = (x: typeof f) => [...x.agentIds].filter((_, i) => AGENT_KINDS[x.agentKinds[i]!] === 'sideshow-car');
    const first = idsOf(f);
    expect(new Set(first).size).toBe(3);
    expect(idsOf(feed.snapshotChanges())).toEqual(first);
  });
});

describe('the bridge surface (globalThis.Bodhgaia)', () => {
  it('createWorld → stepSim → save → load round-trips the world hash and the digest', () => {
    const h = B.createWorld('bodhi', SIZE, 0);
    B.stepSim(h, 60);
    const json = B.save(h, 123);
    const h2 = B.load(json, 0);
    expect(B.hash(h2)).toBe(B.hash(h));
    expect(B.digest(h2)).toBe(B.digest(h));
    expect(JSON.parse(B.info(h2))).toMatchObject({ width: SIZE, height: SIZE, chunkCols: SIZE / CHUNK, seed: 'bodhi', tick: 59 });
    B.dispose(h);
    B.dispose(h2);
    expect(() => B.hash(h)).toThrow(/no world/);
  });

  it('applyTool returns 0 or the TOOL_REASONS code the contract names', () => {
    const h = B.createWorld('bodhi', SIZE, 0);
    const reasons = JSON.parse(B.contract()).toolReasons as string[];
    expect(reasons[B.applyTool(h, 'build-1', -5, -5)]).toBe('out-of-bounds');
    expect(reasons[B.applyTool(h, 'nope', 1, 1)]).toBe('unknown-tool');
    expect(reasons[B.applyTool(h, 'inspect', 3, 3)]).toBe('ok');
  });

  it('createWorld takes a mode', () => {
    const a = B.createWorld('bodhi', SIZE, 0, JSON.stringify({ difficulty: 'hard', sandbox: false }));
    const b = createGame({ seed: 'bodhi', size: { width: SIZE, height: SIZE }, save: null, caps: {}, mode: { difficulty: 'hard', sandbox: false }, bornAt: 0 });
    expect(B.digest(a)).toBe(saveDigest(b.capture()));
  });

  it('the contract names every code that crosses: built kinds, agent kinds, columns, reasons, events', () => {
    const c = JSON.parse(B.contract());
    expect(c.bridgeVersion).toBe(B.BRIDGE_VERSION);
    expect(c.bridgeVersion).toBe(1);
    expect(c.tiles.columns.map((x: { name: string }) => x.name)).toEqual([...TILE_COLUMNS]);
    expect(c.agents.columns).toEqual(['x', 'y', 'hx', 'hy']);
    for (const k of ['car', 'cruiser', 'ped', 'firetruck', 'ambulance', 'van', 'garbage-truck', 'train-loco', 'tram-head', 'bird', 'sideshow-car']) expect(c.agents.kinds).toContain(k);
    expect(c.props.columns).toEqual(['x', 'y', 'w', 'h']);
    expect(c.props.kinds).toEqual([...PROP_KINDS]);
    const codes = new Set(c.builtKinds.map((k: { code: number }) => k.code));
    for (const code of Object.values(BuiltKind)) expect(codes.has(code)).toBe(true);
    expect(c.builtKinds.find((k: { code: number }) => k.code === BuiltKind.School).footprint).toEqual({ w: 2, h: 2 });
    expect(c.toolReasons[0]).toBe('ok');
    expect(c.eventKinds).toContain('news');
    expect(c.eventKinds).toContain('live');
    expect(c.powered).toMatchObject({ dtype: 'int32' });
    for (const fn of c.api as string[]) expect(typeof (B as Record<string, unknown>)[fn], fn).toBe('function'); // the list is the truth
  });

  it('snapshotChanges carries the drained events as JSON', () => {
    const h = B.createWorld('bodhi', SIZE, 0);
    const f = B.snapshotChanges(h);
    const ev = JSON.parse(f.events) as { kind: string }[];
    expect(ev.some((e) => e.kind === 'power')).toBe(true);
    expect(JSON.parse(B.snapshotChanges(h).events)).toEqual([]);
  });
});
