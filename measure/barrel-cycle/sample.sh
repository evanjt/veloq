#!/bin/bash
# Sixty suites that take over 300 ms, alternated three times between today's transform and one
# that evaluates an import on first use, four workers. Writes s0N and s4N under OUTDIR.
# Usage: measure/barrel-cycle/sample.sh OUTDIR LIST   (LIST: one suite path a line)
set -u
out=$1
list=$2
run() {
  : > "$out/$1.jsonl"
  PERF_OUT="$out/$1.jsonl" JEST_WORKERS=4 timeout 250 npx jest --config config/jest.config.js \
    --selectProjects app --reporters=./measure/suite-time/perfReporter.js --reporters=summary \
    --runTestsByPath $(cat "$list") 2>&1 | grep -E '^Time'
}
lazy() { sed -i "s|presets: \['babel-preset-expo'\],|presets: [['babel-preset-expo', { lazyImports: true }]],|" config/jest.config.js; }
lazy; run warm; git checkout -- config
for n in 1 2 3; do
  run "s0$n"; lazy; run "s4$n"; git checkout -- config
done
