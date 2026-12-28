# Sets a screen lock PIN on an emulator for the length of a flow run, so the recovery key screen
# shows the key, and clears it again on any exit. Sourced; the caller calls `veloq_pin_clear` from
# its own exit trap. A phone is never touched: only a serial that starts with `emulator-` is used.
#
# MAESTRO_NO_PIN=1 leaves the emulator without a lock, for the flow that checks the screen says so.
# `VELOQ_PIN` is the PIN the flows read as `PIN`; `veloq_pin_args` prints the `-e` pair for them.
VELOQ_PIN=${VELOQ_PIN:-1234}
veloq_pin_serial=""

veloq_pin_set() {
  [ -z "${MAESTRO_NO_PIN:-}" ] || return 0
  # A sourced library cannot re-exec, so it refuses a caller that did not go through with-device-lock.sh.
  # CI attaches one emulator and its suite runner takes no lock, as run-suite.sh says.
  if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ] && [ -z "${CI:-}" ]; then
    echo "device-pin: the device lock is not held, run the caller through scripts/with-device-lock.sh." >&2
    return 1
  fi
  serial=${1:-${VELOQ_DEVICE_SERIAL:-${ANDROID_SERIAL:-}}}
  case "$serial" in
    emulator-*) ;;
    *)
      echo "device-pin: '$serial' is not an emulator, so no PIN is set and the key flows will not pass." >&2
      return 0
      ;;
  esac
  adb -s "$serial" shell locksettings set-pin "$VELOQ_PIN" >/dev/null || return 1
  veloq_pin_serial=$serial
}

veloq_pin_clear() {
  [ -n "$veloq_pin_serial" ] || return 0
  adb -s "$veloq_pin_serial" shell locksettings clear --old "$VELOQ_PIN" >/dev/null 2>&1 ||
    echo "device-pin: could not clear the PIN on $veloq_pin_serial, clear it by hand with locksettings clear --old $VELOQ_PIN" >&2
  veloq_pin_serial=""
}

veloq_pin_args() {
  [ -z "$veloq_pin_serial" ] || printf '%s\n' -e "PIN=$VELOQ_PIN"
}
