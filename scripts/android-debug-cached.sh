#!/bin/sh
# Put a debug build of this tree on the handset, building its native half only
# when no build on this host already has it.
#
# Most device work changes only TypeScript, and a debug build's native half
# (generated project, engine, Gradle) is then the one the last job built. So
# this asks the host's store (`scripts/native-build-cache.js`) for a build with
# this tree's native fingerprint first. On a hit it installs that build, which
# the installer checks by the fingerprint, and the app's JavaScript must then
# come from this tree's Metro: run `scripts/serve-tree-js.sh` before driving the
# app, or the screen under test is the stored build's code. On a miss it runs
# `npm run android:debug`, stores the result for the next job and installs it.
#
#   scripts/android-debug-cached.sh
#
# The selection is the one `npm run android:debug` builds, from APP_VARIANT,
# VELOQRS_RUST_PROFILE, VELOQRS_CARGO_FEATURES and the handset's ABI.
set -eu

cd "$(dirname "$0")/.."

export APP_VARIANT=dev
export VELOQRS_RUST_PROFILE="${VELOQRS_RUST_PROFILE:-release-dev}"
VELOQ_BUILD_ABI="${VELOQ_BUILD_ABI:-$(./scripts/android-device-abi.sh)}"
export VELOQ_BUILD_ABI

if apk=$(node scripts/native-build-cache.js fetch); then
  echo "android-debug-cached: this tree's native half is stored, installing $apk"
  ./scripts/install-apk.sh "$apk" --native
  echo "android-debug-cached: serve this tree's JavaScript with scripts/serve-tree-js.sh"
  exit 0
fi

npm run android:debug
node scripts/native-build-cache.js store
exec ./scripts/install-apk.sh debug
