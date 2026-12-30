// The build-tools verb: a pure tool system over the fabric single-writers. A tool
// is selected, previewed (no mutation), then applied — spending communal effort
// through the guarded TechState.spend and routing to exactly one fabric writer
// (placeParcel / placeTransport / convertTransport / bulldozeParcel /
// bulldozeTransportAt). Pure module: no DOM, no rng, no Date, no transcendental
// Math — deterministic in (world, tech, action), so it is guard-scanned alongside
// the engine. It imports only from the engine and tech layers, never from ui.

import {
  BuiltKind,
  ParcelStore,
  isBuildingKind,
  isTransportKind,
  canPlaceParcel,
  placeParcel,
  canConvertTransport,
  convertTransport,
  canConvertParcel,
  convertParcel,
  buildOnYard,
  layYardFor,
  canPlaceParklet,
  placeParklet,
  addPlotParking,
  bulldozeParcel,
  bulldozeTransportAt,
  isOpenGround,
  isInteriorRoadLane,
  isOverpassKind,
  canPlaceOverpass,
  placeOverpass,
  removeOverpassAt,
  overpassAt, isCommonsKind, canPlaceBridge, placeBridge } from '../engine/fabric';
import { builtKindName } from '../engine/builtNames';
import { ZoneType, zoneTypeOf } from '../engine/zone';
import type { GameMap } from '../engine/map';
import type { TechState } from '../tech/state';
import { scaleCost, scaleFunds, type CityMode } from '../engine/mode';

/** A tool id: the two always-on tools plus per-kind build/convert tools. */
export type ToolId = 'inspect' | 'bulldoze' | `build-${number}` | `convert-${number}`;

export interface Footprint {
  w: number;
  h: number;
}

export interface ToolDef {
  id: ToolId;
  /** Display name (the toolbar renders `Name · cost`). */
  name: string;
  /** Optional keyboard shortcut. */
  hotkey?: string;
  /** Communal-effort cost to apply (0 = free, e.g. inspect). */
  cost: number;
  /** The BuiltKind a build/convert tool produces (absent for inspect/bulldoze). */
  kind?: BuiltKind;
  /** Building footprint (absent for transport/convert/inspect/bulldoze). */
  footprint?: Footprint;
  /** Its money price, when it isn't `cost × FUNDS_PER_COST` — the city's difficulty scales it to the dollar
   *  (engine/mode.ts; a street's 2 cost units would round straight back at 75%). */
  funds?: number;
}

/** The minimal world a tool reads/writes: the map and its parcel store. */
/** The treasury a tool can draw on (the economy's funds). */
export interface Wallet {
  funds: number;
}

/** Funds per unit of a tool's base cost, for the built fabric. */
export const FUNDS_PER_COST = 40;
/** A bridge span over water costs this many times the same way on land. */
export const BRIDGE_COST_MUL = 3;

/** What a tool costs under the economy: the commons in communal effort, the built fabric in funds. */
export function toolPrice(tool: ToolDef): { effort: number; funds: number } {
  if (tool.kind !== undefined && isCommonsKind(tool.kind)) return { effort: tool.cost, funds: 0 };
  return { effort: 0, funds: tool.funds ?? tool.cost * FUNDS_PER_COST };
}

// ── Ways out of a deficit (Maddy 2026-10-01: "once you run out of funds there's no way to start restoration
// projects"). A broke city still has its people. ──────────────────────────────────────────────────────────

/** Community works neighbours can raise themselves when the treasury can't: community energy, care (the
 *  free-clinic tradition), co-op homes, road diets, clean water — never the profit-making fabric. */
const VOLUNTEER_KINDS: ReadonlySet<number> = new Set([
  BuiltKind.WindTurbine,
  BuiltKind.SolarPlant,
  BuiltKind.EnergyNode,
  BuiltKind.Clinic,
  BuiltKind.FireStation,
  BuiltKind.Library,
  BuiltKind.School,
  BuiltKind.WastewaterWorks,
  BuiltKind.RetentionPond,
  BuiltKind.Shelter,
  BuiltKind.FoodBank,
  BuiltKind.Pantry,
  BuiltKind.CoopHousing,
  BuiltKind.ADU,
  BuiltKind.Commune,
  BuiltKind.TinyHomes,
  BuiltKind.QuietStreet,
  BuiltKind.BikePath,
  BuiltKind.Promenade,
  BuiltKind.PlantedMedian,
]);
/** Dollars of work one unit of effort stands in for (volunteer labour is dearer than tending a garden). */
export const VOLUNTEER_DOLLARS_PER_EFFORT = 20;
/** Funds credited per freeway tile torn out — well under the $200 a tile costs to build, so there's no
 *  build-and-salvage loop; the lasting win is the upkeep that stops. */
export const FREEWAY_SALVAGE = 60;

/** Effort per tile to demolish a building that has no build tool of its own (apartments, projects, offices…). */
const DEMOLITION_PER_TILE: Readonly<Partial<Record<ZoneType, number>>> = {
  [ZoneType.Residential]: 4,
  [ZoneType.Commercial]: 6,
  [ZoneType.Civic]: 12,
  [ZoneType.Industrial]: 6,
};

/** The community effort it takes to tear a building down (Maddy 2026-10-07: "it should cost effort to bulldoze
 *  housing, civic services and commercial. half cost of effort for industrial"): the building's own build price,
 *  in effort — or, with no build tool, a per-zone price × its footprint — and half that for industry. 0 for
 *  anything outside those zones (roads, lots, the precinct), which keep their ordinary price. */
function demolitionEffort(world: ToolWorld, x: number, y: number, kind: number): number {
  const zone = zoneTypeOf(kind);
  const perTile = DEMOLITION_PER_TILE[zone];
  if (perTile === undefined) return 0;
  const pid = world.map.parcel[world.map.idx(x, y)]!;
  const area = pid !== 0 ? world.parcels.get(pid - 1).width * world.parcels.get(pid - 1).height : 1;
  const base = toolDef(`build-${kind}`)?.cost ?? perTile * area;
  return zone === ZoneType.Industrial ? Math.ceil(base / 2) : base;
}

/** The kind a bulldoze at (x, y) would remove (an overpass deck first, then a parcel, then the tile). */
function bulldozeTarget(world: ToolWorld, x: number, y: number): number {
  const { map, parcels } = world;
  const deck = overpassAt(map, x, y);
  if (deck !== 0) return deck;
  const pid = map.parcel[map.idx(x, y)]!;
  return pid !== 0 ? parcels.get(pid - 1).kind : map.getBuilt(x, y);
}

/** What this use of the tool costs here and now, given the treasury: the sticker price, except freeway
 *  removal pays salvage, and volunteer works take funds first and the shortfall in effort. Funds may come
 *  back negative (a credit). */
export function chargeFor(world: ToolWorld, tool: ToolDef, x: number, y: number, wallet: Wallet): { effort: number; funds: number } {
  const c = chargeHere(world, tool, x, y, wallet);
  // a span over water costs BRIDGE_COST_MUL× the way on land
  const bridging = tool.id.startsWith('build-') && tool.kind !== undefined && isTransportKind(tool.kind) &&
    world.map.inBounds(x, y) && world.map.water[world.map.idx(x, y)] !== 0;
  return bridging ? { effort: c.effort * BRIDGE_COST_MUL, funds: c.funds * BRIDGE_COST_MUL } : c;
}

/** What `tool` costs at (x, y), before any bridge premium. */
function chargeHere(world: ToolWorld, tool: ToolDef, x: number, y: number, wallet: Wallet): { effort: number; funds: number } {
  if (tool.id.startsWith('build-') && isSiteKind(tool.kind)) return { effort: 0, funds: 0 }; // paid as it rises
  const sticker = toolPrice(tool);
  const volunteer = tool.kind !== undefined && VOLUNTEER_KINDS.has(tool.kind);
  if (tool.id === 'bulldoze') {
    const target = bulldozeTarget(world, x, y);
    if (target === BuiltKind.RoadHighway || target === BuiltKind.RoadRamp) return { effort: 0, funds: -FREEWAY_SALVAGE };
    // the bulldozer is paid from the treasury — a broke city can tear out only its freeways (Maddy 2026-10-13) —
    // and tearing down where people live, are cared for or trade takes the community's effort as well
    return { effort: demolitionEffort(world, x, y, target), funds: sticker.funds };
  }
  if (!volunteer || sticker.funds <= wallet.funds) return sticker;
  const paid = Math.max(0, wallet.funds);
  return { effort: sticker.effort + Math.ceil((sticker.funds - paid) / VOLUNTEER_DOLLARS_PER_EFFORT), funds: paid };
}

export interface ToolWorld {
  map: GameMap;
  parcels: ParcelStore;
}

/** First blocking reason a preview/apply found (absent when valid/ok). */
export type ToolReason =
  | 'unknown-tool'
  | 'out-of-bounds'
  | 'occupied'
  | 'invalid-target'
  | 'funds'
  | 'not-an-interior-lane'
  | 'nothing-to-bulldoze'
  | 'needs-yard'
  | 'needs-kerb'
  | 'effort';

export interface PreviewResult {
  valid: boolean;
  reason?: ToolReason;
}

export interface ApplyResult {
  ok: boolean;
  reason?: ToolReason;
  /** Inspect-only: a human-readable line describing the tile. */
  info?: string;
  /** A work laid as a construction site: what it will become, where, its cost, and how it's paid as it rises — the
   *  commons in effort, a civic building from the treasury. */
  site?: { kind: BuiltKind; x: number; y: number; cost: number; name: string; pay: 'effort' | 'funds'; effort?: number };
}

/** Civic buildings go up as sites too, paid from the treasury as they rise (Maddy 2026-10-08). */
const CIVIC_SITE_KINDS: ReadonlySet<number> = new Set([
  BuiltKind.School,
  BuiltKind.Library,
  BuiltKind.Precinct,
  BuiltKind.FireStation,
  BuiltKind.SanitationDepot,
  BuiltKind.Clinic,
  BuiltKind.Civic,
]);

/** A work that goes up as a construction site (Maddy 2026-10-08): a commons work (a lot of its own — the parklet sits
 *  on the kerb and stays immediate), paid in effort, or a civic building, paid in funds. */
export function isSiteKind(kind: number | undefined): boolean {
  if (kind === undefined) return false;
  return CIVIC_SITE_KINDS.has(kind) || (kind !== BuiltKind.Parklet && isCommonsKind(kind) && isBuildingKind(kind));
}

const BULLDOZE_COST = 1;

// Per-kind build metadata for the tech-granted kinds: transit 5..9 (transport
// tools, no footprint, 3..6/tile) and buildings 48..60 (parcels, fixed footprint,
// 8..30 by size/role). Costs are placeholder economy values (balancing is a later
// feature); footprints are fixed per kind (PRD: parklet 1x1, garden up to 2x2).
interface BuildEntry {
  label: string;
  cost: number;
  footprint?: Footprint;
}

const BUILD_TABLE: Readonly<Record<number, BuildEntry>> = {
  // Classic primitives — always buildable (the original city tools), see
  // CLASSIC_BUILD_KINDS. Roads/rail are transport (drag-paint lines, no
  // footprint); R/C/I/Civic plop a density-1 base parcel the sim then grows.
  [BuiltKind.RoadStreet]: { label: 'Street', cost: 2 },
  [BuiltKind.RoadAvenue]: { label: 'Avenue', cost: 3 },
  [BuiltKind.RoadHighway]: { label: 'Highway', cost: 5 },
  [BuiltKind.Rail]: { label: 'Rail', cost: 4 },
  [BuiltKind.ParkingLot]: { label: 'Parking Lot', cost: 3, footprint: { w: 1, h: 1 } }, // a lot tile; neighbours join one lot
  [BuiltKind.HouseSingle]: { label: 'Residential', cost: 4, footprint: { w: 1, h: 1 } },
  [BuiltKind.CommercialStrip]: { label: 'Commercial', cost: 6, footprint: { w: 1, h: 1 } },
  [BuiltKind.Industrial]: { label: 'Industrial', cost: 6, footprint: { w: 1, h: 1 } },
  [BuiltKind.Civic]: { label: 'Civic', cost: 12, footprint: { w: 2, h: 2 } },
  [BuiltKind.FireStation]: { label: 'Fire Station', cost: 14, footprint: { w: 2, h: 2 } },
  [BuiltKind.SanitationDepot]: { label: 'Sanitation Depot', cost: 12, footprint: { w: 2, h: 2 } },
  [BuiltKind.Clinic]: { label: 'Clinic', cost: 14, footprint: { w: 2, h: 2 } },
  [BuiltKind.Library]: { label: 'Library', cost: 12, footprint: { w: 2, h: 2 } },
  [BuiltKind.School]: { label: 'School', cost: 16, footprint: { w: 2, h: 2 } },
  // Power plants (SC2000 tier). Coal/Gas/Hydro/Nuclear are always-buildable classics
  // (added to CLASSIC_BUILD_KINDS); Wind/Solar/Fusion are tech-granted (Solarpunk).
  [BuiltKind.CoalPlant]: { label: 'Coal Plant', cost: 40, footprint: { w: 3, h: 3 } },
  [BuiltKind.GasPlant]: { label: 'Gas Plant', cost: 45, footprint: { w: 3, h: 3 } },
  [BuiltKind.HydroPlant]: { label: 'Hydro Plant', cost: 40, footprint: { w: 2, h: 2 } },
  [BuiltKind.NuclearPlant]: { label: 'Nuclear Plant', cost: 90, footprint: { w: 4, h: 4 } },
  [BuiltKind.WindTurbine]: { label: 'Wind Turbine', cost: 18, footprint: { w: 1, h: 1 } },
  [BuiltKind.SolarPlant]: { label: 'Solar Plant', cost: 55, footprint: { w: 3, h: 3 } },
  [BuiltKind.FusionPlant]: { label: 'Fusion Plant', cost: 150, footprint: { w: 4, h: 4 } },
  // Transit (transport tools)
  [BuiltKind.BikePath]: { label: 'Bike Path', cost: 3 },
  [BuiltKind.Streetcar]: { label: 'Streetcar', cost: 6 },
  [BuiltKind.QuietStreet]: { label: 'Quiet Street', cost: 4 },
  [BuiltKind.ElevatedRail]: { label: 'Elevated Rail', cost: 6 },
  [BuiltKind.Promenade]: { label: 'Promenade', cost: 4 },
  // Buildings (parcels)
  [BuiltKind.Parklet]: { label: 'Parklet', cost: 8, footprint: { w: 1, h: 1 } },
  [BuiltKind.Park]: { label: 'Pocket Park', cost: 6, footprint: { w: 1, h: 1 } }, // built on open land, or rezoned from a lot
  [BuiltKind.CommunityGarden]: { label: 'Community Garden', cost: 14, footprint: { w: 2, h: 2 } },
  [BuiltKind.CompostHub]: { label: 'Compost Hub', cost: 10, footprint: { w: 1, h: 1 } },
  [BuiltKind.VerticalFarm]: { label: 'Vertical Farm', cost: 22, footprint: { w: 2, h: 2 } },
  [BuiltKind.WastewaterWorks]: { label: 'Wastewater Works', cost: 24, footprint: { w: 2, h: 2 } },
  [BuiltKind.RetentionPond]: { label: 'Retention Pond', cost: 16, footprint: { w: 2, h: 2 } },
  [BuiltKind.Shelter]: { label: 'Mutual-Aid Shelter', cost: 14, footprint: { w: 2, h: 2 } },
  [BuiltKind.UrbanFarm]: { label: 'Urban Farm', cost: 16, footprint: { w: 2, h: 2 } },
  [BuiltKind.FoodBank]: { label: 'Food Bank', cost: 14, footprint: { w: 2, h: 2 } },
  [BuiltKind.Pantry]: { label: 'Food Pantry', cost: 6, footprint: { w: 1, h: 1 } },
  [BuiltKind.EnergyNode]: { label: 'Energy Node', cost: 16, footprint: { w: 1, h: 1 } },
  [BuiltKind.AINode]: { label: 'AI Node', cost: 26, footprint: { w: 1, h: 1 } },
  [BuiltKind.ADU]: { label: 'Accessory Dwelling', cost: 10, footprint: { w: 1, h: 1 } },
  [BuiltKind.CoopHousing]: { label: 'Co-op Housing', cost: 20, footprint: { w: 2, h: 2 } },
  [BuiltKind.Commune]: { label: 'Commune', cost: 30, footprint: { w: 3, h: 3 } },
  [BuiltKind.Bazaar]: { label: 'Bazaar', cost: 18, footprint: { w: 2, h: 2 } },
  [BuiltKind.MakerSpace]: { label: 'Maker Space', cost: 18, footprint: { w: 2, h: 2 } },
  [BuiltKind.HealingCommons]: { label: 'Healing Commons', cost: 28, footprint: { w: 3, h: 3 } },
  [BuiltKind.TinyHomes]: { label: 'Tiny-Home Village', cost: 16, footprint: { w: 2, h: 2 } },
};

// Conversion tools keyed by TARGET kind. The transport targets are TRANSPORT_CONVERT_TARGETS
// ({Street, Avenue, BikePath, Streetcar, QuietStreet, Promenade}, from any transport tile) plus the
// planted median, costs 2..4/tile (cheaper than fresh build — a road diet
// reuses the roadbed). The building targets are the rezoning greens (Park,
// RewildedLand): an in-place depave of any alive building parcel (see convertParcel).
interface ConvertEntry {
  label: string;
  cost: number;
}

const CONVERT_TABLE: Readonly<Record<number, ConvertEntry>> = {
  [BuiltKind.RoadStreet]: { label: 'Convert to Street', cost: 3 },
  [BuiltKind.RoadAvenue]: { label: 'Convert to Avenue', cost: 4 },
  [BuiltKind.BikePath]: { label: 'Convert to Bike Path', cost: 2 },
  [BuiltKind.Streetcar]: { label: 'Convert to Streetcar', cost: 4 },
  [BuiltKind.QuietStreet]: { label: 'Convert to Quiet Street', cost: 2 },
  [BuiltKind.Promenade]: { label: 'Convert to Promenade', cost: 3 },
  [BuiltKind.PlantedMedian]: { label: 'Plant Median', cost: 3 },
  [BuiltKind.Park]: { label: 'Rezone: Park', cost: 6 },
  [BuiltKind.RewildedLand]: { label: 'Rezone: Rewilded Land', cost: 4 },
};

// Ascending target order for deterministic toolbar layout.
const CONVERT_TARGETS: readonly number[] = Object.keys(CONVERT_TABLE)
  .map(Number)
  .sort((a, b) => a - b);

// The classic city primitives — always buildable regardless of tech, in stable
// layout order: the four roads/rail, then the R/C/I/Civic base zones. These are
// the "original" tools; the tech tree LAYERS its kinds on top (availableTools).
const CLASSIC_BUILD_KINDS: readonly BuiltKind[] = [
  BuiltKind.RoadStreet,
  BuiltKind.RoadAvenue,
  BuiltKind.RoadHighway,
  BuiltKind.Rail,
  BuiltKind.ParkingLot,
  BuiltKind.HouseSingle,
  BuiltKind.CommercialStrip,
  BuiltKind.Industrial,
  BuiltKind.Civic,
  BuiltKind.FireStation,
  BuiltKind.SanitationDepot,
  BuiltKind.Clinic,
  BuiltKind.Library,
  BuiltKind.School,
  // SC2000 legacy power — the dirty/centralized plants, buildable from the start.
  BuiltKind.CoalPlant,
  BuiltKind.GasPlant,
  BuiltKind.HydroPlant,
  BuiltKind.NuclearPlant,
];
const CLASSIC_BUILD_SET: ReadonlySet<number> = new Set(CLASSIC_BUILD_KINDS);

/** True iff `to` is a tech-granted transit kind (5..9) vs a classic kind (1..4). */
function isTechTarget(to: number): boolean {
  return to >= 5 && to <= 9;
}

/**
 * Resolve a tool id to its definition from the cost tables — grant-agnostic
 * (availableTools layers the grant gating on top). Returns undefined for an id
 * whose kind has no table entry (e.g. a non-convertible target).
 */
export function toolDef(id: ToolId): ToolDef | undefined {
  if (id === 'inspect') return { id, name: 'Inspect', hotkey: 'i', cost: 0 };
  if (id === 'bulldoze') return { id, name: 'Bulldoze', hotkey: 'x', cost: BULLDOZE_COST };
  if (id.startsWith('build-')) {
    const k = Number(id.slice('build-'.length));
    const e = BUILD_TABLE[k];
    if (!e) return undefined;
    return { id, name: e.label, cost: e.cost, kind: k as BuiltKind, footprint: e.footprint };
  }
  if (id.startsWith('convert-')) {
    const to = Number(id.slice('convert-'.length));
    const e = CONVERT_TABLE[to];
    if (!e) return undefined;
    return { id, name: e.label, cost: e.cost, kind: to as BuiltKind };
  }
  return undefined;
}

/**
 * The tools available given `tech`'s grants, in a stable order: inspect, bulldoze,
 * the always-on CLASSIC primitives (roads/rail + R/C/I/Civic base zones), then one
 * build tool per granted kind (ascending kind, classics de-duped), then the
 * conversion tools (ascending target). Conversion gating is three-branch: a building target (the
 * rezoning greens 61/62) needs its kind granted; a tech transit target (5..9) needs
 * its kind granted; a classic road target (1..4) needs the `road-diets` capability
 * (the PRD road diet / boulevard reversal the tree never grants as a kind).
 */
export function availableTools(tech: TechState): ToolDef[] {
  const out: ToolDef[] = [toolDef('inspect')!, toolDef('bulldoze')!];

  // Classic primitives first — always present, in their fixed layout order.
  for (const k of CLASSIC_BUILD_KINDS) out.push(toolDef(`build-${k}`)!);

  // Then the tech-granted build kinds (ascending), skipping any classic kind a
  // node might also grant (none today) so a kind never appears twice.
  const granted = [...tech.grantedKinds()].sort((a, b) => a - b);
  for (const k of granted) {
    if (CLASSIC_BUILD_SET.has(k)) continue;
    const def = toolDef(`build-${k}`);
    if (def) out.push(def);
  }

  for (const to of CONVERT_TARGETS) {
    const ok = isBuildingKind(to)
      ? tech.grantedKinds().has(to as BuiltKind) // rezoning green (61/62): kind-gated
      : isTechTarget(to)
        ? tech.grantedKinds().has(to as BuiltKind) // transit (5..9): kind-gated
        : tech.effects().roadConversions; // classic road (1..4): Road Diets
    if (ok) out.push(toolDef(`convert-${to}`)!);
  }

  return out;
}

/** Geometry-only validity of `tool` at (x, y) — the predicate, no effort, no mutation. */
function geometryValid(world: ToolWorld, tool: ToolDef, x: number, y: number): PreviewResult {
  const { map } = world;
  if (tool.id === 'inspect') return { valid: true };

  if (!map.inBounds(x, y)) return { valid: false, reason: 'out-of-bounds' };

  if (tool.id === 'bulldoze') {
    const built = map.built[map.idx(x, y)]!;
    if (isOpenGround(built)) return { valid: false, reason: 'nothing-to-bulldoze' };
    return { valid: true };
  }

  if (tool.id.startsWith('convert-')) {
    // A building target (rezoning green) rezones a parcel; a transport target
    // converts a road/rail tile. Dispatch on the kind so each routes to its own
    // single-writer predicate.
    const ok = isBuildingKind(tool.kind!)
      ? canConvertParcel(map, world.parcels, x, y, tool.kind!)
      : canConvertTransport(map, x, y, tool.kind!);
    if (!ok) return { valid: false, reason: 'invalid-target' };
    // A planted median may only replace an interior two-way `through` lane of a 3-wide road —
    // never a carriageway (would break the one-way lane) or a 1-wide road. The lane classifier
    // is the single source of that geometry (canConvertTransport only checks the kind pair).
    if (tool.kind === BuiltKind.PlantedMedian && !isInteriorRoadLane(map, x, y)) {
      return { valid: false, reason: 'not-an-interior-lane' };
    }
    return { valid: true };
  }

  // build-*
  const kind = tool.kind!;
  // a parklet goes on a road, in place of its kerb (Maddy 2026-10-08)
  if (kind === BuiltKind.Parklet) return canPlaceParklet(map, x, y) ? { valid: true } : { valid: false, reason: 'needs-kerb' };
  if (isBuildingKind(kind)) {
    // an accessory dwelling is a backyard cottage: it goes IN a house's back yard, not on new land
    if (kind === BuiltKind.ADU) return map.built[map.idx(x, y)] === BuiltKind.Yard ? { valid: true } : { valid: false, reason: 'needs-yard' };
    const fp = tool.footprint!;
    if (!canPlaceParcel(map, x, y, fp.w, fp.h)) return { valid: false, reason: 'occupied' };
    return { valid: true };
  }
  // transport build — an elevated kind (rail/promenade) targeting a road DECKS an overpass over it
  // (grade-separated); otherwise it places at grade on empty land.
  if (isOverpassKind(kind) && canPlaceOverpass(map, x, y, kind)) return { valid: true };
  return canPlaceBridge(map, x, y, kind) // over water it bridges (Maddy 2026-10-08)
    ? { valid: true }
    : { valid: false, reason: 'occupied' };
}

/**
 * Preview `tool` at (x, y): the exact predicate applyTool uses before it mutates —
 * geometry first (so an occupied/invalid tile reports that), then affordability.
 * Pure: reads world + tech, writes nothing. Inspect is always valid (and free).
 */
export function previewTool(
  world: ToolWorld,
  tech: TechState,
  tool: ToolDef,
  x: number,
  y: number,
  wallet?: Wallet,
): PreviewResult {
  const g = geometryValid(world, tool, x, y);
  if (!g.valid) return g;
  if (!wallet) {
    // no economy attached: the original single-purse pricing (effort for everything) — a site pays as it rises
    if (tool.cost > tech.effort && !(tool.id.startsWith('build-') && isSiteKind(tool.kind))) return { valid: false, reason: 'effort' };
    return { valid: true };
  }
  const price = chargeFor(world, tool, x, y, wallet);
  if (price.effort > tech.effort) return { valid: false, reason: 'effort' };
  if (price.funds > 0 && price.funds > wallet.funds) return { valid: false, reason: 'funds' };
  return { valid: true };
}

/** Human label for a parcel's RCI zone class (empty for non-zone greens/parking). */
const ZONE_LABEL: Readonly<Record<number, string>> = {
  [ZoneType.Residential]: 'Residential',
  [ZoneType.Commercial]: 'Commercial',
  [ZoneType.Industrial]: 'Industrial',
  [ZoneType.Civic]: 'Civic',
};

/**
 * Human-readable inspect readout for the dock status line: NAMES what's under the
 * cursor and gives real info instead of an id number. Open land, named transport,
 * or — for a building — its name, zone class, density tier, and condition percent.
 * The host appends LIVE samples (population / land value / traffic / smog) it reads
 * from the ambient layer; this pure core covers the seeded world. Pure — reads the
 * map + parcel store, mutates nothing — and exported so the formatting is unit-tested.
 */
export function inspectReadout(world: ToolWorld, x: number, y: number): string {
  const { map, parcels } = world;
  if (!map.inBounds(x, y)) return `Out of bounds · (${x}, ${y})`;
  const i = map.idx(x, y);
  const built = map.built[i]!;
  if (built === 0) return `Open land · (${x}, ${y})`;
  if (isTransportKind(built)) return `${builtKindName(built as BuiltKind)} · (${x}, ${y})`;

  const pid = map.parcel[i]!;
  const name = builtKindName(built as BuiltKind);
  const pct = pid !== 0 ? Math.round((parcels.conditionAt(pid - 1) / 255) * 100) : 100;
  const zone = ZONE_LABEL[zoneTypeOf(built)];
  if (zone === undefined) return `${name} · ${pct}% · (${x}, ${y})`; // greens / parking
  const density = pid !== 0 ? parcels.densityAt(pid - 1) : 1;
  return `${name} · ${zone} · density ${density} · ${pct}% · (${x}, ${y})`;
}

/**
 * Apply `tool` at (x, y): validate (geometry + effort), debit the cost through the
 * guarded TechState.spend, then route to exactly one fabric single-writer. Returns
 * { ok: false, reason } without mutating anything when invalid. Inspect is the
 * exception — it returns info with no cost and no mutation. Deterministic in
 * (world, tech, action).
 */
export function applyTool(
  world: ToolWorld,
  tech: TechState,
  tool: ToolDef,
  x: number,
  y: number,
  wallet?: Wallet,
): ApplyResult {
  if (tool.id === 'inspect') return { ok: true, info: inspectReadout(world, x, y) };

  const p = previewTool(world, tech, tool, x, y, wallet);
  if (!p.valid) return { ok: false, reason: p.reason };

  // Pay first — effort through the guarded single-writer, funds from the wallet. previewTool already
  // proved the geometry valid and the purse sufficient, so the fabric writer below cannot fail after it.
  if (wallet) {
    const price = chargeFor(world, tool, x, y, wallet);
    if (!tech.spend(price.effort)) return { ok: false, reason: 'effort' };
    wallet.funds -= price.funds;
  } else if (!(tool.id.startsWith('build-') && isSiteKind(tool.kind)) && !tech.spend(tool.cost)) return { ok: false, reason: 'effort' };

  const { map, parcels } = world;
  if (tool.id === 'bulldoze') {
    // An overpass deck comes down FIRST (leaving the road below), so one bulldoze removes the
    // overpass and a second removes the road — you can demolish a deck without losing the street.
    if (overpassAt(map, x, y) !== 0) {
      removeOverpassAt(map, x, y);
      return { ok: true };
    }
    const pid = map.parcel[map.idx(x, y)]!;
    // what the bulldozer clears is left a vacant lot that grows back (Maddy 2026-10-13)
    if (pid !== 0) bulldozeParcel(map, parcels, pid - 1);
    else bulldozeTransportAt(map, x, y);
    return { ok: true };
  }
  if (tool.id.startsWith('convert-')) {
    // Mirror geometryValid's dispatch: a building target rezones the parcel in
    // place, a transport target converts the tile. previewTool already proved the
    // geometry, so the chosen writer cannot fail after the debit.
    if (isBuildingKind(tool.kind!)) convertParcel(map, parcels, x, y, tool.kind!);
    else convertTransport(map, x, y, tool.kind!);
    return { ok: true };
  }
  // build-*
  const kind = tool.kind!;
  if (kind === BuiltKind.Parklet) {
    placeParklet(map, x, y); // on the road's kerb, in its deck
  } else if (kind === BuiltKind.ADU) {
    buildOnYard(map, parcels, x, y, kind); // the yard's lot becomes the cottage's
  } else if (isSiteKind(kind)) {
    // a commons work goes up as a site; the city raises it as the commons pays (economy buildProject)
    const fp = tool.footprint!;
    const site = placeParcel(map, parcels, { x, y, width: fp.w, height: fp.h, kind: BuiltKind.Site });
    addPlotParking(map, parcels, site, kind); // a big workplace comes with a lot at its door
    if (isCommonsKind(kind)) return { ok: true, site: { kind, x, y, cost: tool.cost, name: tool.name, pay: 'effort' } };
    // a civic building is paid from the treasury — unless the city can't cover it, when a community work (clinic,
    // fire station…) rises on volunteer effort instead (the ways out of a deficit, 2026-10-01)
    const full = tool.funds ?? tool.cost * FUNDS_PER_COST;
    if (wallet && wallet.funds < full && VOLUNTEER_KINDS.has(kind))
      return { ok: true, site: { kind, x, y, cost: tool.cost, name: tool.name, pay: 'effort', effort: Math.ceil(full / VOLUNTEER_DOLLARS_PER_EFFORT) } };
    return { ok: true, site: { kind, x, y, cost: tool.cost, name: tool.name, pay: 'funds' } };
  } else if (isBuildingKind(kind)) {
    const fp = tool.footprint!;
    const built = placeParcel(map, parcels, { x, y, width: fp.w, height: fp.h, kind });
    if (kind === BuiltKind.HouseSingle) layYardFor(map, parcels, x, y); // a house comes with its back yard
    addPlotParking(map, parcels, built); // a big workplace comes with a lot at its door
  } else if (isOverpassKind(kind) && canPlaceOverpass(map, x, y, kind)) {
    placeOverpass(map, x, y, kind); // deck an overpass over the road below (grade-separated)
  } else {
    placeBridge(map, x, y, kind); // on land the ordinary placement; over water, a bridge span
  }
  return { ok: true };
}

/** A tool at the city's difficulty: its cost units (effort, a site's bill) and its money price scaled (engine/mode.ts).
 *  The one pricing rule — the dock's menu and the game's applyTool both read it. */
export function pricedTool<T extends ToolDef | undefined>(def: T, mode: CityMode | undefined): T {
  if (!def || !mode || mode.difficulty === 'standard') return def;
  return { ...def, cost: scaleCost(def.cost, mode), funds: scaleFunds(def.funds ?? def.cost * FUNDS_PER_COST, mode) };
}
