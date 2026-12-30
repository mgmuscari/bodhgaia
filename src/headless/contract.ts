// The bridge contract (headless-sim-bundle.md §2, Consequences): everything that crosses to the native host, named.
// The host reads this ONCE at boot and indexes every column and code by NAME — so appending a kind, a column or a
// reason is additive, and only renaming or renumbering one is a break (bump BRIDGE_VERSION and change the host).

import { BuiltKind } from '../engine/fabric';
import { builtKindName } from '../engine/builtNames';
import { LandCover, Water } from '../engine/map';
import { toolDef, type ToolReason } from '../tools/tools';
import { GAME_EVENT_KINDS } from '../game/game';
import { AGENT_COLUMNS, AGENT_KINDS, AGENT_STRIDE, CHUNK, ELEV_STEPS, PROP_COLUMNS, PROP_KINDS, PROP_STRIDE, TILE_COLUMNS, TILE_STRIDE } from './feed';

export const BRIDGE_VERSION = 1;

/** applyTool's result codes: 0 is success, then every refusal — the code is the index. Append only. */
export const TOOL_REASONS = [
  'ok',
  'unknown-tool',
  'out-of-bounds',
  'occupied',
  'invalid-target',
  'funds',
  'not-an-interior-lane',
  'nothing-to-bulldoze',
  'needs-yard',
  'needs-kerb',
  'effort',
] as const satisfies readonly ('ok' | ToolReason)[];

// every ToolReason has a code (a new reason that isn't appended fails typecheck here)
type Missing = Exclude<ToolReason, (typeof TOOL_REASONS)[number]>;
const _allReasons: Missing extends never ? true : Missing = true;
void _allReasons;

const DTYPES: Record<(typeof TILE_COLUMNS)[number], string> = {
  elev: `uint16 (elevation 0..1 × ${ELEV_STEPS})`,
  water: 'uint16 (Water code)',
  landCover: 'uint16 (LandCover code)',
  built: 'uint16 (BuiltKind code)',
  deck: 'uint16 (BuiltKind code of a deck over the tile, 0 none)',
  parcel: 'uint16 (parcel id + 1, 0 none)',
  crossing: 'uint16 (BuiltKind code of the way crossing this track or highway tile at grade, 0 none)',
};

/** The bridge's functions on globalThis.Bodhgaia (src/headless/index.ts). Append only. */
export const API = ['createWorld', 'load', 'save', 'advance', 'stepSim', 'applyTool', 'snapshotChanges', 'info', 'hash', 'digest', 'dispose', 'contract', 'selfTest'] as const;

export interface Contract {
  bridgeVersion: number;
  api: readonly string[];
  chunkSize: number;
  tiles: { stride: number; columns: { name: string; dtype: string }[] };
  agents: { stride: number; columns: readonly string[]; kinds: readonly string[]; kindDtype: 'uint16'; idDtype: 'uint32' };
  builtKinds: { code: number; name: string; key: string; footprint?: { w: number; h: number } }[];
  water: Record<string, number>;
  landCover: Record<string, number>;
  props: { stride: number; columns: readonly string[]; kinds: readonly string[]; kindDtype: 'uint16' };
  powered: { dtype: 'int32'; meaning: string };
  toolReasons: readonly string[];
  eventKinds: readonly string[];
}

export function contract(): Contract {
  return {
    bridgeVersion: BRIDGE_VERSION,
    api: API,
    chunkSize: CHUNK,
    tiles: { stride: TILE_STRIDE, columns: TILE_COLUMNS.map((name) => ({ name, dtype: DTYPES[name] })) },
    agents: { stride: AGENT_STRIDE, columns: AGENT_COLUMNS, kinds: AGENT_KINDS, kindDtype: 'uint16', idDtype: 'uint32' },
    builtKinds: Object.entries(BuiltKind).map(([key, code]) => {
      const fp = toolDef(`build-${code}`)?.footprint;
      return { code, key, name: builtKindName(code), ...(fp ? { footprint: { ...fp } } : {}) };
    }),
    water: { ...Water },
    landCover: { ...LandCover },
    props: { stride: PROP_STRIDE, columns: PROP_COLUMNS, kinds: PROP_KINDS, kindDtype: 'uint16' },
    powered: { dtype: 'int32', meaning: 'feed.powered, when feed.powerChanged: tile index (y*width + x) of every powered anchor, ascending' },
    toolReasons: TOOL_REASONS,
    eventKinds: GAME_EVENT_KINDS,
  };
}
