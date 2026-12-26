#!/bin/sh
# The USB watch module's JVM tests, alone: its Kotlin decisions and the simulated watch. The module
# opens the one USB transport the release build may hold, so a landing that changes it is judged
# here and not only on CI's release build. No other module's tests run. Mirrors `test:android:unit`
# for this module, so a tree that script refuses (a linked `node_modules`) is refused here too.
#
# Usage: scripts/usb-watch-jvm-check.sh
set -eu
export LANG=en_AU.UTF-8
cd "$(dirname "$0")/.."
node scripts/check-native-tree.mjs --installation
exec ./scripts/with-android-build-lock.sh sh -c './scripts/android-gradle.sh :veloq-usb-watch:testDebugUnitTest -PreactNativeArchitectures=arm64-v8a'
