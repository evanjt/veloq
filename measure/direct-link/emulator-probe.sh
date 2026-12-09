#!/bin/sh
# Run the Android build of the probe inside an emulator, for browser.py's
# DIRECT_LINK_PROBE. Push it first:
#   adb -s $ANDROID_SERIAL push <target>/x86_64-linux-android/debug/direct-link-probe /data/local/tmp/
# and redirect the port from the host, removing it afterwards:
#   adb -s $ANDROID_SERIAL emu redir add udp:47800:47800
#   adb -s $ANDROID_SERIAL emu redir del udp:47800
set -eu
bind=$1 secret=$2 flag=$3 pin=$4
exec adb -s "${ANDROID_SERIAL:?}" shell "/data/local/tmp/direct-link-probe $bind $secret $flag '$pin'"
