#!/bin/sh
# Write every section pass and its time for the local corpus and for each
# GeoLife person, then score the faster-or-slower rule on them.
#
#   run.sh TRACEMATCH_TREE OUT_DIR
#
# TRACEMATCH_CORPUS and LAB_GEOLIFE_DIR name the data. OUT_DIR holds private
# passes and must stay outside every repository. The probe is copied into the
# tree's tests and removed again.
set -eu
T=$1; O=$2
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$O"
cp "$HERE/section_pass_times.rs" "$T/tests/section_pass_times.rs"
trap 'rm -f "$T/tests/section_pass_times.rs"' EXIT
for c in full geolife; do
  [ -s "$O/$c.jsonl" ] || (cd "$T" && PROBE_CORPUS=$c PROBE_OUT="$O/$c.tmp" \
    cargo test --release --features real-corpus,public-corpus --test section_pass_times -- --nocapture 2>&1 \
    | grep -E '^FOLD|panicked|error' ; mv "$O/$c.tmp" "$O/$c.jsonl")
done
python3 -I "$HERE/score.py" "$O/full.jsonl" "$O/geolife.jsonl"
