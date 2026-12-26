#!/bin/sh
# Replay stored activities one fix a second against a few chosen section lines
# and print how often a follower starts, finishes and times them as the engine
# does.
#
#   run.sh [CACHE_DIR]
#
# Run from anywhere inside a checkout that sits under the directory holding
# `.cargo/config.toml`, which names where the corpora live. CACHE_DIR keeps each
# corpus's folded catalogue between runs. The rules are tuned with LF_* variables,
# and LF_CORPORA takes "library", "public" or both.
#
# LF_REPLAY picks the replay. `shipped`, the default, stores and loads what the watch does and
# follows by the watch's own rules, for each load rule at 24, 40, 48 and 64 loaded: LF_SPORTS takes
# "Run", "Ride" or both. `chosen` is the earlier replay over lines the activity itself passes, and
# LF_DEVICE=1 gives it rules that keep a following that leaves the line. `tests` runs the probe's
# unit tests, which need no corpus.
#
# The probe is copied into the engine crate and removed again.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
RUST=$(cd "$HERE/../../modules/veloqrs/rust" && pwd)
DIR=$RUST/veloqrs/src/persistence/sections
MOD=$DIR/mod.rs
SIBLINGS="$DIR/tests/arrival_order_measure.rs $RUST/veloqrs/src/persistence/tests/arrival_convergence_measure.rs"
cp "$HERE/live_follow_measure.rs" "$DIR/tests/live_follow_measure.rs"
cp "$MOD" "$MOD.live-follow"
for f in $SIBLINGS; do cp "$f" "$f.live-follow"; done
STUB=$(mktemp -d)
restore() {
    mv "$MOD.live-follow" "$MOD"
    for f in $SIBLINGS; do mv "$f.live-follow" "$f"; done
    rm -f "$DIR/tests/live_follow_measure.rs"
    rm -rf "$STUB"
}
trap restore EXIT
# A sibling corpus measure may not build on a given head; this run needs only its own.
sed -i '/feature = "real-corpus"/{N;/notification_agreement_measure/{N;d}}' "$MOD"
# Two more read the public loader's whole-second clock as a fraction, and stop the feature building.
for f in $SIBLINGS; do sed -i 's/|s| s\.round() as u32/|s| *s/' "$f"; done
cat >> "$MOD" <<'EOF'
#[cfg(all(test, feature = "real-corpus"))]
#[path = "tests/live_follow_measure.rs"]
mod live_follow_measure;
EOF
if [ -n "${1:-}" ]; then
    mkdir -p "$1"
    LIVE_FOLLOW_CACHE=$(cd "$1" && pwd)
    export LIVE_FOLLOW_CACHE
fi
# A release build of the command line tool refuses without its page; the replay never serves it.
if [ -z "${VELOQ_CONNECT_PAGE:-}" ]; then
    : > "$STUB/index.html"
    export VELOQ_CONNECT_PAGE="$STUB"
fi
cd "$RUST"
case "${LF_REPLAY:-shipped}" in
    shipped) set -- live_follow_measure::live_follow_shipped -- --ignored --nocapture ;;
    chosen) set -- live_follow_measure::live_follow_measure -- --ignored --nocapture ;;
    tests) set -- live_follow_measure::tests ;;
    *) echo "LF_REPLAY is shipped, chosen or tests" >&2; exit 2 ;;
esac
cargo test -p veloqrs --release --features real-corpus --lib "$@"
