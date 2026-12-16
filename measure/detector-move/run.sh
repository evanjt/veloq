#!/bin/sh
# Judge a detector move by geometry: fold every corpus at BEFORE and AFTER,
# then score each side's members against the tracks themselves.
#
#   run.sh WORK_DIR BEFORE_TREE AFTER_TREE
#
# The trees are tracematch checkouts under WORK_DIR/trees. TRACEMATCH_CORPUS
# and LAB_GEOLIFE_DIR name the data. Everything is written under WORK_DIR/out,
# which holds private tracks and must stay outside every repository.
set -eu
M=$1; B=$2; A=$3
mkdir -p "$M/out"
HERE=$(cd "$(dirname "$0")" && pwd)
probe() { # tree, then env pairs
  t=$1; shift
  mkdir -p "$M/out/$t"
  cp "$HERE/detector_move_probe.rs" "$M/trees/$t/tests/"
  (cd "$M/trees/$t" && env "$@" PROBE_OUT="$M/out/$t" CARGO_TARGET_DIR="$M/target/$t" \
    cargo test --release --features real-corpus,public-corpus --test detector_move_probe -- --nocapture 2>&1 \
    | grep -E '^FOLD|^TENET|panicked')
}
for c in full geolife; do
  [ -f "$M/out/$B/$c.done" ] || { probe "$B" PROBE_CORPUS=$c PROBE_TRACKS=1 > "$M/out/$B-$c.txt"; touch "$M/out/$B/$c.done"; }
  [ -f "$M/out/$A/$c.done" ] || { probe "$A" PROBE_CORPUS=$c PROBE_TENETS=1 > "$M/out/$A-$c.txt"; touch "$M/out/$A/$c.done"; }
done
mkdir -p "$M/out/spatial"
for idx in "$M/out/$B"/*.tracks.idx; do
  n=$(basename "$idx" .tracks.idx)
  python3 -I "$HERE/spatial.py" "$M/out/$B/$n" "$M/out/$B/$n.sections.jsonl" "$M/out/$A/$n.sections.jsonl" \
    "$M/out/spatial/$B-to-$A-$n" > /dev/null
done
python3 -I "$HERE/summarise.py" "$M/out/spatial/$B-to-$A-"
