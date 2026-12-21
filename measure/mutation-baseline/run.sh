#!/usr/bin/env bash
# Usage: measure/mutation-baseline/run.sh [OUT_DIR]
#
# Reruns the mutation baseline end to end and prints report.py's table. The
# faults, seed and modules come from config.json, so each phase reads the same
# ones. The Rust workspace is copied to an ignored scratch directory and the
# faults are applied there, so the tracked tree is never touched and nothing is
# restored. A run takes hours: it is a measurement run by hand, outside the gate
# and the canary. Results go to OUT_DIR (default measure/mutation-baseline/out,
# ignored). MUTATION_CONFIG names another config file. Rerun after a stop and finished steps are skipped.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="$(mkdir -p "${1:-$here/out}" && cd "${1:-$here/out}" && pwd)"
tree="$here/scratch/tree"
scratch="$tree/modules/veloqrs/rust"
cfg() { python3 -I -c 'import json,sys; v=json.load(open(sys.argv[1]))[sys.argv[2]]; print(" ".join(v) if isinstance(v, list) else v)' "${MUTATION_CONFIG:-$here/config.json}" "$1"; }
read -r -a rust_modules <<<"$(cfg rustModules)"
read -r -a ts_modules <<<"$(cfg tsModules)"
step() { [ -e "$out/.done-$1" ] && { echo "skip $1"; return 1; }; echo "== $1"; }
done_() { touch "$out/.done-$1"; }

if step plan; then
  # The tree keeps the repository layout, because the workspace includes files from outside it.
  mkdir -p "$scratch"
  rsync -a --delete --exclude target "$root/modules/veloqrs/rust/" "$scratch/"
  for f in src/features/insights/lib/insightsAsk.json web/connect/methods.json; do
    mkdir -p "$tree/$(dirname "$f")" && cp "$root/$f" "$tree/$f"
  done
  COMPARISONS="$(cfg rustComparisonsPerFunction)" python3 "$root/measure/rust-tests/mutants.py" plan \
    "$scratch/veloqrs" "$out/rust-plan.json" "$(cfg rustPerModule)" "$(cfg seed)" "${rust_modules[@]}"
  python3 "$root/measure/rust-tests/mutants.py" apply "$scratch/veloqrs" "$out/rust-plan.json"
  done_ plan
fi

if step build; then
  cd "$scratch"
  cargo metadata --format-version 1 >"$out/rust-meta.json"
  cargo nextest list -p veloqrs --features synthetic --list-type binaries-only --message-format json >"$out/rust-binaries.json"
  done_ build
fi

if step trace; then
  cd "$scratch"
  trace="$out/trace"
  rm -rf "$trace" && mkdir -p "$trace"
  VELOQ_MUTANT=0 VELOQ_MUTANT_TRACE="$trace" cargo nextest run --binaries-metadata "$out/rust-binaries.json" \
    --cargo-metadata "$out/rust-meta.json" --no-fail-fast --hide-progress-bar --status-level fail --final-status-level none || true
  python3 "$here/trace_reach.py" "$trace" "$out/rust-binaries.json" "$out/rust-reach.json"
  rm -rf "$trace"
  done_ trace
fi

# rust_run.py resumes from rust-results.json, so it runs on every call.
echo "== rust faults"
python3 "$here/rust_run.py" "$scratch" "$out"
if step vault; then
  python3 "$here/rust_vault.py" "$scratch" "$out"
  done_ vault
fi

if step coverage; then
  printf '%s\n' "${ts_modules[@]}" >"$out/ts-modules.txt"
  rm -f "$out/coverage.jsonl"
  cd "$root"
  COVERAGE_MODULES="$out/ts-modules.txt" COVERAGE_BY_FILE="$out/coverage.jsonl" CI=1 \
    npx jest --config measure/test-suite-census/jest.coverage.config.js --selectProjects app dom --coverage \
    --coverageReporters=none --reporters=default --reporters=./measure/test-suite-census/coverageByFile.cjs || true # a failing suite is read from the map, not fatal
  done_ coverage
fi

if step ts; then
  cd "$root"
  rm -f "$out"/ts-*.jsonl
  PER="$(cfg tsPerModule)" COVERAGE_BY_FILE="$out/coverage.jsonl" node "$here/ts.mjs" "$out/ts-all.jsonl" "${ts_modules[@]}"
  done_ ts
fi

python3 "$here/report.py" "$out"
