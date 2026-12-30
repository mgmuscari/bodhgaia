// The headless sim bundle (headless-sim-bundle.md §3): src/headless/index.ts as ONE classic script that sets
// `globalThis.Bodhgaia`, for a native host's JavaScriptCore JSContext (no JIT, no DOM, no timers). No CSS, no
// assets, no PWA. Built with `npm run build:headless` → dist-headless/bodhgaia-sim.js.

import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// `--mode bench`: the measurement entry instead (src/headless/bench.ts → bodhgaia-bench.js), same everything else.
export default defineConfig(({ mode }) => ({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  publicDir: false,
  build: {
    lib: {
      entry: mode === 'bench' ? 'src/headless/bench.ts' : 'src/headless/index.ts',
      formats: ['iife'],
      name: mode === 'bench' ? 'BodhgaiaBench' : 'Bodhgaia',
      fileName: () => (mode === 'bench' ? 'bodhgaia-bench.js' : 'bodhgaia-sim.js'),
    },
    target: 'es2022',
    outDir: 'dist-headless',
    emptyOutDir: false, // the sim and the bench builds share the directory
    minify: false, // readable in a JSC stack trace; the host ships it once
    sourcemap: false,
  },
}));
