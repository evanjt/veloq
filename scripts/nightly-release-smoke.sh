#!/bin/sh
# The release build on an emulator, once a day: build the shipped variant, install it, and run
# .maestro/smoke.yaml in demo mode. A shrunk build that crashes on launch, a gesture worklet that
# crashes only in release, and an app that never hears the engine are all invisible to the unit and
# engine suites, so this is the one lane that finds them.
#
# Usage: scripts/nightly-release-smoke.sh
# VELOQ_SMOKE_AVD: the emulator image, Pixel_5_API_35 by default.
#
# The exit is 0 when the flow passed and 1 otherwise. A host with no emulator tooling fails the
# lane by name, so a missing emulator is a red lane rather than a silent skip.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."

avd=${VELOQ_SMOKE_AVD:-Pixel_5_API_35}
serial=$(scripts/boot-emulator.sh "$avd") || {
  echo "nightly-release-smoke: no emulator could be booted from $avd" >&2
  exit 1
}
ANDROID_SERIAL=$serial
export ANDROID_SERIAL

# The production identity is the shrunk build the stores receive. `android:prod` builds it, installs
# it and launches it, so a crash on launch shows up in the flow's first wait.
npm run android:prod

app_id=$(APP_VARIANT=production node scripts/lib/app-identity.js appId)
mkdir -p screenshots
scripts/with-maestro.sh test -e "APP_ID=$app_id" .maestro/smoke.yaml
