#!/usr/bin/env sh
# Run the largest-text-size flow on an Android handset at the largest system font,
# then again at the largest display size, and put both back however the run ends.
#
#   ANDROID_SERIAL=<serial> LARGEST_DISPLAY_DENSITY=<dpi> scripts/largest-text-size-android.sh
#
# LARGEST_DISPLAY_DENSITY is the handset's largest display size step, in dpi, as
# `wm density` takes it. The repository does not record it, so read it off the
# handset before the first run. The font scale put back is the one it had.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."

# The settings change is made under the handset lock, so no run reads a half-set phone.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$here/with-device-lock.sh" "$0" "$@"
fi

: "${ANDROID_SERIAL:?ANDROID_SERIAL names the handset}"
: "${LARGEST_DISPLAY_DENSITY:?LARGEST_DISPLAY_DENSITY is the largest display size step, in dpi}"

. "$here/lib/maestro-app-id.sh"
app_id=$(veloq_maestro_app_id "$here") || exit 1

font=$(adb -s "$ANDROID_SERIAL" shell settings get system font_scale | tr -d '\r')
[ "$font" != null ] || font=1.0

restore() {
  adb -s "$ANDROID_SERIAL" shell wm density reset >/dev/null 2>&1 || true
  adb -s "$ANDROID_SERIAL" shell settings put system font_scale "$font" >/dev/null 2>&1 || true
}
trap restore EXIT

flow() {
  "$here/with-maestro.sh" test .maestro/largest-text-size.yaml -e "APP_ID=$app_id" --no-ansi
}

adb -s "$ANDROID_SERIAL" shell settings put system font_scale 2.0
flow
adb -s "$ANDROID_SERIAL" shell wm density "$LARGEST_DISPLAY_DENSITY"
flow
