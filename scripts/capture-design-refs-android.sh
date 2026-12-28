#!/usr/bin/env sh
# Capture the design reference set on an Android device or emulator:
#
#   scripts/capture-design-refs-android.sh [--theme light|dark] [--only NAME]
#       [--install debug|release|FILE.apk [--native]]
#
# The device lock is held from the install to the last capture, so no other session can install in
# between. The run refuses an installed app whose build stamp is not the one it was built for: that
# of the APK --install names (`install-apk.sh` installs it, --native passed on), else this tree's.
# It checks before the first flow and after each theme, and writes the stamp to
# screenshots/design-refs/<theme>/manifest.json only for a theme that passed. APP_ID names the app.
#
# The captures land in screenshots/design-refs/<theme>/<screen>-<page>.png, which the design files
# read. Light then dark, one screen per Maestro command under a timeout, so a hang stops the run
# and names its screen. The units are .maestro/design-refs/screens/*.yaml (one screen each) and
# .maestro/design-refs/nav/*.yaml (one tapped-through group each).
# The status bar is pinned with SystemUI demo mode for the run, so
# the clock, the battery and the notification icons draw the same every time,
# and released again when the run ends, however it ends. A phone whose SystemUI
# rejects the pin (One UI) has the strip flattened in each capture instead.
#
# Demo mode is entered by setup.yaml, which refuses an app signed into a real
# account, so run this on an emulator or a device holding no session.
#
# A page scroll is a mouse wheel scroll that scripts/design-ref-scroll.js serves, and the flows ask
# for it at SCROLL_URL: a swipe lands up to 40 px apart from run to run, and a wheel notch does not.
#
# DESIGN_REFS_TIMEOUT is the seconds one unit may take (default 600). DESIGN_REFS_MAESTRO names
# the command that runs a flow, for tests.

set -eu

# A flow's launchApp force-stops the app and another session can install over it, so the run holds
# the device.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"
fi

start=$PWD
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."

themes="light dark"
only=""
install=""
native=""
while [ $# -gt 0 ]; do
  case "$1" in
    --theme) themes=$2; shift 2 ;;
    --only) only=$2; shift 2 ;;
    --install) install=$2; shift 2 ;;
    --native) native=--native; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

maestro=${DESIGN_REFS_MAESTRO:-"$here/with-maestro.sh"}
limit=${DESIGN_REFS_TIMEOUT:-600}
flows=.maestro/design-refs

. "$here/lib/maestro-app-id.sh"
app=$(veloq_maestro_app_id "$here")

# The build stamp of the installed app, empty when there is none to read.
installed_stamp() {
  path=$(adb shell pm path "$app" </dev/null | tr -d '\r' | sed -n 's/^package://p' | head -n 1)
  [ -n "$path" ] || return 0
  adb exec-out unzip -p "$path" assets/app.config </dev/null | node -e '
    try {
      const config = JSON.parse(require("fs").readFileSync(0, "utf8"));
      process.stdout.write(config.extra?.buildCommit ?? "");
    } catch {}'
}

require_build() {
  installed=$(installed_stamp)
  if [ -z "$expected" ] || [ "$installed" != "$expected" ]; then
    echo "design refs: the installed $app (${installed:-no build stamp}) is not the build of this run ($expected)" >&2
    echo "design refs: pass --install so the install and the capture share one hold of the device" >&2
    exit 1
  fi
}

for theme in $themes; do
  rm -f "screenshots/design-refs/$theme/manifest.json"
done

if [ -n "$install" ]; then
  case "$install" in
    *.apk)
      case "$install" in /*) ;; *) install="$start/$install" ;; esac
      apk=$install
      ;;
    *) apk="android/app/build/outputs/apk/$install/app-$install.apk" ;;
  esac
  "$here/install-apk.sh" "$install" $native
  expected=$(node -e 'process.stdout.write(require("./scripts/lib/build-record.js").apkFacts(process.argv[1]).stamp ?? "")' "$apk")
else
  expected=$(node -e 'process.stdout.write(require("./scripts/lib/build-stamp.js").buildStamp("."))')
fi
require_build

# The recovery key shows only behind a screen lock, so an emulator holds a PIN for the capture.
. "$here/lib/device-pin.sh"
veloq_pin_set "${VELOQ_DEVICE_SERIAL:-${ANDROID_SERIAL:-}}" || exit 1
pin_env=()
while IFS= read -r a; do [ -n "$a" ] && pin_env+=("$a"); done <<EOF_PIN
$(veloq_pin_args)
EOF_PIN

bar="$here/design-refs-status-bar.sh"
masked=0
if [ -z "${DESIGN_REFS_MAESTRO:-}" ]; then
  trap 'veloq_pin_clear; "$bar" release' EXIT
  "$bar" pin || { [ $? -eq 3 ] && masked=1 || exit 1; }
fi

# Only the server this run started is stopped, by its own process id.
scroll_out=$(mktemp)
node "$here/design-ref-scroll.js" >"$scroll_out" &
scroll_pid=$!
trap 'veloq_pin_clear; kill "$scroll_pid" 2>/dev/null || true; rm -f "$scroll_out"; [ -n "${DESIGN_REFS_MAESTRO:-}" ] || "$bar" release' EXIT
scroll_port=""
for _ in $(seq 1 50); do
  scroll_port=$(head -n 1 "$scroll_out")
  [ -z "$scroll_port" ] || break
  sleep 0.1
done
[ -n "$scroll_port" ] || { echo "design refs: the page scroll server did not start" >&2; exit 1; }
scroll_url="http://127.0.0.1:$scroll_port"

mkdir -p screenshots/design-refs
for theme in $themes; do
  rm -rf "screenshots/design-refs/$theme"
  mkdir -p "screenshots/design-refs/$theme"
  echo "$theme: setup"
  timeout "$limit" "$maestro" test "$flows/setup.yaml" -e "THEME=$theme" -e "SCROLL_URL=$scroll_url" ${pin_env[@]+"${pin_env[@]}"} || {
    echo "design refs: setup hung or failed in $theme" >&2
    exit 1
  }
  # The nav flows that are units are the ones navigation.yaml lists, the rest are helpers.
  nav=$(sed -n 's|^- runFlow: \(nav/.*\.yaml\)$|\1|p' "$flows/navigation.yaml")
  for flow in "$flows"/screens/*.yaml $(for n in $nav; do echo "$flows/$n"; done); do
    name=$(basename "$flow" .yaml)
    [ -z "$only" ] || [ "$name" = "$only" ] || continue
    echo "$theme: $name"
    timeout "$limit" "$maestro" test "$flow" -e "THEME=$theme" -e "SCROLL_URL=$scroll_url" ${pin_env[@]+"${pin_env[@]}"} || {
      echo "design refs: $name failed or hung in $theme, stopping" >&2
      exit 1
    }
  done
  # A phone whose SystemUI ignores the pin draws its real clock and battery, so the strip is flattened.
  if [ "$masked" -eq 1 ]; then
    "$bar" mask "screenshots/design-refs/$theme"
  fi
  require_build
  printf '{"appId":"%s","serial":"%s","buildStamp":"%s"}\n' \
    "$app" "${VELOQ_DEVICE_SERIAL:-${ANDROID_SERIAL:-}}" "$expected" \
    >"screenshots/design-refs/$theme/manifest.json"
done
