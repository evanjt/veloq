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
#   scripts/serve-tree-js.sh [port]      # 8081 by default
#
# Metro runs in the foreground until stopped. The port mapping goes through the
# device lock, which it holds only while it maps.
set -eu

cd "$(dirname "$0")/.."
PORT="${1:-8081}"

node scripts/check-native-tree.mjs --installation

if [ -n "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  adb reverse tcp:8081 "tcp:$PORT"
else
  ./scripts/with-device-lock.sh adb reverse tcp:8081 "tcp:$PORT"
fi

exec npx expo start --port "$PORT" --reset-cache
