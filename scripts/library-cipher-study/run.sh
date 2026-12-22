#!/usr/bin/env bash
# Builds the probe against plain SQLite and against the encrypting build, then
# prints open, read, write, backup and conversion timings at each library size,
# what the bytes on disk give away, and the arm64 shared library size of each.
#
#   scripts/library-cipher-study/run.sh [sizes, default "1000 5000 10000"]
#
# Timings are medians over fresh connections with a warm page cache. Take them
# twice and on a quiet machine. The arm64 step needs cargo-ndk and
# ANDROID_NDK_HOME, and is skipped without them.
set -euo pipefail
cd "$(dirname "$0")"
sizes=${1:-"1000 5000 10000"}
out=${STUDY_DIR:-${TMPDIR:-/tmp}/library-cipher-study}
mkdir -p "$out/work"

cargo build --release --features plain --target-dir "$out/target/plain"
cargo build --release --features cipher --target-dir "$out/target/cipher"
plain=$out/target/plain/release/library-cipher-study
cipher=$out/target/cipher/release/library-cipher-study

"$plain" facts -
"$cipher" facts -
for n in $sizes; do
  "$plain" gen "$out/work/plain-$n.db" "$n"
  "$cipher" gen "$out/work/cipher-$n.db" "$n"
  "$plain" bench "$out/work/plain-$n.db" "$n"
  "$cipher" bench "$out/work/cipher-$n.db" "$n"
  "$plain" gen "$out/work/source-$n.db" "$n"
  "$cipher" convert "$out/work/source-$n.db" "$out/work/converted-$n.db"
done
first=${sizes%% *}
"$plain" inspect "$out/work/plain-$first.db"
"$cipher" inspect "$out/work/cipher-$first.db" 2>/dev/null

if command -v cargo-ndk >/dev/null && [ -n "${ANDROID_NDK_HOME:-}" ]; then
  strip=$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip
  for kind in plain cipher; do
    cargo ndk -t arm64-v8a build --release --lib --features "$kind" \
      --target-dir "$out/target/$kind"
    lib=$out/target/$kind/aarch64-linux-android/release/liblibrary_cipher_study.so
    cp "$lib" "$out/$kind.so"
    "$strip" "$out/$kind.so"
    echo "SIZE $kind stripped=$(stat -c %s "$out/$kind.so") gzip=$(gzip -9c "$out/$kind.so" | wc -c)"
  done
fi
rm -rf "$out/work"
