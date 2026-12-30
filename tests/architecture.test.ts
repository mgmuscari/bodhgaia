import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Architecture guard. The engine and worldgen layers must stay headless
// (no DOM) and deterministic (no transcendental Math, whose rounding varies
// across JS engines and would break "same seed -> same world"). Dependency
// direction is enforced too: engine imports neither worldgen nor ui; worldgen
// must not import ui. This test IS the guard — it scans real source — plus a
// self-check that the matchers actually fire on synthetic bad input.

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const engineDir = path.join(root, 'src/engine');
const worldgenDir = path.join(root, 'src/worldgen');
// src/tech is scanned fail-closed: every file there must be headless and
// deterministic (it imports only from the engine layer). The scan auto-covers
// future tech files — see the behavioral probe test below.
const techDir = path.join(root, 'src/tech');
// src/tools is scanned fail-closed too: the tool system + pure input geometry are
// deterministic functions of (world, tech, action) and must stay headless (they
// import only from the engine + tech layers, never ui). Auto-covers tools.ts and
// inputGeometry.ts — see the behavioral probe test below.
const toolsDir = path.join(root, 'src/tools');
// src/ecology is scanned fail-closed too: the influence table, the ecology tick,
// and the biodiversity/report derivations are deterministic functions of the map
// (+ fabric taxonomy) and must stay headless (no DOM) and transcendental-free
// (Simpson's index is exact-rational, not Shannon). Auto-covers every future
// ecology file — see the behavioral probe test below.
const ecologyDir = path.join(root, 'src/ecology');
// src/civic is scanned fail-closed too: the neighborhood partition, the civic
// state/dynamics, the civic report, and the composite orchestrator are
// deterministic functions of (map, civic state, tech booleans) and must stay
// headless (no DOM) and transcendental-free. Civic writes only CivicState; the
// one sanctioned outward edge is civic → ecology (influenceOf for the fragmenting
// flag) — ecology never imports civic, so there is no cycle (asserted below).
// Auto-covers every future civic file — see the behavioral probe test below.
const civicDir = path.join(root, 'src/civic');
// (src/traffic — the retired 1989 O-D traffic generator — was deleted; traffic is agent-driven in
// the live layer now. A revived headless traffic layer must be added back here as a scanned dir.)
// src/growth is scanned fail-closed: the revival/decay seam samples the live
// occupancy into the hashed stock and must stay headless (no DOM) and
// transcendental-free. Occupancy arrives via an injected accessor, so growth
// imports only engine + citizens — never ui/civic/ecology/worldgen.
const growthDir = path.join(root, 'src/growth');
// src/economy is scanned fail-closed: the stock-and-flow economy is a pure function of (state, city
// readings, levers) and must stay headless (no DOM) and transcendental-free. The city hands it plain
// aggregates, so it imports nothing from ui/civic/ecology/worldgen.
const economyDir = path.join(root, 'src/economy');
// src/live is scanned fail-closed: the live agent layer (cars, peds, police, trains, birds + the live
// fields) lives here (split out of the old ui/ambientContent.ts). It is renderer-side state but must stay
// headless (no DOM) and transcendental-free (every random choice draws from the ambient rng fork). It
// reads the world via engine + citizens only — never ui/civic/ecology/worldgen.
const liveDir = path.join(root, 'src/live');

// DOM globals that must never appear in headless layers.
const FORBIDDEN_DOM = /\b(window|document|HTMLCanvasElement|requestAnimationFrame|navigator|localStorage)\b/;
// Transcendental Math banned by the determinism design rule; Math.random is
// banned everywhere in favour of the seeded rng.
const FORBIDDEN_MATH = /\bMath\.(exp|pow|log|sin|cos|tan|random)\b/;
// Imports from the ui layer.
const UI_IMPORT = /\bfrom\s+['"][^'"]*\/ui(?:\/[^'"]*)?['"]/;
// Imports from the worldgen layer (forbidden in engine).
const WORLDGEN_IMPORT = /\bfrom\s+['"][^'"]*\/worldgen(?:\/[^'"]*)?['"]/;
// Imports from the civic layer (forbidden in ecology/tools/tech — civic is a
// downstream consumer; nothing it depends on may depend back on it).
const CIVIC_IMPORT = /\bfrom\s+['"][^'"]*\/civic(?:\/[^'"]*)?['"]/;
// Imports from the ecology layer (forbidden in tech — the wellbeing means reach
// effort.ts structurally, as plain numbers, never as an ecology import).
const ECOLOGY_IMPORT = /\bfrom\s+['"][^'"]*\/ecology(?:\/[^'"]*)?['"]/;

/** Remove block and line comments so prose mentioning banned tokens is ignored. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

const engineFiles = tsFiles(engineDir);
const worldgenFiles = tsFiles(worldgenDir);
const techFiles = tsFiles(techDir);
const toolsFiles = tsFiles(toolsDir);
const ecologyFiles = tsFiles(ecologyDir);
const civicFiles = tsFiles(civicDir);
const growthFiles = tsFiles(growthDir);
const economyFiles = tsFiles(economyDir);
const liveFiles = tsFiles(liveDir);

// Pure-ui allowlist: ui modules that carry NO DOM and NO transcendental Math, so
// they can be headless-tested like the engine/worldgen layers. The src/ui dir as
// a whole legitimately uses the DOM, so it cannot be scanned wholesale — these
// files are opted in explicitly. This is FAIL-OPEN: a new pure-ui module a dev
// forgets to append here goes unguarded. NEW PURE-UI MODULES MUST BE ADDED HERE.
// If they multiply, migrate them to a scanned src/ui/pure/ directory so the
// guard becomes fail-closed.
const PURE_UI_ALLOWLIST = [
  'src/ui/openingContent.ts',
  'src/ui/dockMenu.ts',
  'src/ui/changelogContent.ts',
  'src/ui/tileExtrude.ts',
  'src/ui/techContent.ts',
  'src/ui/techEffectsContent.ts',
  'src/ui/cctvContent.ts',
  'src/ui/fireworksContent.ts',
  'src/ui/sideshowContent.ts',
  'src/ui/routeContent.ts',
  'src/ui/gameTime.ts',
  'src/ui/glRect.ts',
  'src/ui/tourContent.ts',
  'src/ui/tutorialContent.ts',
  'src/ui/lessonContent.ts',
  'src/ui/renderKey.ts',
  'src/ui/decoration.ts',
  'src/ui/toolbarContent.ts',
  'src/ui/ecoOverlayContent.ts',
  'src/ui/civicOverlayContent.ts',
  'src/ui/redlineOverlayContent.ts',
  'src/ui/policeViolenceOverlayContent.ts',
  'src/ui/coverageOverlayContent.ts',
  'src/ui/powerOverlayContent.ts',
  'src/ui/statusOverlayContent.ts',
  'src/ui/overlayLegend.ts',
  'src/ui/overlayTint.ts',
  'src/ui/pulseContent.ts',
  'src/ui/restorationContent.ts',
  'src/ui/unhousedContent.ts',
  'src/ui/repairTools.ts',
  'src/ui/lineTools.ts',
  'src/ui/dockContent.ts',
  'src/ui/parkingContent.ts',
  'src/ui/toolMenuContent.ts',
  'src/ui/techLayout.ts',
  'src/ui/settings.ts',
  'src/ui/controlsContent.ts',
  'src/ui/tileset.ts',
  'src/ui/pixelArt.ts',
  'src/ui/snesTileset.ts',
  'src/ui/snesPalette.ts',
  'src/ui/snesBuildings.ts',
  'src/ui/snesRoads.ts',
  'src/ui/snesAgents.ts',
  'src/ui/artGrid.ts',
  'src/ui/snesParts.ts',
  'src/ui/snesBigBuildings.ts',
  'src/ui/headlights.ts',
  'src/ui/uiKit.ts',
  'src/ui/pngEncode.ts',
  'src/ui/prayerFlags.ts',
  'src/ui/musicPickerContent.ts',
  'src/ui/uiIcons.ts',
  'src/ui/economyContent.ts',
  'src/ui/moneyFormat.ts',
  'src/ui/creditsContent.ts',
  'src/ui/keyMap.ts',
  'src/ui/inspectContent.ts',
  'src/ui/overlayRegistry.ts',
  'src/ui/framePoses.ts',
  'src/ui/litWarmup.ts',
  'src/ui/panelHandle.ts',
  'src/ui/budgetContent.ts',
  'src/ui/satelliteFormat.ts',
  'src/ui/gridTextureBridge.ts',
];

describe('architecture guard: headless + deterministic', () => {
  it('discovers engine and worldgen source files', () => {
    expect(engineFiles.length).toBeGreaterThan(0);
    expect(worldgenFiles.length).toBeGreaterThan(0);
  });

  for (const file of [
    ...engineFiles,
    ...worldgenFiles,
    ...techFiles,
    ...toolsFiles,
    ...ecologyFiles,
    ...civicFiles,
    ...growthFiles,
    ...economyFiles,
    ...liveFiles,
  ]) {
    const rel = path.relative(root, file);
    it(`${rel} is DOM-free, ui-free, and transcendental-Math-free`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(FORBIDDEN_DOM.test(code), `${rel} references a DOM global`).toBe(false);
      expect(FORBIDDEN_MATH.test(code), `${rel} uses transcendental Math`).toBe(false);
      expect(UI_IMPORT.test(code), `${rel} imports from ui`).toBe(false);
    });
  }

  for (const file of engineFiles) {
    const rel = path.relative(root, file);
    it(`${rel} (engine) does not import from worldgen`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(WORLDGEN_IMPORT.test(code), `${rel} imports from worldgen`).toBe(false);
    });
  }
});

describe('architecture guard: src/tech scanned fail-closed', () => {
  it('scans src/tech and finds at least one file (tree.ts)', () => {
    expect(techFiles.length).toBeGreaterThan(0);
  });

  // Behavioral proof that the scan covers src/tech: drop a throwaway file holding
  // a DOM token, re-run the exact scan primitives (tsFiles + stripComments +
  // FORBIDDEN_DOM), and assert it is BOTH discovered AND flagged — then unlink.
  // This is fail-closed: any future tech file is auto-covered, no allowlist needed.
  it('discovers and flags a synthetic DOM violation dropped into src/tech', () => {
    const probe = path.join(techDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const el = document.getElementById("probe");\n');
    try {
      const discovered = tsFiles(techDir);
      expect(discovered, 'scan did not discover the probe file').toContain(probe);
      const code = stripComments(fs.readFileSync(probe, 'utf8'));
      expect(FORBIDDEN_DOM.test(code), 'scan did not flag the DOM token').toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });
});

describe('architecture guard: src/tools scanned fail-closed', () => {
  it('scans src/tools and finds at least one file (tools.ts)', () => {
    expect(toolsFiles.length).toBeGreaterThan(0);
  });

  // Behavioral proof the scan covers src/tools: drop a throwaway file holding a
  // DOM token, re-run the scan primitives, assert it is discovered AND flagged,
  // then unlink. Fail-closed: any future tools file is auto-covered.
  it('discovers and flags a synthetic DOM violation dropped into src/tools', () => {
    const probe = path.join(toolsDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const el = window.document;\n');
    try {
      const discovered = tsFiles(toolsDir);
      expect(discovered, 'scan did not discover the probe file').toContain(probe);
      const code = stripComments(fs.readFileSync(probe, 'utf8'));
      expect(FORBIDDEN_DOM.test(code), 'scan did not flag the DOM token').toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });
});

describe('architecture guard: src/ecology scanned fail-closed', () => {
  it('scans src/ecology and finds at least one file (influence.ts)', () => {
    expect(ecologyFiles.length).toBeGreaterThan(0);
  });

  // Behavioral proof the scan covers src/ecology: drop a throwaway file holding a
  // transcendental-Math token (Simpson's index must stay exact-rational), re-run
  // the scan primitives, assert it is discovered AND flagged, then unlink.
  // Fail-closed: any future ecology file is auto-covered, no allowlist needed.
  it('discovers and flags a synthetic transcendental-Math violation dropped into src/ecology', () => {
    const probe = path.join(ecologyDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const x = Math.log(2);\n');
    try {
      const discovered = tsFiles(ecologyDir);
      expect(discovered, 'scan did not discover the probe file').toContain(probe);
      const code = stripComments(fs.readFileSync(probe, 'utf8'));
      expect(FORBIDDEN_MATH.test(code), 'scan did not flag the transcendental token').toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });
});

describe('architecture guard: src/civic scanned fail-closed', () => {
  it('scans src/civic and finds at least one file (neighborhoods.ts)', () => {
    expect(civicFiles.length).toBeGreaterThan(0);
  });

  // Behavioral proof the scan covers src/civic: drop a throwaway file holding a
  // DOM token, re-run the scan primitives, assert it is discovered AND flagged,
  // then unlink. Fail-closed: any future civic file is auto-covered.
  it('discovers and flags a synthetic DOM violation dropped into src/civic', () => {
    const probe = path.join(civicDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const el = document.getElementById("probe");\n');
    try {
      const discovered = tsFiles(civicDir);
      expect(discovered, 'scan did not discover the probe file').toContain(probe);
      const code = stripComments(fs.readFileSync(probe, 'utf8'));
      expect(FORBIDDEN_DOM.test(code), 'scan did not flag the DOM token').toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });
});

describe('architecture guard: civic isolation (civic writes only CivicState)', () => {
  // The dependency direction: civic is a downstream consumer of ecology/engine/
  // tech. Nothing it depends on may import it back. AC #6 isolation depends on
  // these matchers being REAL (firing on a true violation) — so each ships a
  // self-check pair (positive fire + benign negative), mirroring the
  // WORLDGEN_IMPORT self-checks above. A vacuous matcher that never fires would
  // pass GREEN even while ecology/tools/tech actually imported civic.
  for (const file of [...ecologyFiles, ...toolsFiles, ...techFiles]) {
    const rel = path.relative(root, file);
    it(`${rel} does not import from civic`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(CIVIC_IMPORT.test(code), `${rel} imports from civic`).toBe(false);
    });
  }

  for (const file of techFiles) {
    const rel = path.relative(root, file);
    it(`${rel} (tech) does not import from ecology (wellbeing means arrive structurally)`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(ECOLOGY_IMPORT.test(code), `${rel} imports from ecology`).toBe(false);
    });
  }

  // Civic flood-fills the engine GameMap; it must never reach into worldgen
  // fields (PRP §2: NO worldgen edge — `world` is typed structurally as
  // {map, parcels}). The composite orchestrator is where the temptation arises.
  for (const file of civicFiles) {
    const rel = path.relative(root, file);
    it(`${rel} (civic) does not import from worldgen`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(WORLDGEN_IMPORT.test(code), `${rel} imports from worldgen`).toBe(false);
    });
  }

  it('self-check: CIVIC_IMPORT fires on a civic import and stays silent on a benign one', () => {
    expect(CIVIC_IMPORT.test("import { CivicState } from '../civic/state'")).toBe(true);
    expect(CIVIC_IMPORT.test("import { GameMap } from '../engine/map'")).toBe(false);
  });

  it('self-check: ECOLOGY_IMPORT fires on an ecology import and stays silent on a benign one', () => {
    expect(ECOLOGY_IMPORT.test("import { ecologyReport } from '../ecology/report'")).toBe(true);
    expect(ECOLOGY_IMPORT.test("import { GameMap } from '../engine/map'")).toBe(false);
  });
});

describe('architecture guard: src/growth scanned fail-closed', () => {
  it('scans src/growth and finds at least one file', () => {
    expect(growthFiles.length).toBeGreaterThan(0);
  });

  it('discovers and flags a synthetic transcendental violation dropped into src/growth', () => {
    const probe = path.join(growthDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const x = Math.random();\n');
    try {
      const discovered = tsFiles(growthDir);
      expect(discovered, 'scan did not discover the probe file').toContain(probe);
      const code = stripComments(fs.readFileSync(probe, 'utf8'));
      expect(FORBIDDEN_MATH.test(code), 'scan did not flag the transcendental token').toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });

  // Growth (the revival/decay seam) reads live occupancy via an injected accessor;
  // it imports only engine + citizens, never ui/civic/ecology/worldgen.
  for (const file of growthFiles) {
    const rel = path.relative(root, file);
    it(`${rel} (growth) does not import from ui/civic/ecology/worldgen`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(UI_IMPORT.test(code), `${rel} imports from ui`).toBe(false);
      expect(CIVIC_IMPORT.test(code), `${rel} imports from civic`).toBe(false);
      expect(ECOLOGY_IMPORT.test(code), `${rel} imports from ecology`).toBe(false);
      expect(WORLDGEN_IMPORT.test(code), `${rel} imports from worldgen`).toBe(false);
    });
  }
});

describe('architecture guard: pure-ui allowlist', () => {
  for (const rel of PURE_UI_ALLOWLIST) {
    it(`${rel} is DOM-free and transcendental-Math-free`, () => {
      const code = stripComments(fs.readFileSync(path.join(root, rel), 'utf8'));
      expect(FORBIDDEN_DOM.test(code), `${rel} references a DOM global`).toBe(false);
      expect(FORBIDDEN_MATH.test(code), `${rel} uses transcendental Math`).toBe(false);
    });
  }

  it('self-check: flags a synthetic pure-ui module that touches the DOM or transcendental Math', () => {
    const synthetic = 'const el = document.getElementById("x");\nconst y = Math.sin(1);';
    const code = stripComments(synthetic);
    expect(FORBIDDEN_DOM.test(code)).toBe(true);
    expect(FORBIDDEN_MATH.test(code)).toBe(true);
  });
});

describe('architecture guard self-check', () => {
  it('flags DOM identifiers', () => {
    expect(FORBIDDEN_DOM.test('const el = document.getElementById("x")')).toBe(true);
    expect(FORBIDDEN_DOM.test('window.requestAnimationFrame(cb)')).toBe(true);
  });

  it('flags transcendental Math and Math.random', () => {
    expect(FORBIDDEN_MATH.test('Math.exp(1)')).toBe(true);
    expect(FORBIDDEN_MATH.test('Math.pow(2, 3)')).toBe(true);
    expect(FORBIDDEN_MATH.test('Math.sin(x)')).toBe(true);
    expect(FORBIDDEN_MATH.test('Math.random()')).toBe(true);
  });

  it('does not flag exactly-rounded / integer Math', () => {
    expect(FORBIDDEN_MATH.test('Math.floor(x)')).toBe(false);
    expect(FORBIDDEN_MATH.test('Math.imul(a, b)')).toBe(false);
    expect(FORBIDDEN_MATH.test('Math.sqrt(y)')).toBe(false);
    expect(FORBIDDEN_MATH.test('Math.min(a, b); Math.max(a, b); Math.abs(c)')).toBe(false);
  });

  it('flags ui and worldgen imports', () => {
    expect(UI_IMPORT.test("import { Camera } from '../ui/camera'")).toBe(true);
    expect(UI_IMPORT.test("import x from '../../ui'")).toBe(true);
    expect(WORLDGEN_IMPORT.test("import { fbm } from '../worldgen/noise'")).toBe(true);
  });

  it('does not flag benign imports', () => {
    expect(UI_IMPORT.test("import { GameMap } from '../engine/map'")).toBe(false);
    expect(WORLDGEN_IMPORT.test("import { Rng } from '../engine/rng'")).toBe(false);
  });

  it('ignores banned tokens that appear only inside comments', () => {
    const src = '// mentions document and Math.exp and window\n/* navigator, Math.random */\nconst x = 1;';
    const code = stripComments(src);
    expect(FORBIDDEN_DOM.test(code)).toBe(false);
    expect(FORBIDDEN_MATH.test(code)).toBe(false);
  });
});

describe('architecture guard: src/economy scanned fail-closed', () => {
  it('scans src/economy and finds at least one file', () => {
    expect(economyFiles.length).toBeGreaterThan(0);
  });
  for (const file of economyFiles) {
    const rel = path.relative(root, file);
    it(`${rel} (economy) does not import from ui/civic/ecology/worldgen`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(UI_IMPORT.test(code), `${rel} imports from ui`).toBe(false);
      expect(CIVIC_IMPORT.test(code), `${rel} imports from civic`).toBe(false);
      expect(ECOLOGY_IMPORT.test(code), `${rel} imports from ecology`).toBe(false);
      expect(WORLDGEN_IMPORT.test(code), `${rel} imports from worldgen`).toBe(false);
    });
  }
});

describe('architecture guard: src/live scanned fail-closed', () => {
  it('scans src/live and finds at least one file (caps.ts)', () => {
    expect(liveFiles.length).toBeGreaterThan(0);
    expect(liveFiles).toContain(path.join(liveDir, 'caps.ts'));
  });

  it('recurses into src/live subdirectories (fields/ is scanned too)', () => {
    expect(liveFiles).toContain(path.join(liveDir, 'fields', 'pollution.ts'));
    const probe = path.join(liveDir, 'fields', '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const x = document.body;\n');
    try {
      expect(tsFiles(liveDir), 'scan did not discover the nested probe').toContain(probe);
    } finally {
      fs.unlinkSync(probe);
    }
  });

  it('discovers and flags a synthetic DOM violation dropped into src/live', () => {
    const probe = path.join(liveDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const x = window.innerWidth + Math.random();\n');
    try {
      const discovered = tsFiles(liveDir);
      expect(discovered, 'scan did not discover the probe file').toContain(probe);
      const code = stripComments(fs.readFileSync(probe, 'utf8'));
      expect(FORBIDDEN_DOM.test(code), 'scan did not flag the DOM token').toBe(true);
      expect(FORBIDDEN_MATH.test(code), 'scan did not flag the transcendental token').toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });

  for (const file of liveFiles) {
    const rel = path.relative(root, file);
    it(`${rel} (live) does not import from ui/civic/ecology/worldgen`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(UI_IMPORT.test(code), `${rel} imports from ui`).toBe(false);
      expect(CIVIC_IMPORT.test(code), `${rel} imports from civic`).toBe(false);
      expect(ECOLOGY_IMPORT.test(code), `${rel} imports from ecology`).toBe(false);
      expect(WORLDGEN_IMPORT.test(code), `${rel} imports from worldgen`).toBe(false);
    });
  }
});

// src/save/snapshot.ts is the pure half of save/load: the format, capture, parse and restore. It must stay
// headless (testable without a browser); the browser store (IndexedDB, gzip, files) lives beside it.
describe('architecture guard: the save format is headless', () => {
  it('src/save/snapshot.ts touches no DOM global and no banned Math', () => {
    const code = stripComments(fs.readFileSync(path.join(root, 'src/save/snapshot.ts'), 'utf8'));
    expect(FORBIDDEN_DOM.test(code)).toBe(false);
    expect(FORBIDDEN_MATH.test(code)).toBe(false);
  });
});

// src/game is the headless game (headless-sim-bundle.md): scanned fail-closed for the DOM, the timers and
// transcendental Math. What it composes from src/app and ui is gated at runtime by the bare-context bundle smoke
// test (tests/headless/bundle.test.ts), not by an allowlist.
const gameDir = path.join(root, 'src/game');
const FORBIDDEN_TIMER = /\b(performance|setTimeout|setInterval|requestAnimationFrame|queueMicrotask)\b/;
const gameFiles = (): string[] => tsFiles(gameDir);
// src/headless is the bundle's entry and the change feed: the same rules — it runs in a bare JSContext.
const headlessDir = path.join(root, 'src/headless');

describe('architecture guard: src/game and src/headless scanned fail-closed', () => {
  it('scans src/game and finds the game (game.ts)', () => {
    expect(gameFiles()).toContain(path.join(gameDir, 'game.ts'));
  });
  it('scans src/headless and finds the bundle entry (index.ts)', () => {
    expect(tsFiles(headlessDir)).toContain(path.join(headlessDir, 'index.ts'));
  });
  for (const file of [...gameFiles(), ...tsFiles(headlessDir)]) {
    const rel = path.relative(root, file);
    it(`${rel} is DOM-free, timer-free and transcendental-Math-free`, () => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      expect(FORBIDDEN_DOM.test(code), `${rel} references a DOM global`).toBe(false);
      expect(FORBIDDEN_TIMER.test(code), `${rel} references a timer`).toBe(false);
      expect(FORBIDDEN_MATH.test(code), `${rel} uses transcendental Math`).toBe(false);
    });
  }
  it('discovers and flags a synthetic timer violation dropped into src/game', () => {
    const probe = path.join(gameDir, '__guard_probe__.ts');
    fs.writeFileSync(probe, 'export const t = performance.now() + setTimeout.length;\n');
    try {
      expect(gameFiles()).toContain(probe);
      expect(FORBIDDEN_TIMER.test(stripComments(fs.readFileSync(probe, 'utf8')))).toBe(true);
    } finally {
      fs.unlinkSync(probe);
    }
  });
});

// The game tells time only through its own clock (src/game/clock.ts), injected. ui/gameTime is the VIEW's binding
// (the renderer, the smog, the opening read the host-bound clock); game-side code reaching it — directly or through
// anything it imports — would let a binding change a rule. Walked TRANSITIVELY over value imports (`import type`
// erases) from src/game, src/headless and the controllers the game composes.
const GAME_TIME = path.join(root, 'src/ui/gameTime.ts');
const CLOCKED_CONTROLLERS = ['src/app/power.ts', 'src/app/economy.ts', 'src/app/live.ts', 'src/app/health.ts'];
const VALUE_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\bfrom\s+)?['"](\.[^'"]+)['"]/gm;

function resolveImport(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const cand of [base, `${base}.ts`, path.join(base, 'index.ts')]) if (cand.endsWith('.ts') && fs.existsSync(cand)) return cand;
  return null; // json, css, assets
}

/** The import chain from `start` to `target` over value imports, or null if it never reaches it. */
function chainTo(start: string, target: string): string[] | null {
  const prev = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (file === target) {
      const chain: string[] = [];
      for (let f: string | null = file; f; f = prev.get(f) ?? null) chain.unshift(path.relative(root, f));
      return chain;
    }
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    for (const m of code.matchAll(VALUE_IMPORT)) {
      const next = resolveImport(file, m[1]!);
      if (next && !prev.has(next)) {
        prev.set(next, file);
        queue.push(next);
      }
    }
  }
  return null;
}

const clockRoots = (): string[] => [
  ...gameFiles(),
  ...(fs.existsSync(headlessDir) ? tsFiles(headlessDir) : []),
  ...CLOCKED_CONTROLLERS.map((r) => path.join(root, r)),
];

describe('architecture guard: game rules never reach the ui clock binding (transitive)', () => {
  for (const file of clockRoots()) {
    const rel = path.relative(root, file);
    it(`${rel} never imports ui/gameTime, directly or transitively`, () => {
      const chain = chainTo(file, GAME_TIME);
      expect(chain, chain ? chain.join(' → ') : '').toBeNull();
    });
  }
  it('self-check: the walk follows value imports through a module that reads the binding', () => {
    const probe = path.join(gameDir, '__clock_probe__.ts');
    fs.writeFileSync(probe, "import { createFrame } from '../app/loop';\nexport const f = createFrame;\n");
    try {
      expect(chainTo(probe, GAME_TIME)).toEqual(['src/game/__clock_probe__.ts', 'src/app/loop.ts', 'src/ui/gameTime.ts']);
    } finally {
      fs.unlinkSync(probe);
    }
  });
  it('self-check: a type-only import is not followed', () => {
    const probe = path.join(gameDir, '__clock_probe__.ts');
    fs.writeFileSync(probe, "import type { FrameCtx } from '../app/loop';\nexport type F = FrameCtx;\n");
    try {
      expect(chainTo(probe, GAME_TIME)).toBeNull();
    } finally {
      fs.unlinkSync(probe);
    }
  });
});
