#!/bin/sh
# Seed the made-up athlete on a debug build, run Delete library, stop the app and judge what the
# phone still holds. The doors seeded here are a file shared into the app, a section renamed to
# the marker, a recording saved under it, a settings change, a local backup and an export; the pull and the judging are
# scripts/check-wipe-leftovers.sh, which reads the allowlist.
#
# Usage: scripts/wipe-leftover-run.sh [package]
# ANDROID_SERIAL: the emulator, as `scripts/boot-emulator.sh` prints it. Unset, the AVD named by
#   VELOQ_SMOKE_AVD (Pixel_5_API_35 by default) is booted.
# VELOQ_WIPE_MARKER_NAME, VELOQ_WIPE_MARKER_LAT: the rare name and coordinate every seed carries.
#
# The debug build must already be installed (`npm run android:debug`, then
# `npm run install:android dev`); a release build refuses `run-as`, so the check stops at exit 2.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."
pkg=${1:-$(APP_VARIANT=dev node scripts/lib/app-identity.js appId)}

if [ -z "${ANDROID_SERIAL:-}" ]; then
  ANDROID_SERIAL=$(scripts/boot-emulator.sh "${VELOQ_SMOKE_AVD:-Pixel_5_API_35}") || {
    echo "wipe-leftover-run: no emulator could be booted" >&2
    exit 1
  }
  export ANDROID_SERIAL
fi

name=${VELOQ_WIPE_MARKER_NAME:-Zebra Quartz Lane}
lat=${VELOQ_WIPE_MARKER_LAT:-47.2915}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# A file another app shares into Veloq: a FIT-typed file carrying the markers, offered through the
# media store and sent with the share intent the app's manifest accepts.
shared=veloq-wipe-shared-ride.fit
printf '%s %s' "$name" "$lat" >"$work/$shared"
adb push "$work/$shared" "/sdcard/Download/$shared" >/dev/null
adb shell "am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/$shared" >/dev/null
id=
for _ in 1 2 3 4 5 6 7 8 9 10; do
  id=$(adb shell "content query --uri content://media/external/file --projection _id:_display_name --where \"_display_name='$shared'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -n 1)
  [ -n "$id" ] && break
  sleep 1
done
[ -n "$id" ] || {
  echo "wipe-leftover-run: the media store never listed $shared" >&2
  exit 1
}
adb shell am start -W -n "$pkg/.MainActivity" -a android.intent.action.SEND -t application/fit \
  --eu android.intent.extra.STREAM "content://media/external/file/$id" --grant-read-uri-permission >/dev/null
sleep 8

mkdir -p screenshots
scripts/with-maestro.sh test -e "APP_ID=$pkg" -e "MARKER=$name $lat" .maestro/wipe-leftovers.yaml
adb shell am force-stop "$pkg"
adb shell rm -f "/sdcard/Download/$shared"

VELOQ_WIPE_MARKERS="$name
$lat" scripts/check-wipe-leftovers.sh "$pkg"
