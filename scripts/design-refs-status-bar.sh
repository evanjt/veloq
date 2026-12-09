#!/usr/bin/env sh
# Pin or mask the status bar for the design reference captures.
#
#   scripts/design-refs-status-bar.sh pin        exit 3 when the SystemUI rejected the pin
#   scripts/design-refs-status-bar.sh mask DIR   flatten the status bar strip of every PNG under DIR
#   scripts/design-refs-status-bar.sh release    leave demo mode
#
# One UI ignores the demo broadcasts while `am` still reports success, so the real clock and
# battery stay on screen. The pin names the vendor and the caller masks the strip instead.

set -eu

if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"
fi

demo() {
  adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null
}

case "${1:-}" in
  pin)
    adb shell settings put global sysui_demo_allowed 1
    demo enter
    demo clock -e hhmm 1200
    demo battery -e level 100 -e plugged false
    demo network -e wifi show -e level 4 -e fully true
    demo network -e mobile hide
    demo notifications -e visible false
    # One UI accepts every demo broadcast and still draws the real clock and battery, and its
    # SystemUI logs the same errors a working pin does, so the vendor is the only signal.
    if [ "$(adb shell getprop ro.product.manufacturer | tr -d '\r' | tr 'A-Z' 'a-z')" = samsung ]; then
      echo "status bar pin ignored by One UI" >&2
      exit 3
    fi
    ;;
  mask)
    dir=${2:?directory}
    height=$(adb shell dumpsys window 2>/dev/null | tr -d '\r' |
      sed -n 's/.*type=statusBars frame=\[0,0\]\[[0-9]*,\([0-9]*\)\].*/\1/p' | head -n 1)
    [ -n "$height" ] || { echo "status bar height not found" >&2; exit 1; }
    find "$dir" -name '*.png' | while read -r png; do
      width=$(identify -format %w "$png")
      # Sampled just below the strip so the fill matches the page header.
      colour=$(convert "$png" -format "%[pixel:p{0,$height}]" info:)
      convert "$png" -fill "$colour" -draw "rectangle 0,0 $((width - 1)),$((height - 1))" "$png"
    done
    ;;
  release)
    demo exit || true
    ;;
  *)
    echo "usage: $0 pin | mask DIR | release" >&2
    exit 2
    ;;
esac
