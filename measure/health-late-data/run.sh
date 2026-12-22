#!/bin/sh
# usage: run.sh <udid> auth|late   Installs the probe, launches it in a mode, and names its log.
set -e
U=$1
xcrun simctl install "$U" hklate.app
xcrun simctl terminate "$U" test.hklate 2>/dev/null || true
C=$(xcrun simctl get_app_container "$U" test.hklate data)
rm -f "$C/Documents/log.txt"
xcrun simctl launch "$U" test.hklate -mode "$2"
echo "$C/Documents/log.txt"
