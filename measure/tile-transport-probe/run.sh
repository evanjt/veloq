#!/bin/sh
# Runs the tile transport probe on one emulator: ANDROID_SERIAL=emulator-NNNN ./run.sh [quick]
# Build first: (cd server && cargo ndk -t x86_64 --platform 28 build --release) and app/build.sh.
# Run it under scripts/device-lock-shell.sh. It opens no window and touches no other app.
set -eu
cd "$(dirname "$0")"
: "${ANDROID_SERIAL:?name the emulator}"
PKG=com.veloq.app.tileprobe
BIN=/data/local/tmp/tileprobe
OUT="results/$ANDROID_SERIAL"
mkdir -p "$OUT"

cleanup() {
  [ -n "${SERVER_PID:-}" ] && adb shell "kill $SERVER_PID" 2>/dev/null || true
  adb shell "rm -f $BIN $BIN.log" || true
  adb uninstall "$PKG" >/dev/null 2>&1 || true
}
trap cleanup EXIT

adb push server/target/x86_64-linux-android/release/tileprobe "$BIN" >/dev/null
adb shell "chmod 755 $BIN"
SERVER_PID="$(adb shell "nohup $BIN >$BIN.log 2>&1 & echo \$!" | tr -d '\r')"
sleep 2
adb shell "cat $BIN.log" | tr -d '\r' >"$OUT/server.txt"
FP="$(awk '/^FP /{print $2}' "$OUT/server.txt")"
[ -n "$FP" ] || { echo "server did not start"; cat "$OUT/server.txt"; exit 1; }
adb install -r app/out/tileprobe.apk >/dev/null
{
  adb shell getprop ro.build.version.sdk
  adb shell dumpsys webviewupdate | grep 'Current WebView package'
  uptime
} >"$OUT/device.txt"

probe() {
  name="$1"; shift
  adb shell am instrument -w -r "$@" "$PKG/.Probe" | tr -d '\r' >"$OUT/$name.txt"
  grep -c 'INSTRUMENTATION_RESULT: json={' "$OUT/$name.txt" >/dev/null || echo "no result in $name"
}

probe first-worker -e fp "$FP" -e first worker -e rounds 1
[ "${1:-}" = quick ] && exit 0
probe first-main -e fp "$FP" -e first main -e rounds 1
probe first-img -e fp "$FP" -e first img -e rounds 1
probe wrong-print -e fp 00 -e first worker -e rounds 1
probe never -e fp "$FP" -e first worker -e rounds 1 -e mixed never
for n in 1 2 3; do
  probe "d0-$n" -e fp "$FP" -e first worker -e d 0
  probe "d100-$n" -e fp "$FP" -e first worker -e d 100
done
uptime >>"$OUT/device.txt"
