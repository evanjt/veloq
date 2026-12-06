#!/usr/bin/env sh
# Run one command holding the lock that lives on the handset itself.
#
# The lock in `device-lock-path.sh` is a file in one machine's /tmp, so it
# serialises the sessions of that machine and nobody else. A network handset is
# reachable from every host's adb server, and another host can install over the
# build under test, serve its own Metro through `adb reverse` or open another
# app while this host's lock reads free. So the same exclusion is also taken on
# the handset: `mkdir` of a directory is atomic there, and a holder file inside
# it names the host, pid, item and start time.
#
# Taken after the local lock, by `with-device-lock.sh` and `device-lock-shell.sh`,
# and released when the command ends, whatever its exit code.
#
# A holder is abandoned when it is older than VELOQ_DEVICE_LOCK_MAX_AGE seconds
# (default 14400), or when it names this host and a process that no longer runs
# and nothing on this host still holds the serial's gate. The gate is a flock on
# `$VELOQ_DEVICE_LOCK_PATH.handset` that the holder keeps for as long as its
# command runs, and the command inherits it. A holder's pid can read dead while
# its command lives on (another pid namespace, a launcher that exited), so the
# pid alone never licenses removing the directory.
# A directory with no holder line yet is abandoned once it is older than 30
# seconds. VELOQ_DEVICE_LOCK_WAIT is how many seconds to wait for a live holder
# before refusing (default 0, refuse at once).

set -u

# VELOQ_DEVICE_LOCK_HANDSET=0 takes nothing on the handset, =1 takes it even with
# an explicit local lock path, which is otherwise the sign of a test that must
# not touch a real handset.
use="${VELOQ_DEVICE_LOCK_HANDSET:-}"
[ -n "$use" ] || { [ -n "${VELOQ_DEVICE_LOCK:-}" ] && use=0 || use=1; }
if [ "$use" != 1 ] || [ -z "${VELOQ_DEVICE_SERIAL:-}" ] || ! command -v adb >/dev/null 2>&1; then
  exec "$@"
fi

dir=/data/local/tmp/veloq-device-lock
host="${VELOQ_DEVICE_HOST:-$(hostname 2>/dev/null || echo unknown)}"
item="${VELOQ_DEVICE_ITEM:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown)}"
max_age="${VELOQ_DEVICE_LOCK_MAX_AGE:-14400}"
wait_for="${VELOQ_DEVICE_LOCK_WAIT:-0}"
gate="${VELOQ_DEVICE_LOCK_PATH:+$VELOQ_DEVICE_LOCK_PATH.handset}"
mine="host=$host pid=$$ item=$item since=$(date +%s)"

# The holder is written two round trips after the directory, so an empty hold is
# still being taken until its directory has aged past this.
grace=30

# `adb shell` reads stdin unless `-n` is given, so the caller's input is kept
# from it here and handed to the command below.
handset() { adb -s "$VELOQ_DEVICE_SERIAL" shell "$@" </dev/null 2>&1 | tr -d '\r'; }

field() { printf '%s\n' "$2" | tr ' ' '\n' | sed -n "s/^$1=//p" | head -1; }

# Seconds since the lock directory was made, on the handset's own clock. Anything
# unreadable counts as fresh, so a hold is never taken on a guess.
hold_age() {
  secs=$(handset "echo \$((\$(date +%s) - \$(stat -c %Y $dir)))")
  case "$secs" in ''|*[!0-9]*) secs=0 ;; esac
  echo "$secs"
}

# Whether a process on this host still holds the gate. Without a gate path or
# flock there is nothing to ask, and the pid decides as it did before.
gate_held() {
  [ -n "$gate" ] && command -v flock >/dev/null 2>&1 || return 1
  ! flock -n "$gate" true 2>/dev/null
}

# Whether the holder line names a lock nobody is using any more. With no holder
# line, the directory's age decides instead.
abandoned() {
  if [ -z "$1" ]; then
    [ "$2" -gt "$grace" ]
    return
  fi
  since=$(field since "$1")
  pid=$(field pid "$1")
  [ -n "$since" ] || return 0
  [ $(($(date +%s) - since)) -gt "$max_age" ] && return 0
  if [ "$(field host "$1")" = "$host" ] && [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    gate_held && return 1
    return 0
  fi
  return 1
}

taken=""
waited=0
while :; do
  out=$(handset "mkdir $dir")
  if [ -z "$out" ]; then
    taken=1
    break
  fi
  case "$out" in
    *exists*) ;;
    *)
      echo "device-lock-handset: cannot take the lock on $VELOQ_DEVICE_SERIAL: $out" >&2
      echo "device-lock-handset: running without the handset lock" >&2
      exec "$@"
      ;;
  esac
  holder=$(handset "cat $dir/holder")
  case "$holder" in *No\ such\ file*) holder="" ;; esac
  age=$(hold_age)
  if abandoned "$holder" "$age"; then
    echo "device-lock-handset: taking over an abandoned hold (${holder:-no holder line}), directory aged ${age}s" >&2
    handset "rm -r $dir" >/dev/null
    continue
  fi
  if [ "$waited" -ge "$wait_for" ]; then
    if [ -n "$holder" ]; then
      echo "device-lock-handset: $VELOQ_DEVICE_SERIAL is held: $holder" >&2
      echo "device-lock-handset: held since $(field since "$holder"), by item $(field item "$holder") on $(field host "$holder")" >&2
    else
      echo "device-lock-handset: $VELOQ_DEVICE_SERIAL is held: taken ${age}s ago, holder line not written yet" >&2
    fi
    exit 75
  fi
  sleep 2
  waited=$((waited + 2))
done

# The gate stays open on descriptor 9 for the command, which inherits it.
if [ -n "$gate" ] && command -v flock >/dev/null 2>&1; then
  exec 9>"$gate"
  if ! flock -n 9; then
    handset "rm -r $dir" >/dev/null
    echo "device-lock-handset: $VELOQ_DEVICE_SERIAL is in use by a process on this host that holds $gate" >&2
    exit 75
  fi
fi

handset "echo '$mine' > $dir/holder" >/dev/null

release() {
  [ -n "$taken" ] || return 0
  taken=""
  [ "$(handset "cat $dir/holder")" = "$mine" ] && handset "rm -r $dir" >/dev/null
  return 0
}

# An asynchronous command gets /dev/null for its input when job control is off,
# so the caller's input is handed down on a descriptor of its own. A closed
# input cannot be duplicated, and the command then gets /dev/null as before.
if (exec 3<&0) 2>/dev/null; then exec 3<&0; else exec 3</dev/null; fi
"$@" <&3 3<&- &
child=$!
exec 3<&-
trap 'kill -TERM "$child" 2>/dev/null' INT TERM HUP
status=0
wait "$child" || status=$?
# A trapped signal ends the first wait early; wait again for the real status.
if kill -0 "$child" 2>/dev/null; then wait "$child" || status=$?; fi
release
exit "$status"
