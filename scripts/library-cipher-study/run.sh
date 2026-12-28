#!/usr/bin/env bash
# Builds the probe against plain SQLite and against the encrypting build with
# each crypto provider, then prints open, read, write, backup and conversion
# timings at each library size, what the bytes on disk give away, whether each
# provider opens a library the others wrote with every row equal, and the arm64
# shared library size of each.
#
#   scripts/library-cipher-study/run.sh [sizes, default "1000 5000 10000"]
#
# Providers: openssl, the build's own statically linked OpenSSL; awslc, a
# provider over the libcrypto aws-lc-sys builds; rustcrypto, a provider over the
# pure Rust aes, cbc, hmac and sha2 crates. Timings are medians over fresh
# connections with a warm page cache. Take them twice and on a quiet machine.
# The arm64 step needs cargo-ndk and ANDROID_NDK_HOME, and is skipped without
# them. Exits non-zero when any provider fails to open another's library with
# every row equal.
set -euo pipefail
cd "$(dirname "$0")"
sizes=${1:-"1000 5000 10000"}
out=${STUDY_DIR:-$PWD/target/study}
keyed="openssl awslc rustcrypto"
mkdir -p "$out/work" "$out/stub"

# The custom providers take the cipher's own hook. The build still asks for a
# libcrypto by name, so an empty archive answers it and adds nothing.
ar rc "$out/stub/libcrypto.a"
with_kind() {
  local kind=$1
  shift
  case $kind in
    awslc | rustcrypto)
      LIBSQLITE3_FLAGS=-DSQLCIPHER_CRYPTO_CUSTOM=study_provider_setup \
        OPENSSL_LIB_DIR=$out/stub OPENSSL_INCLUDE_DIR=$out/stub "$@"
      ;;
    *) "$@" ;;
  esac
}

for kind in plain $keyed; do
  with_kind "$kind" cargo build --release --features "$kind" --target-dir "$out/target/$kind"
done
bin() { echo "$out/target/$1/release/library-cipher-study"; }

for kind in plain $keyed; do "$(bin "$kind")" facts -; done
for n in $sizes; do
  for kind in plain $keyed; do
    "$(bin "$kind")" gen "$out/work/$kind-$n.db" "$n"
    "$(bin "$kind")" bench "$out/work/$kind-$n.db" "$n"
  done
  "$(bin plain)" gen "$out/work/source-$n.db" "$n"
  for kind in $keyed; do
    "$(bin "$kind")" convert "$out/work/source-$n.db" "$out/work/converted-$kind-$n.db"
  done
  rm -f "$out/work/"*"-$n.db"*
done

# The whole-file copy decides between providers, so it is taken again on the
# largest library with the providers interleaved round by round, which spreads
# the machine's load across them. Min and median per provider, and each against
# openssl.
last=${sizes##* }
rounds=${COPY_ROUNDS:-15}
for kind in $keyed; do "$(bin "$kind")" gen "$out/work/copy-$kind.db" "$last"; done
for _ in $(seq "$rounds"); do
  for kind in $keyed; do "$(bin "$kind")" copy "$out/work/copy-$kind.db" 1; done
done | awk -v n="$last" '
  { sub("ms=", "", $3); ms[$2] = ms[$2] " " $3 }
  END {
    for (k in ms) {
      c = split(substr(ms[k], 2), v, " ")
      for (i = 1; i <= c; i++) for (j = i + 1; j <= c; j++) if (v[j] < v[i]) { t = v[i]; v[i] = v[j]; v[j] = t }
      min[k] = v[1]; med[k] = v[int((c + 1) / 2)]
    }
    for (k in ms) printf "COPY %s n=%d runs=%d min_ms=%.1f median_ms=%.1f min_vs_openssl=%.3f median_vs_openssl=%.3f\n",
      k, n, c, min[k], med[k], min[k] / min["openssl"], med[k] / med["openssl"]
  }' | sort
rm -f "$out/work/copy-"*
# Each provider's page cipher and page HMAC alone, which say where a gap in the
# copy comes from.
for kind in $keyed; do "$(bin "$kind")" prims 20000; done

first=${sizes%% *}
"$(bin plain)" gen "$out/work/plain.db" "$first"
"$(bin plain)" inspect "$out/work/plain.db"
for kind in $keyed; do
  "$(bin "$kind")" gen "$out/work/$kind.db" "$first"
  "$(bin "$kind")" inspect "$out/work/$kind.db" 2>/dev/null
done

# Every provider writes the same library, so each must read every other's back
# exactly as the plain build reads its own.
"$(bin plain)" gen "$out/work/plain.db" "$first"
want=$("$(bin plain)" digest "$out/work/plain.db")
echo "XOPEN reference $want"
failed=0
for writer in $keyed; do
  "$(bin "$writer")" gen "$out/work/$writer.db" "$first"
  for reader in $keyed; do
    got=$("$(bin "$reader")" digest "$out/work/$writer.db" 2>&1 || true)
    equal=false
    [ "$got" = "$want" ] && equal=true
    [ "$equal" = true ] || failed=1
    echo "XOPEN writer=$writer reader=$reader equal=$equal ${got//$'\n'/ }"
  done
done

if command -v cargo-ndk >/dev/null && [ -n "${ANDROID_NDK_HOME:-}" ]; then
  strip=$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip
  for kind in plain $keyed; do
    with_kind "$kind" cargo ndk -t arm64-v8a build --release --lib --features "$kind" \
      --target-dir "$out/target/$kind"
    lib=$out/target/$kind/aarch64-linux-android/release/liblibrary_cipher_study.so
    cp "$lib" "$out/$kind.so"
    "$strip" "$out/$kind.so"
    echo "SIZE $kind stripped=$(stat -c %s "$out/$kind.so") gzip=$(gzip -9c "$out/$kind.so" | wc -c)"
  done
fi
rm -rf "$out/work"
if [ "$failed" != 0 ]; then
  echo "XOPEN failed: a provider did not read another's library with every row equal" >&2
  exit 1
fi
