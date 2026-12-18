#!/bin/bash
# Serve this tree's JavaScript to the debug app on the handset.
#
# A debug app loads the bundle Metro serves when Metro answers on the
# handset's port 8081, and its embedded bundle only when nothing does. A build
# from the host's store (`scripts/android-debug-cached.sh`) embeds another
# tree's bundle, so the job that installed it serves its own: this points the
# handset's 8081 at a port on this host and runs Metro there, with its cache
# reset because Metro keys that cache on the path it resolves through.
#
# An emulator's debug app asks the host's port 8081 directly and never reads
# that mapping, so any other port is refused when the device is an emulator.
#
#   scripts/serve-tree-js.sh [port]      # 8081 by default
#
# Metro runs in the foreground until stopped. The port mapping goes through the
# device lock, which it holds only while it maps.
set -eu

cd "$(dirname "$0")/.."
PORT="${1:-8081}"

. scripts/device-lock-path.sh
case "${VELOQ_DEVICE_SERIAL:-}" in
emulator-*)
  if [ "$PORT" != 8081 ]; then
    echo "serve-tree-js: $VELOQ_DEVICE_SERIAL loads its JavaScript from this host's port 8081" >&2
    echo "serve-tree-js: and would never reach port $PORT; serve on 8081" >&2
    exit 1
  fi
  ;;
esac

node scripts/check-native-tree.mjs --installation

if [ -n "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  adb reverse tcp:8081 "tcp:$PORT"
else
  ./scripts/with-device-lock.sh adb reverse tcp:8081 "tcp:$PORT"
fi

exec npx expo start --port "$PORT" --reset-cache
