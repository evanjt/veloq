#!/usr/bin/env sh
# Capture the design reference set on an Android device or emulator:
#
#   scripts/capture-design-refs-android.sh [--theme light|dark] [--only NAME]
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
# DESIGN_REFS_TIMEOUT is the seconds one unit may take (default 600). DESIGN_REFS_MAESTRO names
# the command that runs a flow, for tests.

set -eu

# A flow's launchApp force-stops the app, so the run holds the device.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ] && [ -z "${DESIGN_REFS_MAESTRO:-}" ]; then
  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"
fi

here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."

themes="light dark"
only=""
while [ $# -gt 0 ]; do
  case "$1" in
    --theme) themes=$2; shift 2 ;;
    --only) only=$2; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

maestro=${DESIGN_REFS_MAESTRO:-"$here/with-maestro.sh"}
limit=${DESIGN_REFS_TIMEOUT:-600}
flows=.maestro/design-refs

bar="$here/design-refs-status-bar.sh"
masked=0
if [ -z "${DESIGN_REFS_MAESTRO:-}" ]; then
  trap '"$bar" release' EXIT
  "$bar" pin || { [ $? -eq 3 ] && masked=1 || exit 1; }
fi

mkdir -p screenshots/design-refs
for theme in $themes; do
  rm -rf "screenshots/design-refs/$theme"
  mkdir -p "screenshots/design-refs/$theme"
  echo "$theme: setup"
  timeout "$limit" "$maestro" test "$flows/setup.yaml" -e "THEME=$theme" || {
    echo "design refs: setup hung or failed in $theme" >&2
    exit 1
  }
  # The nav flows that are units are the ones navigation.yaml lists, the rest are helpers.
  nav=$(sed -n 's|^- runFlow: \(nav/.*\.yaml\)$|\1|p' "$flows/navigation.yaml")
  for flow in "$flows"/screens/*.yaml $(for n in $nav; do echo "$flows/$n"; done); do
    name=$(basename "$flow" .yaml)
    [ -z "$only" ] || [ "$name" = "$only" ] || continue
    echo "$theme: $name"
    timeout "$limit" "$maestro" test "$flow" -e "THEME=$theme" || {
      echo "design refs: $name failed or hung in $theme, stopping" >&2
      exit 1
    }
  done
  # A phone whose SystemUI ignores the pin draws its real clock and battery, so the strip is flattened.
  if [ "$masked" -eq 1 ]; then
    "$bar" mask "screenshots/design-refs/$theme"
  fi
done
