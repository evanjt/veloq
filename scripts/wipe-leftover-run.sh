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
# The linked device needs the Python package built from this tree (`maturin develop` in
# python/veloq) and network access to the relay the app pairs through.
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

# One thing at a time against one handset: the install and the launch kill whatever another
# session is measuring on it.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$PWD/scripts/with-device-lock.sh" "$PWD/scripts/wipe-leftover-run.sh" "$@"
fi

name=${VELOQ_WIPE_MARKER_NAME:-Zebra Quartz Lane}
lat=${VELOQ_WIPE_MARKER_LAT:-47.2915}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# A computer linked under the marker, left linked.
python3 scripts/link-python-emulator.py --serial "$ANDROID_SERIAL" --leave-linked "$name $lat"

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
share() {
  adb shell am start -W -n "$pkg/.MainActivity" -a android.intent.action.SEND -t "$2" \
    --eu android.intent.extra.STREAM "content://media/external/file/$1" --grant-read-uri-permission >/dev/null
  sleep 8
}
share "$id" application/fit

# A ride in a GPX file, named by the marker, which the share imports as an activity.
ride=veloq-wipe-shared-ride.gpx
{
  printf '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="wipe-leftover-run" xmlns="http://www.topografix.com/GPX/1/1">\n'
  printf '<trk><name>%s %s</name><trkseg>\n' "$name" "$lat"
  awk -v lat="$lat" 'BEGIN { for (i = 0; i < 60; i++) printf "<trkpt lat=\"%.6f\" lon=\"%.6f\"><ele>%d</ele><time>2026-03-01T08:%02d:%02dZ</time></trkpt>\n", lat + i * 0.0003, 8.5417 + i * 0.0002, 400 + i % 7, int(i / 6), (i % 6) * 10 }'
  printf '</trkseg></trk>\n</gpx>\n'
} >"$work/$ride"
adb push "$work/$ride" "/sdcard/Download/$ride" >/dev/null
adb shell "am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/$ride" >/dev/null
rideid=
for _ in 1 2 3 4 5 6 7 8 9 10; do
  rideid=$(adb shell "content query --uri content://media/external/file --projection _id:_display_name --where \"_display_name='$ride'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -n 1)
  [ -n "$rideid" ] && break
  sleep 1
done
[ -n "$rideid" ] || {
  echo "wipe-leftover-run: the media store never listed $ride" >&2
  exit 1
}
share "$rideid" application/gpx+xml

mkdir -p screenshots
scripts/with-maestro.sh test -e "APP_ID=$pkg" -e "MARKER=$name $lat" .maestro/wipe-leftovers.yaml
adb shell am force-stop "$pkg"
adb shell rm -f "/sdcard/Download/$shared" "/sdcard/Download/$ride"

VELOQ_WIPE_MARKERS="$name
$lat" scripts/check-wipe-leftovers.sh "$pkg"
