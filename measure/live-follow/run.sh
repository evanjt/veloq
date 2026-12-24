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
# LF_DEVICE=1 runs the device rules, which keep a following that leaves the line.
# The unit tests in the probe run without --ignored: drop it and pass `live_follow_measure::tests`.
#
# The probe is copied into the engine crate and removed again.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
RUST=$(cd "$HERE/../../modules/veloqrs/rust" && pwd)
DIR=$RUST/veloqrs/src/persistence/sections
MOD=$DIR/mod.rs
cp "$HERE/live_follow_measure.rs" "$DIR/tests/live_follow_measure.rs"
cp "$MOD" "$MOD.live-follow"
trap 'mv "$MOD.live-follow" "$MOD"; rm -f "$DIR/tests/live_follow_measure.rs"' EXIT
# A sibling corpus measure may not build on a given head; this run needs only its own.
sed -i '/feature = "real-corpus"/{N;/notification_agreement_measure/{N;d}}' "$MOD"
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
cd "$RUST"
cargo test -p veloqrs --release --features real-corpus --lib live_follow_measure -- --ignored --nocapture
