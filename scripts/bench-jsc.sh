#!/usr/bin/env bash
# The JIT-off measurement for the headset (docs/design/headless-sim-bundle.md §4): builds the headless bench bundle,
# runs it under the system jsc shell with the JIT off and on, and writes docs/design/headless-sim-bundle.bench.md.
#
#   scripts/bench-jsc.sh          # sizes 64 96 128 176 224, both JIT modes, plus the cross-engine hashes (minutes)
#   scripts/bench-jsc.sh --hash   # only the cross-engine hashes: 120 ticks at 128 for bodhi, oakland, acorn
set -euo pipefail
cd "$(dirname "$0")/.."

JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "no jsc at $JSC" >&2; exit 1; }
SIZES=(64 96 128 176 224) # MAP_SIZES, src/ui/settings.ts
SEEDS=(bodhi oakland acorn)

npx vite build -c vite.headless.config.ts --mode bench --logLevel warn >/dev/null
BUNDLE=dist-headless/bodhgaia-bench.js
OUT=$(mktemp -d)

echo "hashes: jsc, JIT off and on" >&2
"$JSC" --useJIT=false "$BUNDLE" -- hash "${SEEDS[@]}" | sed 's/^/{"jit":false,"r":/; s/$/}/' >"$OUT/hash.jsonl"
"$JSC" "$BUNDLE" -- hash "${SEEDS[@]}" | sed 's/^/{"jit":true,"r":/; s/$/}/' >>"$OUT/hash.jsonl"

echo "selfTest(): jsc, JIT off and on" >&2
"$JSC" --useJIT=false "$BUNDLE" -- selftest | sed 's/^/{"jit":false,"r":/; s/$/}/' >"$OUT/selftest.jsonl"
"$JSC" "$BUNDLE" -- selftest | sed 's/^/{"jit":true,"r":/; s/$/}/' >>"$OUT/selftest.jsonl"

echo "frames (the live layer): jsc JIT off/on, and node (V8) on the same bundle" >&2
"$JSC" --useJIT=false "$BUNDLE" -- frames "${SEEDS[@]}" | sed 's/^/{"engine":"jsc-nojit","r":/; s/$/}/' >"$OUT/frames.jsonl"
"$JSC" "$BUNDLE" -- frames "${SEEDS[@]}" | sed 's/^/{"engine":"jsc","r":/; s/$/}/' >>"$OUT/frames.jsonl"
node -e 'globalThis.arguments = process.argv.slice(1); globalThis.print = (s) => console.log(s); require("vm").runInThisContext(require("fs").readFileSync("'"$BUNDLE"'", "utf8"))' frames "${SEEDS[@]}" | sed 's/^/{"engine":"v8","r":/; s/$/}/' >>"$OUT/frames.jsonl"

if [ "${1:-}" != "--hash" ]; then
  for size in "${SIZES[@]}"; do
    echo "bench $size: JIT off" >&2
    "$JSC" --useJIT=false "$BUNDLE" -- bench "$size" | sed 's/^/{"jit":false,"r":/; s/$/}/' >>"$OUT/bench.jsonl"
    echo "bench $size: JIT on" >&2
    "$JSC" "$BUNDLE" -- bench "$size" | sed 's/^/{"jit":true,"r":/; s/$/}/' >>"$OUT/bench.jsonl"
  done
fi

node scripts/bench-report.mjs "$OUT" "${1:-}"
