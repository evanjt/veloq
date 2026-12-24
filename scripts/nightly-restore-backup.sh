#!/bin/sh
# A sealed backup restored with its activities, once a day: build and install the debug variant on
# the emulator the other lanes use, then run scripts/restore-backup-run.sh. It takes the same
# image the release smoke does and runs after the wipe lane, so it starts from an installed debug
# build.
#
# Usage: scripts/nightly-restore-backup.sh
# VELOQ_SMOKE_AVD: the emulator image, Pixel_5_API_35 by default.
#
# The exit is 0 when every shared ride came back and 1 otherwise. A host with no emulator tooling
# or no rclone fails the lane by name.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."

avd=${VELOQ_SMOKE_AVD:-Pixel_5_API_35}
ANDROID_SERIAL=$(scripts/boot-emulator.sh "$avd") || {
  echo "nightly-restore-backup: no emulator could be booted from $avd" >&2
  exit 1
}
export ANDROID_SERIAL

npm run android:debug
scripts/install-apk.sh debug
scripts/restore-backup-run.sh
