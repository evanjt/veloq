#!/bin/sh
# Whether a push that starts the app in the background, with no scene ever
# foregrounded, evaluates the JavaScript bundle and mounts the root layout.
#
# Run on a Mac with Xcode, against a simulator build that embeds main.jsbundle:
#   run.sh <path to the .app> [bundle id] [device type] [runtime id]
# It creates a simulator for the run and deletes it afterwards.
#
# The marker is the unified log line ExpoModulesCore writes the first time
# JavaScript touches a native module, "Creating JS object for module 'X'". The
# set after a foreground launch is compared with the set after a push launch.
# A push needs an alert beside content-available: simctl refuses one with no
# visible content, and the launch it still causes is a background fetch the app
# is suspended from before the bundle is evaluated.
#
# One run is one sample. The process is suspended about ten seconds after a push
# start, and how far the bundle gets in that time varies with the load on the
# Mac, so take several runs before reading a count as the answer.
set -eu

APP=${1:?path to the .app}
BUNDLE=${2:-com.veloq.app.dev}
DEVICE=${3:-iPhone 18 Pro}
RUNTIME=${4:-com.apple.CoreSimulator.SimRuntime.iOS-27-0}
PROCESS=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Info.plist")
WORK=$(mktemp -d)
UDID=$(xcrun simctl create background-launch-mount "$DEVICE" "$RUNTIME")
trap 'xcrun simctl shutdown "$UDID" 2>/dev/null; xcrun simctl delete "$UDID"; rm -rf "$WORK"' EXIT

xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" >/dev/null
xcrun simctl install "$UDID" "$APP"
# A simulator that has just booted drops log lines and runs the first launch slowly.
sleep 30
xcrun simctl launch "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
sleep 30
xcrun simctl terminate "$UDID" "$BUNDLE"
sleep 3

capture() { # capture <log file> <seconds> <command...>
  out=$1; seconds=$2; shift 2
  xcrun simctl spawn "$UDID" log stream --level debug --predicate \
    "process == \"$PROCESS\" OR (process == \"SpringBoard\" AND eventMessage CONTAINS \"$BUNDLE\")" \
    > "$out" 2>&1 &
  logpid=$!
  sleep 2
  "$@" || true
  sleep "$seconds"
  kill "$logpid"
}
modules() { grep "$PROCESS:" "$1" | grep 'Creating JS object' | sed 's/.*module //' | sort; }

capture "$WORK/foreground.log" 25 xcrun simctl launch "$UDID" "$BUNDLE"
xcrun simctl terminate "$UDID" "$BUNDLE"
sleep 3

cat > "$WORK/push.apns" <<JSON
{"Simulator Target Bundle":"$BUNDLE","aps":{"alert":{"title":"probe","body":"probe"},"content-available":1},"kind":"probe"}
JSON
capture "$WORK/push.log" 45 xcrun simctl push "$UDID" "$BUNDLE" "$WORK/push.apns"

modules "$WORK/foreground.log" > "$WORK/foreground.modules"
modules "$WORK/push.log" > "$WORK/push.modules"

echo "foreground launch: $(wc -l < "$WORK/foreground.modules") modules reached from JavaScript"
echo "push launch:       $(wc -l < "$WORK/push.modules") modules reached from JavaScript"
echo "foreground events in the push launch: $(grep -c 'appEntersForeground\|appBecomesActive' "$WORK/push.log" || true)"
echo "process state lines:"
grep -E 'Bootstrapping app|taskState: ' "$WORK/push.log" | cut -c12-23,90-250
echo "only in the foreground launch:"
diff "$WORK/foreground.modules" "$WORK/push.modules" || true
