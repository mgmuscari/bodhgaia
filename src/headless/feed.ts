// The change feed (headless-sim-bundle.md §2): what the native host needs to draw the city, as typed arrays it can
// read across the bridge without a copy.
//
// Tiles: dirty detection by DIFF, not hooks — each 16×16 chunk's layer slices (the design's six, plus `crossing`:
// a street laid over a track or a highway writes only that layer, and the web draws it) are packed and FNV-hashed, and a
// chunk whose hash moved is emitted. That catches every writer (the fabric's single writers, revival and decay, a
// site rising) without touching the engine or the world hash. The first feed emits every chunk. The map is re-hashed
// only when the game's mapEpoch moved — a sim tick, a power solve, an economy hour, a tool — so at most 10 Hz in
// steady play, and a write from ANY source still appears within one tick (≤ 100 ms of play). It rests on the live
// layer never writing the map (tests/headless/feed.test.ts pins it).
//
// Agents: every mover the web draws, posed exactly as the web poses it (src/ui/framePoses.ts and the renderer's own
// movingPose / trainPoses / pedPose calls), over the whole map. Ids are stable per mover object for the life of the
// game (a WeakMap and a counter), in a Uint32Array — not a float column.
//
// The buffers are reused and grown by doubling, so the steady state allocates nothing; the arrays a feed returns are
// views valid until the next snapshotChanges.

import type { Game } from '../game/game';
import type { GameMap } from '../engine/map';
import { FNV_OFFSET, FNV_PRIME } from '../engine/map';
import { computeFramePoses } from '../ui/framePoses';
import { ambientAlpha, laneOnTile, movingPose, pedPose, streetAt, trainPoses, wandererPose, type Pose } from '../live/poses';
import { LANE } from '../live/geometry';
import { donutPoses, headingVec } from '../ui/sideshowContent';

export const CHUNK = 16;
/** The tile columns, in order (the contract publishes them). */
export const TILE_COLUMNS = ['elev', 'water', 'landCover', 'built', 'deck', 'parcel', 'crossing'] as const;
export const TILE_STRIDE = TILE_COLUMNS.length;
/** Elevation (0..1) quantized to this many steps. */
export const ELEV_STEPS = 1023;
/** The agent columns of the float array, in order. Kind and id are parallel integer arrays. */
export const AGENT_COLUMNS = ['x', 'y', 'hx', 'hy'] as const;
export const AGENT_STRIDE = AGENT_COLUMNS.length;
/** Every mover kind the web draws — the code is the index (the contract publishes the table). Append only. */
export const AGENT_KINDS = [
  'car',
  'cruiser',
  'ped',
  'firetruck',
  'ambulance',
  'van',
  'garbage-truck',
  'pupil',
  'train-loco',
  'train-car',
  'tram-head',
  'tram-car',
  'drone',
  'bird',
  'wanderer',
  'sideshow-car',
] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];
const KIND = Object.fromEntries(AGENT_KINDS.map((k, i) => [k, i])) as Record<AgentKind, number>;

/** The prop columns (static things the web draws on the ground, not movers): a rectangle in tiles. */
export const PROP_COLUMNS = ['x', 'y', 'w', 'h'] as const;
export const PROP_STRIDE = PROP_COLUMNS.length;
/** Every prop kind — the code is the index. Append only. */
export const PROP_KINDS = ['stall', 'collapsed', 'fallen', 'memorial', 'pile', 'fire'] as const;
export type PropKind = (typeof PROP_KINDS)[number];
const PROP = Object.fromEntries(PROP_KINDS.map((k, i) => [k, i])) as Record<PropKind, number>;

/**
 * Every ambient field the web renderer (src/ui/renderer.ts) reads, and where the feed carries it — an agent kind, a
 * prop kind, or why not. tests/headless/feed.test.ts scans the renderer: a field drawn there and missing here fails, so
 * the next thing the web draws can't silently go missing from the headset.
 */
export const RENDER_COVERAGE: Record<string, readonly (AgentKind | PropKind)[] | { excluded: string }> = {
  cars: ['car'],
  cruisers: ['cruiser'],
  peds: ['ped'],
  trucks: ['firetruck'],
  ambulances: ['ambulance'],
  vans: ['van'],
  garbageTrucks: ['garbage-truck'],
  pupils: ['pupil'],
  trains: ['train-loco', 'train-car', 'tram-head', 'tram-car'],
  drones: ['drone'],
  birds: ['bird'],
  wanderer: ['wanderer'],
  gatherings: ['sideshow-car', 'stall'],
  dying: ['collapsed'],
  fallen: ['fallen'],
  memorials: ['memorial'],
  evictedPiles: ['pile'],
  burning: ['fire'],
  camps: { excluded: 'v2: tents are a live mark baked into the base (design: Out of scope)' },
  wear: { excluded: 'v2: live mark' },
  litter: { excluded: 'v2: live mark' },
  skids: { excluded: 'v2: live mark' },
  buildingHealth: { excluded: 'v2: live mark' },
  waterPollution: { excluded: 'v2: live field (tint)' },
  pollution: { excluded: 'v2: live field (smog)' },
  toxic: { excluded: 'v2: live field (smog)' },
  wind: { excluded: 'v2: live field (smog drift)' },
  policeViolence: { excluded: 'an overlay, not the map' },
  flooded: { excluded: 'v2: live field (flood water)' },
  rain: { excluded: 'weather is the host\'s (it has the event)' },
};

export interface Feed {
  /** Dirty chunk indices (row-major over the chunk grid: ⌊ty/16⌋·chunkCols + ⌊tx/16⌋). */
  chunks: Int32Array;
  /** Per dirty chunk, 256 tiles (row-major within the chunk) × TILE_STRIDE columns. Tiles past the map edge are 0. */
  tiles: Uint16Array;
  /** agentCount rows × AGENT_STRIDE: x, y (tiles), hx, hy (heading). */
  agents: Float32Array;
  /** agentCount AGENT_KINDS codes. */
  agentKinds: Uint16Array;
  /** agentCount stable ids (per mover, for the life of the game). */
  agentIds: Uint32Array;
  agentCount: number;
  /** propCount rows × PROP_STRIDE: x, y, w, h (tiles) — stalls, the collapsed and the fallen, memorials, piles, fires. */
  props: Float32Array;
  /** propCount PROP_KINDS codes. */
  propKinds: Uint16Array;
  propCount: number;
  /** True iff the grid was re-solved since the last feed (a 'power' event was drained) — then `powered` holds it. */
  powerChanged: boolean;
  /** When powerChanged: the tile index (y·width + x) of every powered anchor, ascending (a consumer whose anchor is
   *  absent is dark — the web's red pip). Empty otherwise. */
  powered: Int32Array;
  /** JSON of the game's drained events (GameEvent[]): small, rare, fine as JSON. */
  events: string;
}

export interface FeedSource {
  /** The chunk grid. */
  readonly chunkCols: number;
  readonly chunkRows: number;
  snapshotChanges(): Feed;
}

function fnv(block: Uint16Array): number {
  let h = FNV_OFFSET;
  for (let i = 0; i < block.length; i++) {
    const v = block[i]!;
    h = Math.imul(h ^ (v & 0xff), FNV_PRIME);
    h = Math.imul(h ^ (v >>> 8), FNV_PRIME);
  }
  return h >>> 0;
}

/** Pack chunk (cx, cy)'s tiles into `out` (256 × TILE_STRIDE). */
function packChunk(map: GameMap, cx: number, cy: number, out: Uint16Array): void {
  let o = 0;
  for (let dy = 0; dy < CHUNK; dy++) {
    const y = cy * CHUNK + dy;
    for (let dx = 0; dx < CHUNK; dx++) {
      const x = cx * CHUNK + dx;
      if (x >= map.width || y >= map.height) {
        for (let k = 0; k < TILE_STRIDE; k++) out[o++] = 0;
        continue;
      }
      const i = y * map.width + x;
      const e = map.elevation[i]!;
      out[o++] = e <= 0 ? 0 : e >= 1 ? ELEV_STEPS : Math.round(e * ELEV_STEPS);
      out[o++] = map.water[i]!;
      out[o++] = map.landCover[i]!;
      out[o++] = map.built[i]!;
      out[o++] = map.deck[i]!;
      out[o++] = map.parcel[i]!;
      out[o++] = map.crossing[i]!;
    }
  }
}

const grow = <T extends Uint16Array | Int32Array | Float32Array | Uint32Array>(buf: T, need: number, make: (n: number) => T): T => {
  if (buf.length >= need) return buf;
  let n = Math.max(16, buf.length);
  while (n < need) n *= 2;
  return make(n);
};

/** DEV/bench: time the feed's phases (tiles, agents, power). */
export interface FeedProf {
  phase<T>(name: string, fn: () => T): T;
}

export function createFeed(game: Game, prof?: FeedProf): FeedSource {
  const run = <T>(name: string, fn: () => T): T => (prof ? prof.phase(name, fn) : fn());
  const map = game.city.world.map;
  const chunkCols = Math.ceil(map.width / CHUNK);
  const chunkRows = Math.ceil(map.height / CHUNK);
  const nChunks = chunkCols * chunkRows;
  const BLOCK = CHUNK * CHUNK * TILE_STRIDE;
  const hashes = new Uint32Array(nChunks);
  const seen = new Uint8Array(nChunks); // 0: never emitted (the first feed emits every chunk)
  const scratch = new Uint16Array(BLOCK);
  let chunkBuf = new Int32Array(nChunks);
  let tileBuf = new Uint16Array(16 * BLOCK);
  let agentBuf = new Float32Array(1024 * AGENT_STRIDE);
  let kindBuf = new Uint16Array(1024);
  let idBuf = new Uint32Array(1024);
  let poweredBuf = new Int32Array(256);
  let propBuf = new Float32Array(64 * PROP_STRIDE);
  let propKindBuf = new Uint16Array(64);
  let hashedAt = -1; // the mapEpoch the map was last re-hashed at (-1: never)

  const ids = new WeakMap<object, number>();
  let nextId = 1;
  const idOf = (o: object): number => {
    let id = ids.get(o);
    if (id === undefined) {
      id = nextId++ >>> 0;
      ids.set(o, id);
    }
    return id;
  };
  /** Train cells without a per-car mover: an id per (train, cell index). */
  const cellIds = new WeakMap<object, number[]>();
  const cellId = (train: object, k: number): number => {
    let list = cellIds.get(train);
    if (!list) cellIds.set(train, (list = []));
    return (list[k] ??= nextId++ >>> 0);
  };

  const onRoadAt = streetAt(map);
  const laneAt = laneOnTile(map);
  const whole = { x0: 0, y0: 0, x1: map.width, y1: map.height };

  return {
    chunkCols,
    chunkRows,
    snapshotChanges() {
      const events = game.drainEvents();
      // tiles: the chunks whose packed slices changed — re-hashed only when the game's mapEpoch moved
      let dirty = 0;
      const rehash = hashedAt < 0 || game.mapEpoch !== hashedAt;
      if (rehash) hashedAt = game.mapEpoch;
      if (rehash)
        run('tiles', () => {
          for (let c = 0; c < nChunks; c++) {
            packChunk(map, c % chunkCols, Math.floor(c / chunkCols), scratch);
            const h = fnv(scratch);
            if (seen[c] && hashes[c] === h) continue;
            seen[c] = 1;
            hashes[c] = h;
            tileBuf = grow(tileBuf, (dirty + 1) * BLOCK, (n) => {
              const next = new Uint16Array(n);
              next.set(tileBuf);
              return next;
            });
            tileBuf.set(scratch, dirty * BLOCK);
            chunkBuf[dirty++] = c;
          }
        });

      // agents: everything the web draws, posed as the web poses it
      const st = game.live.state;
      const alpha = ambientAlpha(st);
      let n = 0;
      const put = (kind: AgentKind, id: number, p: { x: number; y: number; hx?: number; hy?: number }): void => {
        if (n >= kindBuf.length) {
          const cap = kindBuf.length * 2;
          const a = new Float32Array(cap * AGENT_STRIDE);
          a.set(agentBuf);
          agentBuf = a;
          const k = new Uint16Array(cap);
          k.set(kindBuf);
          kindBuf = k;
          const d = new Uint32Array(cap);
          d.set(idBuf);
          idBuf = d;
        }
        const o = n * AGENT_STRIDE;
        agentBuf[o] = p.x;
        agentBuf[o + 1] = p.y;
        agentBuf[o + 2] = p.hx ?? 0;
        agentBuf[o + 3] = p.hy ?? 0;
        kindBuf[n] = KIND[kind];
        idBuf[n] = id;
        n++;
      };
      run('agents', () => {
        const posed = computeFramePoses(st, whole, alpha, onRoadAt, laneAt);
        for (const { m, pose } of posed.cars) put('car', idOf(m), pose);
        for (const { m, pose } of posed.cruisers) put('cruiser', idOf(m), pose);
        for (const { m, pose } of posed.peds) put('ped', idOf(m), pose);
        const vehicle = (kind: AgentKind, list: readonly object[] | undefined): void => {
          for (const m of list ?? []) put(kind, idOf(m), movingPose(m as never, LANE, alpha));
        };
        vehicle('firetruck', st.trucks);
        vehicle('ambulance', st.ambulances);
        vehicle('van', st.vans);
        vehicle('garbage-truck', st.garbageTrucks);
        for (const pu of st.pupils ?? []) put('pupil', idOf(pu), pedPose(pu as never, onRoadAt, alpha));
        for (const tr of st.trains) {
          const tram = tr.family === 'tram';
          trainPoses(tr, map.width, alpha).forEach((q: Pose, k) => {
            const kind: AgentKind = tram ? (k === 0 ? 'tram-head' : 'tram-car') : k === 0 ? 'train-loco' : 'train-car';
            const car = tr.cars?.[k];
            put(kind, car ? idOf(car) : cellId(tr, k), q);
          });
        }
        for (const d of st.drones ?? []) put('drone', idOf(d), { x: d.x + 0.5, y: d.y + 0.5 });
        for (const f of st.birds)
          for (const b of f.birds)
            put('bird', idOf(b), {
              x: b.x + 0.5,
              y: b.y + 0.5,
              hx: b.vx,
              hy: b.vy,
            });
        if (st.wanderer) put('wanderer', idOf(st.wanderer), wandererPose(st.wanderer, alpha));
      // a sideshow's cars spinning donuts — posed on the game's wall time, as the web poses them on its own
      for (const g of st.gatherings ?? []) {
        if (g.kind !== 'sideshow' || g.leaving) continue;
        donutPoses(g.site, g.cars ?? 1, g.id, game.nowMs).forEach((c, k) => put('sideshow-car', cellId(g, k), { x: c.x, y: c.y, ...headingVec(c.dir8) }));
      }
      });

      // the grid: only after a re-solve (the web re-publishes it on the same event)
      let powered = 0;
      const powerChanged = events.some((e) => e.kind === 'power');
      if (powerChanged) {
        const anchors = [...game.power.grid().poweredAnchors].sort((a, b) => a - b);
        if (anchors.length > poweredBuf.length) {
          let cap = poweredBuf.length;
          while (cap < anchors.length) cap *= 2;
          poweredBuf = new Int32Array(cap);
        }
        poweredBuf.set(anchors);
        powered = anchors.length;
      }

      // props: the static things on the ground
      let np = 0;
      const prop = (kind: PropKind, x: number, y: number, w = 1, h = 1): void => {
        if (np >= propKindBuf.length) {
          const cap = propKindBuf.length * 2;
          const a = new Float32Array(cap * PROP_STRIDE);
          a.set(propBuf);
          propBuf = a;
          const k = new Uint16Array(cap);
          k.set(propKindBuf);
          propKindBuf = k;
        }
        const o = np * PROP_STRIDE;
        propBuf[o] = x;
        propBuf[o + 1] = y;
        propBuf[o + 2] = w;
        propBuf[o + 3] = h;
        propKindBuf[np++] = PROP[kind];
      };
      for (const g of st.gatherings ?? []) {
        if (g.kind !== 'craft-fair') continue; // the four stalls round the bazaar (renderer.ts)
        const { x, y, w, h } = g.site;
        for (const [sx, sy] of [[x + 0.5, y + 0.55], [x + w - 0.5, y + 0.55], [x + 0.5, y + h - 0.45], [x + w - 0.5, y + h - 0.45]] as const) prop('stall', sx, sy, 0, 0);
      }
      for (const d of st.dying ?? []) if (!d.carried) prop('collapsed', d.x, d.y);
      for (const f of st.fallen ?? []) prop('fallen', f.x, f.y);
      for (const m of st.memorials ?? []) prop('memorial', m.x, m.y);
      for (const p of st.evictedPiles ?? []) prop('pile', p.x, p.y);
      for (const b of st.burning ?? []) prop('fire', b.x, b.y, b.w, b.h);

      return {
        chunks: chunkBuf.subarray(0, dirty),
        tiles: tileBuf.subarray(0, dirty * BLOCK),
        agents: agentBuf.subarray(0, n * AGENT_STRIDE),
        agentKinds: kindBuf.subarray(0, n),
        agentIds: idBuf.subarray(0, n),
        agentCount: n,
        props: propBuf.subarray(0, np * PROP_STRIDE),
        propKinds: propKindBuf.subarray(0, np),
        propCount: np,
        powerChanged,
        powered: poweredBuf.subarray(0, powered),
        events: JSON.stringify(events),
      };
    },
  };
}
