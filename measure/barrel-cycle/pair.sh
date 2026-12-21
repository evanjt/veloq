#!/bin/bash
# Today's Jest transform against one that evaluates an import on first use, interleaved twice,
# app project. Writes p0a, p4a, p0b, p4b under the directory named and restores the config.
# Usage: measure/barrel-cycle/pair.sh OUTDIR
set -u
out=$1
run() {
  : > "$out/$1.jsonl"
  PERF_OUT="$out/$1.jsonl" JEST_WORKERS=12 timeout 280 npx jest --config config/jest.config.js \
    --selectProjects app --reporters=./measure/suite-time/perfReporter.js --reporters=summary 2>&1 | grep -E '^Time'
}
lazy() { sed -i "s|presets: \['babel-preset-expo'\],|presets: [['babel-preset-expo', { lazyImports: true }]],|" config/jest.config.js; }
run p0a; lazy; run p4a; git checkout -- config
run p0b; lazy; run p4b; git checkout -- config
