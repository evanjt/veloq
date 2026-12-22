#!/bin/sh
# Delete library on an emulator, once a day: build and install the debug variant, seed the made-up
# athlete, run the wipe and judge what the phone still holds (scripts/wipe-leftover-run.sh). A
# release build refuses `run-as`, so this lane builds its own debug build, and it takes the same
# emulator image the release smoke does.
#
# Usage: scripts/nightly-wipe-leftovers.sh
# VELOQ_SMOKE_AVD: the emulator image, Pixel_5_API_35 by default.
#
# The exit is 0 when nothing is left outside the allowlist and 1 otherwise. A host with no emulator
# tooling fails the lane by name.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."

avd=${VELOQ_SMOKE_AVD:-Pixel_5_API_35}
ANDROID_SERIAL=$(scripts/boot-emulator.sh "$avd") || {
  echo "nightly-wipe-leftovers: no emulator could be booted from $avd" >&2
  exit 1
}
export ANDROID_SERIAL

npm run android:debug
scripts/install-apk.sh debug
scripts/wipe-leftover-run.sh
