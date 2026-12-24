#!/bin/sh
# The host names a fresh release build asks for, per stage, against the list in
# scripts/baselines/egress-hosts.json. A library that contacts its vendor at start is invisible to
# the unit suites, and the privacy page says nothing leaves the phone that the athlete did not turn on.
#
# Usage: scripts/nightly-egress.sh
# VELOQ_EGRESS_AVD: a google_apis image (not a Play Store one, which refuses adb root), Pixel_5_API_35_apis by default.
# VELOQ_EGRESS_IDLE: seconds the first stage is left alone, 120 by default.
#
# The emulator records every packet with -tcpdump, and the stages are cut out by clock time. DNS
# names are read, so the capture holds Play services' own lookups too: those are the `shared`
# list, and anything else in a stage is the app's. Stages: first-launch (no account, left idle),
# demo with the map shown (the smoke flow, compared under the `map` list), then scanner (the QR scanner opened from Linked devices,
# which starts ML Kit, and left open). The push on and off stage is not driven yet.
#
# The emulator it boots is dedicated to this image, so the lanes after it find the host's shared
# emulator as the smoke left it.
#
# A host with no emulator tooling or no tcpdump fails the lane by name.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."

command -v tcpdump >/dev/null 2>&1 || {
  echo "nightly-egress: tcpdump is not installed on this host" >&2
  exit 1
}

# The emulator is booted once, here, and the run re-executes through the device lock with its
# capture directory, so the lock is taken on the serial and the capture is not started twice.
if [ -z "${VELOQ_EGRESS_WORK:-}" ]; then
  VELOQ_EGRESS_WORK=$(mktemp -d)
  export VELOQ_EGRESS_WORK
  avd=${VELOQ_EGRESS_AVD:-Pixel_5_API_35_apis}
  # Its own emulator, on its own port, whatever image another lane left running: the host's single
  # shared emulator would otherwise refuse this image while the smoke's is up.
  already=$(adb devices 2>/dev/null | awk 'NR > 1 && $2 == "device" { print $1 }')
  ANDROID_SERIAL=$(VELOQ_EMULATOR_DEDICATED=1 scripts/boot-emulator.sh "$avd" -tcpdump "$VELOQ_EGRESS_WORK/capture.pcap") || {
    echo "nightly-egress: no emulator could be booted from $avd" >&2
    rm -rf "$VELOQ_EGRESS_WORK"
    exit 1
  }
  export ANDROID_SERIAL
  if ! printf '%s\n' "$already" | grep -qx "$ANDROID_SERIAL"; then
    VELOQ_EGRESS_STARTED=$ANDROID_SERIAL
    export VELOQ_EGRESS_STARTED
  fi
fi

# One thing at a time against one handset: the install and the launch kill whatever another
# session is measuring on it.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$PWD/scripts/with-device-lock.sh" "$PWD/scripts/nightly-egress.sh" "$@"
fi

work=$VELOQ_EGRESS_WORK
# An emulator this run launched is stopped on exit, one already running is left to its owner.
if [ -n "${VELOQ_EGRESS_STARTED:-}" ]; then
  trap 'adb -s "$VELOQ_EGRESS_STARTED" emu kill >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
else
  trap 'rm -rf "$work"' EXIT
fi
pcap=$work/capture.pcap
serial=$ANDROID_SERIAL

# A reused emulator was started without -tcpdump and records nothing, so stop it and say so.
sleep 2
[ -s "$pcap" ] || {
  echo "nightly-egress: $serial is not recording to $pcap. Stop it with 'adb -s $serial emu kill' and run again." >&2
  exit 1
}

npm run android:prod
app_id=$(APP_VARIANT=production node scripts/lib/app-identity.js appId)

# A fresh install, so nothing earlier was granted or registered.
adb shell pm clear "$app_id" >/dev/null

first_start=$(date +%s)
adb shell monkey -p "$app_id" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep "${VELOQ_EGRESS_IDLE:-120}"
first_end=$(date +%s)

scripts/with-maestro.sh test -e "APP_ID=$app_id" .maestro/smoke.yaml
demo_end=$(date +%s)

# Runs in the session smoke left, so the scanner window begins where the demo window ends.
scripts/with-maestro.sh test -e "APP_ID=$app_id" .maestro/egress-scanner.yaml
scanner_end=$(date +%s)

sleep 2
# The emulator stamps packets with local time as if it were UTC, so a window shifts back by the host's
# UTC offset to match them. Left unshifted, every window is empty and the lane cannot fail.
offset=$(date +%z | awk '{ s = substr($0, 1, 1) == "-" ? -1 : 1; print s * (substr($0, 2, 2) * 3600 + substr($0, 4, 2) * 60) }')
window() {
  tcpdump -tt -nr "$pcap" udp port 53 2>/dev/null |
    awk -v a="$1" -v b="$2" -v o="$offset" '$1 >= a - o && $1 <= b - o'
}
window "$first_start" "$first_end" >"$work/first-launch.txt"
window "$first_end" "$demo_end" >"$work/demo.txt"
window "$demo_end" "$scanner_end" >"$work/scanner.txt"

node scripts/egress-compare.mjs "first-launch=$work/first-launch.txt" "map=$work/demo.txt" "scanner=$work/scanner.txt"
