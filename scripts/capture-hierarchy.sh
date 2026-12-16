#!/usr/bin/env bash
# capture-hierarchy.sh - Capture UI hierarchy snapshots for visual regression diffing.
#
# Navigates to each screen via Maestro deep links, captures the element tree,
# and saves it to .maestro/snapshots/. Committed snapshots can be git-diffed
# to detect structural regressions (missing elements, changed text, moved testIDs).
#
# Usage:
#   ./scripts/capture-hierarchy.sh [android|ios]
#
# Prerequisites:
#   - App running in demo mode on a connected device/simulator
#   - Maestro installed and on PATH
#   - For iOS: simulator booted. For Android: device/emulator connected via adb.
#   - APP_ID names the build on the device, the dev build unless it says otherwise.
#
# A dump reads whatever has focus, so nothing is written for a screen unless
# Veloq is the app in front: the text of another app on the owner's phone is
# not a snapshot.

set -euo pipefail

# One measurement at a time against one handset: claiming a task locks the task
# and not the phone, and a second session resetting or relaunching the app
# mid-run lands in this run's numbers. Re-exec through the lock unless
# it is already held, so running this by hand takes it too.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"
fi


PLATFORM="${1:-android}"

# On iOS the booted simulator is shared by every session on the Mac, so the
# whole capture holds it, as the handset is held on Android.
if [ "$PLATFORM" = "ios" ] && [ -z "${VELOQ_SIM_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/with-simulator-lock.sh" booted "$0" "$@"
fi
. "$(dirname "$0")/lib/maestro-app-id.sh"
APP_ID=$(veloq_maestro_app_id "$(dirname "$0")")
MAESTRO="$(dirname "$0")/with-maestro.sh"
SNAPSHOT_DIR=".maestro/snapshots"
SCHEME="veloq"
WAIT_SECS=4  # seconds to wait for screen to settle after navigation

# Validate maestro is available
if ! command -v maestro &>/dev/null; then
  echo "Error: maestro not found on PATH"
  echo "Install: curl -Ls 'https://get.maestro.mobile.dev' | bash"
  exit 1
fi

mkdir -p "$SNAPSHOT_DIR"

# The simulator to read on iOS. Maestro is handed it by name, since left to
# itself it can choose an attached Android handset instead.
booted_simulator() {
  xcrun simctl list devices booted -j | python3 -c "
import sys, json
data = json.load(sys.stdin)
for runtime, devices in data.get('devices', {}).items():
    for d in devices:
        if d.get('state') == 'Booted':
            print(d['udid'])
            sys.exit(0)
" 2>/dev/null || true
}

# Navigate to a screen via deep link
navigate() {
  local route="$1"
  local url="${SCHEME}://${route}"

  if [ "$PLATFORM" = "ios" ]; then
    local udid
    udid=$(booted_simulator)
    if [ -z "$udid" ]; then
      echo "Error: No booted iOS simulator found"
      exit 1
    fi
    xcrun simctl openurl "$udid" "$url"
  else
    local out
    out=$(adb shell am start -a android.intent.action.VIEW -d "$url" "$APP_ID" 2>&1 | tr -d '\r')
    if printf '%s\n' "$out" | grep -q 'Error'; then
      echo "" >&2
      echo "capture-hierarchy: could not open $url in $APP_ID:" >&2
      printf '%s\n' "$out" | sed 's/^/  /' >&2
      exit 1
    fi
  fi
}

# Whether the app in front is the one being captured. Read immediately before
# each dump, since a launch that did not take leaves the previous app there.
veloq_has_focus() {
  [ "$PLATFORM" = "ios" ] && return 0
  adb shell dumpsys window 2>/dev/null | grep mCurrentFocus | grep -q "$APP_ID/"
}

# The dump, from the handset this run holds the lock on.
dump_hierarchy() {
  if [ "$PLATFORM" = "ios" ]; then
    "$MAESTRO" --device "$(booted_simulator)" hierarchy 2>/dev/null
  else
    "$MAESTRO" hierarchy 2>/dev/null
  fi
}

# Capture hierarchy for a named screen
capture() {
  local name="$1"
  local route="$2"
  local output_file="${SNAPSHOT_DIR}/${name}.json"

  echo -n "  Capturing ${name}..."
  navigate "$route"
  sleep "$WAIT_SECS"

  if ! veloq_has_focus; then
    local focus
    focus=$(adb shell dumpsys window 2>/dev/null | grep mCurrentFocus | tr -d '\r' || true)
    echo "" >&2
    echo "capture-hierarchy: $APP_ID is not in front, so nothing is written for ${name}." >&2
    echo "capture-hierarchy: ${focus:-no focused window}" >&2
    exit 1
  fi

  # Capture hierarchy and normalize to JSON. Written beside the snapshot and
  # moved over it, so a failed dump leaves nothing behind.
  local raw
  raw=$(dump_hierarchy)
  printf '%s' "$raw" | python3 -c "
import sys, json

raw = sys.stdin.read().strip()

# Try parsing as JSON first (iOS format / compact mode)
try:
    tree = json.loads(raw)
    json.dump(tree, sys.stdout, indent=2, sort_keys=True)
    sys.exit(0)
except json.JSONDecodeError:
    pass

# If not JSON, it's XML (Android). Convert to a simplified JSON structure.
import xml.etree.ElementTree as ET

def xml_to_dict(elem):
    node = {}
    # Keep useful attributes, skip empty ones
    for key in ['text', 'resource-id', 'content-desc', 'class', 'clickable', 'enabled', 'bounds']:
        val = elem.get(key, '')
        if val:
            node[key] = val
    children = [xml_to_dict(child) for child in elem]
    if children:
        node['children'] = children
    return node

try:
    root = ET.fromstring(raw)
    tree = xml_to_dict(root)
    json.dump(tree, sys.stdout, indent=2, sort_keys=True)
except ET.ParseError:
    # Last resort: save raw
    sys.stdout.write(raw)
" > "${output_file}.part" 2>/dev/null
  mv "${output_file}.part" "$output_file"

  local size
  size=$(wc -c < "$output_file" | tr -d ' ')
  echo " done (${size} bytes)"
}

echo "=== Veloq UI Hierarchy Snapshot ==="
echo "Platform: ${PLATFORM}"
echo "Output:   ${SNAPSHOT_DIR}/"
echo ""

# Capture hierarchy for each screen
echo "Tab screens:"
capture "home"           ""
capture "fitness"        "fitness"
capture "map"            "map"
capture "insights"       "insights"

echo ""
echo "Detail screens:"
capture "activity-detail" "activity/demo-test-0"
capture "settings"        "settings"

echo ""
echo "Done! Snapshots saved to ${SNAPSHOT_DIR}/"
echo ""
echo "To diff against previous run:"
echo "  git diff ${SNAPSHOT_DIR}/"
echo ""
echo "To see what changed on a specific screen:"
echo "  git diff ${SNAPSHOT_DIR}/fitness.json"
