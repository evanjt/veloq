#!/bin/sh
# Capture what Today View draws for the app's widgets when it is opened from the lock screen.
#
# Runs on a Mac with Xcode and Maestro, against a simulator made for the run with the dev build
# installed and demo mode entered (.maestro/helpers/setup-demo-mode.yaml).
#
#   scripts/measure/locked-widget-today-view/run.sh <udid> [OUT]
#
# add-widget.yaml puts one widget from the app's gallery page into Today View; PAGES is how many
# swipes into the gallery the wanted widget sits (1 was Summary medium, 4 Latest activity medium).
# locked-today-view.yaml locks, opens Today View from the lock screen, captures it, then swipes
# back and captures the lock screen, which proves the phone stayed locked.
#
# A simulator holds no passcode (its Settings > Passcode pane is empty), so this shows the
# locked-without-passcode case only.
set -eu
udid=$1
out=${2:-locked-widget-captures}
here=$(cd "$(dirname "$0")" && pwd)

# Every session on the Mac shares its booted simulator, so the run takes turns on it.
if [ -z "${VELOQ_SIM_LOCK_HELD:-}" ]; then
  exec "$here/../../with-simulator-lock.sh" "$udid" "$0" "$@"
fi
for pages in 1 4; do
  maestro --device "$udid" test -e PAGES="$pages" "$here/add-widget.yaml"
done
maestro --device "$udid" test --test-output-dir "$out" "$here/locked-today-view.yaml"
find "$out" -name 'm_locked_*.png'
