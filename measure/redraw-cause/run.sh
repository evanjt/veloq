#!/bin/sh
# Which stage of detection redraws a section the arriving activity never went
# near. Folds a corpus one activity at a time with trace hooks in the detector
# and prints, for every redrawn line, the first stage whose output differs.
#
#   run.sh TRACEMATCH_TREE OUT_DIR
#
# TRACEMATCH_TREE is a clean tracematch checkout the hooks are applied to and
# removed from. TRACEMATCH_CORPUS and LAB_GEOLIFE_DIR name the data. OUT_DIR
# gets one counts file per run and must stay outside every repository.
set -eu
T=$(cd "$1" && pwd); O=$2
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$O"
git -C "$T" apply "$HERE/hooks.patch"
cp "$HERE/redraw_cause.rs" "$T/tests/"
trap 'git -C "$T" apply -R "$HERE/hooks.patch"; rm -f "$T/tests/redraw_cause.rs"' EXIT
cd "$T"
cargo test --release --features real-corpus,public-corpus --test redraw_cause --no-run
run() { # name, then env pairs
  n=$1; shift
  env "$@" cargo test --release --features real-corpus,public-corpus --test redraw_cause \
    -- --nocapture --test-threads=1 2>&1 | grep -E '^R |^G |panicked' > "$O/$n.txt"
}
for c in full geolife; do
  run "$c-base" PROBE_CORPUS=$c
  run "$c-chain-off" PROBE_CORPUS=$c PROBE_CHAIN_OFF=1
  run "$c-lattice-1deg" PROBE_CORPUS=$c PROBE_QUANT=1.0
  run "$c-lattice-1deg-chain-off" PROBE_CORPUS=$c PROBE_QUANT=1.0 PROBE_CHAIN_OFF=1
  run "$c-grid-options" PROBE_CORPUS=$c PROBE_MODE=grid
done
grep -h 'FAR arrival' "$O"/*-base.txt
