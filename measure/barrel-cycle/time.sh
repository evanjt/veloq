#!/bin/sh
# Per-file Jest timings for the app and dom projects, or for the paths named, as JSON lines.
# Usage: measure/barrel-cycle/time.sh OUT.jsonl [jest path patterns]
set -eu
out=$1
shift
rm -f "$out"
PERF_OUT=$out JEST_WORKERS=${JEST_WORKERS:-12} npx jest "$@" --config config/jest.config.js \
  --selectProjects app dom --reporters=./measure/suite-time/perfReporter.js \
  --reporters=summary 2>&1 | tail -n 8 || true
