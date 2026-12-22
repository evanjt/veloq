#!/bin/sh
# Count the GPS points a recording keeps when the phone clock disagrees with
# real time.
#
#   ANDROID_SERIAL=emulator-5554 scripts/measure-clock-offset/run.sh START_OFFSET_S [STEP_S]
#
# START_OFFSET_S is added to the phone clock before the ride starts. STEP_S,
# when given, is added to the clock again halfway through the fixes (negative
# moves it back). Sixty fixes are fed one a second along a straight line at
# 5 m/s, then the ride's crash backup is read off the phone and the kept
# points are counted. The clock is put back and the ride discarded at the end.
#
# FIX_TIME=true feeds the fixes through a test `gps` provider stamped with the
# host's time, so the fix clock stays right while the phone clock is wrong.
# The default feeds them with `adb emu geo fix`, which the emulator
# stamps with the phone clock.
#
# Auto-pause must be off in the app's recording settings: a test-provider fix
# carries no speed, and the ride would pause itself.
#
# Emulator only: the clock is stepped with `cmd time_detector
# set_time_state_for_tests`.
set -eu

# The run resets the app and the phone clock, so it holds the phone throughout.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/../with-device-lock.sh" "$0" "$@"
fi

offset=${1:?start offset in seconds}
step=${2:-0}
app=${APP_ID:-com.veloq.app.dev}
here=$(cd "$(dirname "$0")" && pwd)
root=$here/../..
fixes=60
fix_time=${FIX_TIME:-phone}

set_clock() {
  el=$(adb shell cat /proc/uptime | awk '{printf "%d", $1 * 1000}')
  adb shell cmd time_detector set_time_state_for_tests --elapsed_realtime "$el" \
    --unix_epoch_time "$((($(date +%s) + $1) * 1000))" --user_should_confirm_time false
}
skew() { echo "$(($(adb shell date +%s | tr -d '\r') - $(date +%s)))"; }
restore() {
  [ "$fix_time" != true ] || adb shell cmd location providers remove-test-provider gps
  set_clock 0
  adb shell cmd time_detector set_auto_detection_enabled true
}
trap restore EXIT

adb shell cmd time_detector set_auto_detection_enabled false
set_clock "$offset"
echo "clock skew before start: $(skew) s"

if [ "$fix_time" = true ]; then
  adb shell appops set com.android.shell android:mock_location allow
  adb shell cmd location providers add-test-provider gps
  adb shell cmd location providers set-test-provider-enabled gps true
fi

"$root/scripts/with-maestro.sh" test -e APP_ID="$app" "$here/start-ride.yaml" --no-ansi >/dev/null

i=0
while [ "$i" -lt "$fixes" ]; do
  if [ "$step" != 0 ] && [ "$i" -eq $((fixes / 2)) ]; then
    set_clock $((offset + step))
    echo "clock skew after step at fix $i: $(skew) s"
  fi
  # 5 m/s north: 0.000045 degrees of latitude a second. The last argument is knots.
  lat=$(awk -v i="$i" 'BEGIN { printf "%.6f", 46.520000 + i * 0.000045 }')
  if [ "$fix_time" = true ]; then
    adb shell cmd location providers set-test-provider-location gps \
      --location "$lat,6.630000" --accuracy 5 --time "$(($(date +%s) * 1000))"
  else
    adb emu geo fix 6.630000 "$lat" 400 12 9.7 >/dev/null
  fi
  i=$((i + 1))
  sleep 1
done

# The backup is written every 15 s while the ride is on screen.
sleep 20

# Each demo entry is a new athlete with its own backup file, and an earlier
# run's file can outlive it. This ride's is the newest start not after the
# phone's present.
phone_now=$(($(adb shell date +%s | tr -d '\r') * 1000))
adb shell "run-as $app sh -c 'for f in files/recording_backup*.json; do cat \$f; echo; done'" | node -e '
  const [fed, phoneNow] = process.argv.slice(1).map(Number);
  const b = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
    .filter((r) => r.startTime <= phoneNow).sort((x, y) => y.startTime - x.startTime)[0];
  const t = b.streams.time;
  const positioned = b.streams.latlng.filter(([a, o]) => a !== 0 || o !== 0).length;
  console.log(JSON.stringify({
    status: b.status, fed, samples: t.length, positioned,
    firstSec: t[0] ?? null, lastSec: t[t.length - 1] ?? null,
    distance: Math.round(b.streams.distance[b.streams.distance.length - 1] ?? 0),
    startAheadOfHostSec: Math.round((b.startTime - Date.now()) / 1000),
  }));' "$fixes" "$phone_now"

"$root/scripts/with-maestro.sh" test -e APP_ID="$app" "$here/discard-ride.yaml" --no-ansi >/dev/null || true
