#!/bin/sh
# Print how each GeoLife person's section catalogue spreads over visits, area
# and length.
#
#   LAB_GEOLIFE_DIR=".../Geolife Trajectories 1.3/Data" run.sh TRACEMATCH_TREE [MIN_TRIPS]
#
# The probe is copied into the tree's examples and removed again.
set -eu
T=$1; MIN=${2:-20}
HERE=$(cd "$(dirname "$0")" && pwd)
cp "$HERE/visit_spread.rs" "$T/examples/section_visit_spread.rs"
trap 'rm -f "$T/examples/section_visit_spread.rs"' EXIT
(cd "$T" && cargo run --release --example section_visit_spread -- "$MIN")
