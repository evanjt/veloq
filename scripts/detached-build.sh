#!/bin/sh
# Run a long build without holding a foreground shell.
#
# A debug APK takes longer than a job's foreground command limit, and a command
# left running in the background ends with the job's turn. This starts the build
# in its own session, writes its log and exit code to files, and lets the caller
# poll in steps shorter than the limit.
#
#   scripts/detached-build.sh start NAME [-- COMMAND...]
#   scripts/detached-build.sh wait NAME [SECONDS]
#   scripts/detached-build.sh status NAME
#
# `start` with no command builds and installs a debug APK for the attached
# handset (`scripts/android-debug-cached.sh`); export ANDROID_SERIAL first when
# two handsets are attached. `wait` polls for SECONDS (default 240) and exits:
#   0  the build succeeded
#   3  it is still running: call `wait` again
#   4  no build of that name was started
#   N  the build failed, N its exit code; the log tail is printed
# The state sits in $VELOQ_DETACHED_DIR/NAME (default under the temp directory):
# `log`, `exit` and `pid`. After a build that installed an APK, `wait` also
# prints the installed build's stamp and HEAD, since a stored build's
# JavaScript is its own until `scripts/serve-tree-js.sh` runs.
set -eu

base="${VELOQ_DETACHED_DIR:-${TMPDIR:-/tmp}/veloq-detached-$(id -u)}"
cmd="${1:-}"
name="${2:-}"
[ -n "$cmd" ] && [ -n "$name" ] || { sed -n '2,23p' "$0" >&2; exit 2; }
dir="$base/$name"

alive() { [ -f "$dir/pid" ] && kill -0 "$(cat "$dir/pid")" 2>/dev/null; }

report() {
  if [ ! -f "$dir/pid" ]; then
    echo "$name: not started"
    return 4
  fi
  if [ -f "$dir/exit" ]; then
    code=$(cat "$dir/exit")
    if [ "$code" = 0 ]; then
      echo "$name: succeeded"
      # The installer prints the stored build's stamp. The native fingerprint
      # is the one check for a stored build, so its commit may differ from
      # HEAD, and its JavaScript is its own until this tree's is served.
      stamp=$(sed -n 's/^build-record: the APK is stamped \(.*\), the tree is .*/\1/p' "$dir/log" | tail -n 1)
      if [ -n "$stamp" ]; then
        echo "installed build stamp: $stamp"
        echo "HEAD: $(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
        echo "the JavaScript is the stored build's until scripts/serve-tree-js.sh runs"
      fi
      return 0
    fi
    echo "$name: failed with exit code $code, log tail of $dir/log:"
    tail -n 40 "$dir/log"
    return "$code"
  fi
  if alive; then
    echo "$name: running, log $dir/log"
    return 3
  fi
  echo "$name: failed, the build died without an exit code, log tail of $dir/log:"
  tail -n 40 "$dir/log"
  return 1
}

case "$cmd" in
  start)
    shift 2
    [ "${1:-}" = -- ] && shift
    [ "$#" -gt 0 ] || set -- ./scripts/android-debug-cached.sh
    if alive && [ ! -f "$dir/exit" ]; then
      echo "$name: already running, log $dir/log" >&2
      exit 5
    fi
    rm -rf "$dir"
    mkdir -p "$dir"
    # A fresh session, so the build outlives the shell that started it.
    VD_DIR="$dir" setsid sh -c '
      echo $$ > "$VD_DIR/pid"
      "$@" > "$VD_DIR/log" 2>&1 < /dev/null
      echo $? > "$VD_DIR/exit.tmp"
      mv "$VD_DIR/exit.tmp" "$VD_DIR/exit"
    ' sh "$@" > /dev/null 2>&1 < /dev/null &
    tries=0
    while [ ! -f "$dir/pid" ] && [ "$tries" -lt 50 ]; do sleep 0.1; tries=$((tries + 1)); done
    echo "$name: started, log $dir/log"
    ;;
  wait)
    limit="${3:-240}"
    waited=0
    while [ "$waited" -lt "$limit" ] && [ -f "$dir/pid" ] && [ ! -f "$dir/exit" ] && alive; do
      sleep 1
      waited=$((waited + 1))
    done
    report || exit $?
    ;;
  status)
    report || exit $?
    ;;
  *)
    echo "detached-build: unknown command $cmd" >&2
    exit 2
    ;;
esac
