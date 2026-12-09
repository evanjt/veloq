#!/bin/sh
# Builds each variant for wasm32-unknown-unknown and prints its raw and gzip
# size, or the first errors when it does not build. Needs a toolchain with the
# wasm32-unknown-unknown target: TOOLCHAIN=stable ./run.sh
set -u
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="$PWD/target"
out="$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/wasm_probe.wasm"
for features in core import core,import client; do
  rm -f "$out"
  if cargo "+${TOOLCHAIN:-stable}" build --quiet --release --target wasm32-unknown-unknown \
      --features "$features" 2>"$CARGO_TARGET_DIR/$features.log"; then
    printf '%-12s %8d bytes  %8d gzip\n' "$features" "$(wc -c <"$out")" "$(gzip -9c "$out" | wc -c)"
  else
    printf '%-12s does not build:\n' "$features"
    grep -E '^error' "$CARGO_TARGET_DIR/$features.log" | sort | uniq -c | sort -rn | head -8
  fi
done

# The native window around the system webview, for comparison.
if cargo "+${TOOLCHAIN:-stable}" build --quiet --release --manifest-path shell/Cargo.toml \
    --target-dir "$CARGO_TARGET_DIR/shell" 2>"$CARGO_TARGET_DIR/shell.log"; then
  printf '%-12s %8d bytes\n' shell "$(wc -c <"$CARGO_TARGET_DIR/shell/release/shell-probe")"
else
  printf '%-12s does not build, see %s\n' shell "$CARGO_TARGET_DIR/shell.log"
fi
