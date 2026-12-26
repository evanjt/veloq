#!/usr/bin/env sh
# Give this session the host's Android emulator, booting it only when none
# runs, and print its serial.
#
#     serial=$(scripts/boot-emulator.sh <avd> [emulator options...])
#     ANDROID_SERIAL=$serial npm run maestro:smoke
#
# One emulator per host. Two sessions on one host each booted their own, at
# 3.4 GB and 0.8 GB, and beside one native build that left 2 GB available with
# 16 GB in swap. So every boot takes one host-wide lock, held until the
# emulator it launched has finished booting. A second boot started meanwhile
# waits for it, naming who holds it, and then finds the emulator running and
# reuses it rather than launching another.
#
# An emulator already running is reused when it runs the image asked for, or
# when no image is named. One running another image is refused, naming it: a
# second image is a second emulator. Wait for its owner to stop it, or use it.
#
# The lock covers the boot, not the use. Driving the emulator is the device
# lock's work, per serial, and Maestro's host lock is taken by
# `with-maestro.sh`. The emulator outlives this script and is left running for
# the next session, so stopping it is `adb -s <serial> emu kill`.
#
# A host with memory for more sets VELOQ_EMULATORS=N (default 1, the
# rule above; the older name VELOQ_EMULATORS_PER_HOST still works). A boot then reuses a running emulator of the image whose device
# lock is free, else launches a read-only instance of the image on the first
# free port pair (5554, 5556, ...), so no second image is copied, and refuses
# once N emulators run, naming them. The host lock still covers each boot.
#
# Its data partition is at least VELOQ_EMULATOR_DATA_MB (12288). A debug build
# is installed fresh on every pass, and a 6 GB partition filled up and refused
# the next install. An image below the floor has its `disk.dataPartition.size`
# raised in its config.ini and is launched with `-wipe-data` once, because an
# existing data image keeps the size it was made at. An image at or above the
# floor is never wiped.
#
# VELOQ_EMULATOR_DEDICATED=1 is for a long run that must not share the host's
# emulator, such as a week of background measurement. It needs an image of its
# own, reuses a running emulator of that image, else launches it writable on
# the first free port pair from 5562, whatever else runs and whatever the
# per-host limit. Its data partition is left as the image made it and it is
# never wiped.
#
# It launches headless, as CI does. Options after the image are passed to the
# emulator as they are.

set -eu

avd=${1:-}
[ $# -eq 0 ] || shift

. "$(dirname "$0")/device-lock-path.sh"
lock=$VELOQ_EMULATOR_LOCK_PATH
poll=${VELOQ_EMULATOR_POLL:-2}
boot_timeout=${VELOQ_EMULATOR_BOOT_TIMEOUT:-600}
limit=${VELOQ_EMULATORS:-${VELOQ_EMULATORS_PER_HOST:-1}}
case $limit in
  '' | *[!0-9]* | 0)
    echo "boot-emulator: VELOQ_EMULATORS must be a positive number, not '$limit'." >&2
    exit 2
    ;;
esac

if ! command -v adb >/dev/null 2>&1; then
  echo "boot-emulator: no adb on PATH, so it cannot see what this host runs." >&2
  exit 2
fi

# Without flock nothing keeps a second emulator off the host, which is the one
# thing this script is for, so it refuses rather than booting unlocked.
if [ -z "${VELOQ_EMULATOR_LOCK_HELD:-}" ]; then
  if ! command -v flock >/dev/null 2>&1; then
    echo "boot-emulator: no flock, so nothing keeps a second emulator off this host." >&2
    exit 2
  fi
  if ! flock -n "$lock" true 2>/dev/null; then
    echo "boot-emulator: another session holds the emulator lock, waiting for its boot to end:" >&2
    if [ -s "$lock" ]; then
      echo "boot-emulator:   $(cat "$lock")" >&2
    else
      echo "boot-emulator:   unknown" >&2
    fi
  fi
  VELOQ_EMULATOR_LOCK_HELD=1
  export VELOQ_EMULATOR_LOCK_HELD
  # `-o`: the emulator this launches outlives the boot, and holding the lock's
  # descriptor would hold the lock for as long as the emulator runs.
  exec flock -o "$lock" "$0" "$avd" "$@"
fi

# Every emulator `adb` sees, an `offline` one included: that is one still
# coming up, and it is running all the same.
emulators() {
  adb devices 2>/dev/null | awk '$1 ~ /^emulator-/ && ($2 == "device" || $2 == "offline") { print $1 }'
}

booted() {
  [ "$(adb -s "$1" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]
}

image_of() {
  adb -s "$1" emu avd name 2>/dev/null | head -1 | tr -d '\r'
}

deadline=$(($(date +%s) + boot_timeout))
past_deadline() {
  [ "$(date +%s)" -ge "$deadline" ]
}

# Whether no job holds the device lock of a serial.
idle() {
  (
    ANDROID_SERIAL=$1
    export ANDROID_SERIAL
    . "$(dirname "$0")/device-lock-path.sh"
    flock -n "$VELOQ_DEVICE_LOCK_PATH" true 2>/dev/null
  )
}

port=""
extra=""
running=$(emulators)
dedicated=${VELOQ_EMULATOR_DEDICATED:-}
if [ -n "$dedicated" ]; then
  if [ -z "$avd" ]; then
    echo "boot-emulator: a dedicated emulator needs the image it runs: boot-emulator.sh <avd>." >&2
    exit 2
  fi
  for serial in $running; do
    if booted "$serial" && [ "$(image_of "$serial")" = "$avd" ]; then
      echo "$serial"
      exit 0
    fi
  done
  port=5562
  while printf '%s\n' "$running" | grep -qx "emulator-$port"; do port=$((port + 2)); done
  extra="-port $port"
  running=""
elif [ "$limit" -gt 1 ]; then
  for serial in $running; do
    until booted "$serial" || past_deadline; do sleep "$poll"; done
  done
  count=0
  for serial in $running; do
    count=$((count + 1))
    image=$(image_of "$serial")
    if { [ -z "$avd" ] || [ "$image" = "$avd" ]; } && idle "$serial"; then
      echo "$serial"
      exit 0
    fi
  done
  if [ "$count" -ge "$limit" ]; then
    echo "boot-emulator: this host runs $limit emulators, $count of $limit are in use:" >&2
    for serial in $running; do
      echo "boot-emulator:   $serial is running $(image_of "$serial")" >&2
    done
    if [ -s "$lock" ]; then
      echo "boot-emulator: the last boot through this script: $(cat "$lock")" >&2
    fi
    echo "boot-emulator: wait for one to be released, or raise VELOQ_EMULATORS." >&2
    exit 3
  fi
  port=5554
  while printf '%s\n' "$running" | grep -qx "emulator-$port"; do port=$((port + 2)); done
  extra="-read-only -port $port"
  running=""
fi
if [ -n "$running" ]; then
  # One booted by hand may still be coming up, and its image is unknown until
  # it answers.
  for serial in $running; do
    until booted "$serial" || past_deadline; do sleep "$poll"; done
  done
  for serial in $running; do
    image=$(image_of "$serial")
    if [ -z "$avd" ] || [ "$image" = "$avd" ]; then
      echo "$serial"
      exit 0
    fi
  done
  echo "boot-emulator: this host runs 1 emulator, 1 of 1 is in use, and asked for $avd (VELOQ_EMULATORS raises it):" >&2
  for serial in $running; do
    echo "boot-emulator:   $serial is running $(image_of "$serial")" >&2
  done
  if [ -s "$lock" ]; then
    echo "boot-emulator: the last boot through this script: $(cat "$lock")" >&2
  fi
  echo "boot-emulator: use it, with no image named or the one it runs, or wait for its" >&2
  echo "boot-emulator: owner to stop it." >&2
  exit 3
fi

# The size of an image's data partition in MB, from its config.ini, with the
# K, M and G suffixes the emulator accepts and a plain number as bytes. Prints
# 0 when the image names none.
data_mb() {
  awk -F'=' '
    $1 ~ /^[[:space:]]*disk\.dataPartition\.size[[:space:]]*$/ {
      v = $2; gsub(/[[:space:]]/, "", v)
      n = v + 0; u = toupper(substr(v, length(v), 1))
      if (u == "G") n = n * 1024
      else if (u == "M") n = n
      else if (u == "K") n = n / 1024
      else n = n / 1048576
      printf "%d\n", n; found = 1
    }
    END { if (!found) print 0 }
  ' "$1"
}

# The config.ini of an image: the `path=` its .ini names, else the default
# directory beside it.
config_of() {
  home=${ANDROID_AVD_HOME:-${ANDROID_USER_HOME:-$HOME/.android}/avd}
  dir=$(sed -n 's/^path=//p' "$home/$1.ini" 2>/dev/null | head -1)
  [ -n "$dir" ] || dir="$home/$1.avd"
  printf '%s/config.ini\n' "$dir"
}

want_mb=${VELOQ_EMULATOR_DATA_MB:-12288}
wipe=""
config=$(config_of "$avd")
if [ -z "$dedicated" ] && [ -f "$config" ] && [ "$(data_mb "$config")" -lt "$want_mb" ]; then
  tmp="$config.new.$$"
  awk -v want="$((want_mb * 1048576))" '
    $0 ~ /^[[:space:]]*disk\.dataPartition\.size[[:space:]]*=/ { print "disk.dataPartition.size = " want; seen = 1; next }
    { print }
    END { if (!seen) print "disk.dataPartition.size = " want }
  ' "$config" >"$tmp" && mv "$tmp" "$config"
  # A read-only instance works on a copy, so only the shared image is wiped.
  [ -n "$port" ] || wipe="-wipe-data"
  echo "boot-emulator: $avd data partition raised to ${want_mb} MB, so this boot wipes its data." >&2
fi

if [ -z "$avd" ]; then
  echo "boot-emulator: no emulator runs on this host and no image was named." >&2
  echo "boot-emulator: usage: scripts/boot-emulator.sh <avd> [emulator options...]" >&2
  echo "boot-emulator: 'emulator -list-avds' lists the images." >&2
  exit 2
fi

printf 'pid=%s avd=%s dir=%s since=%s\n' "$$" "$avd" "$PWD" \
  "$(date '+%Y-%m-%dT%H:%M:%S')" >"$lock"

suffix=""
[ -z "$dedicated" ] || suffix="-$avd"
log="$(dirname "$lock")/veloq-emulator$suffix.log"
exited="$(dirname "$lock")/veloq-emulator$suffix.exit"
rm -f "$exited"
# Its own session, so the caller's terminal closing or an interrupt to this
# script does not take the emulator down with it. Its exit status lands in a
# file, which says it has gone without reading the state of a child the shell
# may not have reaped.
. "$(dirname "$0")/lib/detached-unit.sh"
unit="veloq-emulator${suffix:-}"
veloq_detach "$unit" "$log" sh -c 'emulator "$@"; echo "$?" >"$0"' "$exited" \
  -avd "$avd" -no-window -no-audio -no-boot-anim -no-snapshot-save $extra $wipe "$@"
pid=$VELOQ_DETACH_PID

# The serial this boot launched: its own port when several run, else the only one.
mine() {
  if [ -n "$port" ]; then
    emulators | grep -x "emulator-$port" || true
  else
    emulators | head -1
  fi
}

while :; do
  serial=$(mine)
  if [ -n "$serial" ] && booted "$serial"; then
    echo "$serial"
    exit 0
  fi
  # Read again once it has gone: it may have booted between the two reads.
  if [ -f "$exited" ] && ! { serial=$(mine) && [ -n "$serial" ] && booted "$serial"; }; then
    : >"$lock"
    echo "boot-emulator: the emulator exited before it booted. The end of $log:" >&2
    tail -n 20 "$log" >&2 || true
    exit 1
  fi
  if past_deadline; then
    : >"$lock"
    [ -z "$serial" ] || adb -s "$serial" emu kill >/dev/null 2>&1 || true
    kill "$pid" 2>/dev/null || true
    echo "boot-emulator: $avd did not boot within ${boot_timeout}s and is stopped. See $log." >&2
    exit 1
  fi
  sleep "$poll"
done
