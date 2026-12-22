#!/usr/bin/env sh
# Take the docs pictures on an Android device or emulator, by performing each walk in
# site/src/walks.json:
#
#   scripts/capture-docs-walks.sh [--only ID] [--walks FILE] [--check] [--theme light|dark]
#
# The installed app must be this tree's build (`npm run install:android debug`), and the run
# enters demo mode through the design reference setup flow, so it captures demo data in English
# and refuses an app signed into a real account. The status bar is pinned for the run and
# released however it ends. The walks, the checks at each step and the crop are in
# scripts/capture-docs-walks.ts; `--check` performs and judges the walks and writes nothing.
#
# The pictures land in site/src/assets/walks/<walk>.png, and with `--theme dark` as
# <walk>--dark.png beside it. Take the light run first: a dark run joins the record of the light
# picture of the same sources, and a page shows both. What each was taken from is in
# site/src/captures.json. `npx tsx scripts/capture-docs-walks.ts --stale` lists the pictures
# whose sources changed since.

set -eu

# A flow's launchApp force-stops the app and another session can install over it, so the run holds
# the device.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"
fi

here=$(cd "$(dirname "$0")" && pwd)
start=$PWD
cd "$here/.."

# The theme is read here for the setup flow, and every argument goes on to the walk runner.
theme=light
previous=""
for argument in "$@"; do
  [ "$previous" != --theme ] || theme=$argument
  previous=$argument
done

. "$here/lib/maestro-app-id.sh"
app=$(veloq_maestro_app_id "$here")

path=$(adb shell pm path "$app" </dev/null | tr -d '\r' | sed -n 's/^package://p' | head -n 1)
[ -n "$path" ] || { echo "docs pictures: $app is not installed" >&2; exit 1; }
build=$(adb exec-out unzip -p "$path" assets/app.config </dev/null | node -e '
  try {
    const config = JSON.parse(require("fs").readFileSync(0, "utf8"));
    process.stdout.write(config.extra?.buildCommit ?? "");
  } catch {}')

# A debug app keeps the last bundle Metro served and runs it over the one it was built with when
# no Metro answers, so the build stamp above would not be the code on screen. Metro, when one is
# serving, sends a fresh one.
adb shell am force-stop "$app" </dev/null
adb shell run-as "$app" rm -f files/ReactNativeDevBundle.js files/BridgelessReactNativeDevBundle.js \
  </dev/null >/dev/null 2>&1 || true
# A dev server host set in the app's developer settings outlives an install, and points the app at
# whichever tree that Metro serves, so the setting goes and the app asks the default port.
adb shell run-as "$app" rm -f "shared_prefs/${app}_preferences.xml" </dev/null >/dev/null 2>&1 || true

bar="$here/design-refs-status-bar.sh"
# The screens a walk starts on are drawn before demo mode sets the app's theme, and until then the
# app follows the device's night mode. So the run sets the night mode its theme names, and puts
# back the mode it found.
night_was=$(adb shell cmd uimode night </dev/null | tr -d '\r' | sed -n 's/^Night mode: //p')
night_was=${night_was:-auto}
night=no
[ "$theme" != dark ] || night=yes
trap 'adb shell cmd uimode night "$night_was" </dev/null >/dev/null 2>&1 || true; "$bar" release' EXIT
adb shell cmd uimode night "$night" </dev/null >/dev/null
"$bar" pin || [ $? -eq 3 ]

# A shade left open over the app hides every element the setup looks for.
adb shell cmd statusbar collapse >/dev/null 2>&1 || true

# Demo mode does not survive a relaunch, so the app just stopped opens on the sign-in screen, which
# the walks that start on a screen are drawn from before the setup enters demo mode.
adb shell monkey -p "$app" -c android.intent.category.LAUNCHER 1 </dev/null >/dev/null 2>&1
sleep 5
DOCS_WALKS_FROM=$start npx tsx scripts/capture-docs-walks.ts --capture --starts --build "$build" "$@"
adb shell am force-stop "$app" </dev/null
"$here/with-maestro.sh" test .maestro/design-refs/setup.yaml -e "THEME=$theme" || {
  echo "docs pictures: demo setup failed" >&2
  exit 1
}
# Maestro's driver holds the accessibility service the screen reads go through.
adb shell am force-stop dev.mobile.maestro >/dev/null 2>&1 || true

VELOQ_APP_ID=$app DOCS_WALKS_FROM=$start npx tsx scripts/capture-docs-walks.ts --capture --build "$build" "$@"
