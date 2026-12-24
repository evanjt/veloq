#!/bin/sh
# The Android instrumented tests the widget capture lane leaves out, once a day: build the engine
# module's test APK for the emulator's ABI, install it, and run the three classes that
# scripts/widget-captures-android.sh does not name. Nothing else ran them. The capture script
# filters to WidgetCaptureTest alone, and the other lanes build the app without its test APK.
# Among the three is SecureStoreReaderTest, the check that the push worker can read the credential
# the secure store wrote: a dependency bump that moves its file or its envelope fails here, rather
# than silently stopping activity alerts on Android with no lane red.
#
# The verdict is read from the `am instrument` report, since that exits 0 whatever the tests did,
# as the capture script reads it.
#
# Usage: scripts/nightly-android-tests.sh
# VELOQ_SMOKE_AVD: the emulator image, Pixel_5_API_35 by default.
#
# The exit is 0 when every test in the three classes passed and 1 otherwise. A host with no emulator
# tooling fails the lane by name.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."

avd=${VELOQ_SMOKE_AVD:-Pixel_5_API_35}
ANDROID_SERIAL=$(scripts/boot-emulator.sh "$avd") || {
  echo "nightly-android-tests: no emulator could be booted from $avd" >&2
  exit 1
}
export ANDROID_SERIAL

# The handset lock is held for the whole lane, the build included, so no measurement moves the
# emulator while its test APK is installed and run. Re-exec so the lock is taken before any adb
# call.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec scripts/with-device-lock.sh "$0" "$@"
fi

abi=$(scripts/android-device-abi.sh)
scripts/with-android-build-lock.sh sh -c \
  "scripts/android-gradle.sh :veloqrs:assembleDebugAndroidTest -PreactNativeArchitectures=$abi"

apk=modules/veloqrs/android/build/outputs/apk/androidTest/debug/veloqrs-debug-androidTest.apk
pkg=com.veloq.test
classes=com.veloq.SecureStoreReaderTest,com.veloq.widget.WidgetSnapshotNullTextTest
classes=$classes,com.veloq.ActivityNotificationPosterTest

if [ ! -f "$apk" ]; then
  echo "nightly-android-tests: no test APK at $apk after the build" >&2
  exit 1
fi

adb install -r -t "$apk" >/dev/null
log=$(mktemp)
trap 'rm -f "$log"' EXIT
# `am instrument` exits 0 whatever the test did, so the verdict is read from its report.
adb shell am instrument -w -e class "$classes" \
  "$pkg/androidx.test.runner.AndroidJUnitRunner" >"$log" 2>&1 || true
cat "$log"
grep -q '^OK (' "$log"
