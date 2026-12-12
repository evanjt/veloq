#!/usr/bin/env sh
# Run one Android build at a time on this machine.
#
# Two builds in one generated `android/` tree collide: two `assembleDebug` runs
# write the same
# `android/app/build/intermediates/incremental/debug/mergeDebugResources`, and
# the loser fails on whichever resource file the winner moved out from under
# it. That failure names the locale files and nothing about the collision, so
# it reads as a broken locale tree rather than as two builds.
#
# The lock is the build's own, and it is deliberately not one an agent wraps a
# build in by hand. Taking that same lock again from inside
# a build already wrapped in it deadlocks: the locks are per open file
# description, so the child blocks on the parent and the parent waits on the
# child. With a lock of its own, a hand-wrapped build takes both in a fixed
# order and a plain `npm run android:debug` takes only this one, so every
# build serialises either way and neither can wait on itself. It is not the
# merge lock for the same reason it never was: a build holds it for a quarter
# of an hour and merges must not queue behind that.

set -eu

# Every library's native code is CMake, and a regeneration or an `npm ci`
# deletes its `.cxx` output, so each such build compiles it all again. CMake
# reads the launcher from the environment when it configures, so handing it
# ccache here reaches every library with no Gradle change, as CI does. A
# launcher the caller chose is kept, and a machine without ccache gets none.
#
# ccache hashes the absolute path of each source it compiles, so a worktree
# never hits an object the main checkout built. A base of the checkout root
# makes those paths relative, and the hash switch leaves the build directory
# out of the key. The root comes from this script's own location, through the
# shell alone, so it is right from any working directory and on a PATH with
# nothing but the wrapper's tools.
if command -v ccache >/dev/null 2>&1; then
  export CMAKE_C_COMPILER_LAUNCHER="${CMAKE_C_COMPILER_LAUNCHER:-ccache}"
  export CMAKE_CXX_COMPILER_LAUNCHER="${CMAKE_CXX_COMPILER_LAUNCHER:-ccache}"
  case $0 in
    */*) script_dir=${0%/*} ;;
    *) script_dir=. ;;
  esac
  checkout_root=$(cd "$script_dir/.." 2>/dev/null && pwd -P) || checkout_root=
  if [ -n "$checkout_root" ]; then
    export CCACHE_BASEDIR="${CCACHE_BASEDIR:-$checkout_root}"
    export CCACHE_NOHASHDIR="${CCACHE_NOHASHDIR:-1}"
  fi
fi

# Already inside a lock this script took, so take nothing: a flock is held per
# open file description, and a second take blocks the child on its own parent.
# `android:debug` runs `bundle:android` inside the lock and relies on this.
if [ -n "${VELOQ_ANDROID_BUILD_LOCK_HELD:-}" ]; then
  exec "$@"
fi

# A fixed path, never one the environment chooses: a session with its own temp
# directory would take a lock nobody else can see, which is the same as no lock
# at all. `/tmp/claude-<uid>` is where the agent sessions already put it; plain
# `/tmp` is the fallback when that directory does not exist.
lock_dir="/tmp/claude-$(id -u)"
[ -d "$lock_dir" ] || lock_dir="/tmp"
# The override is for the test that proves this serialises: a test taking the
# real lock would queue behind whatever the fleet is building.
lock="${VELOQ_ANDROID_BUILD_LOCK:-$lock_dir/veloq-android-build.lock}"

if ! command -v flock >/dev/null 2>&1; then
  echo "with-android-build-lock: no flock, running unserialised" >&2
  exec "$@"
fi

# The host's cap on concurrent native builds: slot 0 is the lock itself and
# slot N is `<lock>.N`, so a cap of one is the single lock it always was. A
# host sets VELOQ_NATIVE_BUILD_CAP (or the number in `<lock>.cap`) to what its
# memory carries, since one Gradle build with its Rust compile peaks at several
# gigabytes. VELOQ_NATIVE_BUILD_NOWAIT=1 refuses with status 75 instead of
# queueing, for a caller that would rather skip than wait.
cap="${VELOQ_NATIVE_BUILD_CAP:-}"
if [ -z "$cap" ] && [ -r "$lock.cap" ]; then
  cap=$(sed -n '1p' "$lock.cap")
fi
case $cap in
  '' | *[!0-9]* | 0) cap=1 ;;
esac

slot_file() {
  if [ "$1" -eq 0 ]; then printf '%s' "$lock"; else printf '%s.%s' "$lock" "$1"; fi
}

announced=
while :; do
  n=0
  while [ "$n" -lt "$cap" ]; do
    f=$(slot_file "$n")
    exec 9>>"$f"
    if flock -n 9; then
      break 2
    fi
    exec 9>&-
    n=$((n + 1))
  done
  if [ -n "${VELOQ_NATIVE_BUILD_NOWAIT:-}" ]; then
    echo "with-android-build-lock: $cap native builds already hold $lock, not waiting" >&2
    exit 75
  fi
  if [ -z "$announced" ]; then
    echo "with-android-build-lock: $cap native builds already hold $lock, waiting" >&2
    announced=1
  fi
  sleep 2
done

export VELOQ_ANDROID_BUILD_LOCK_HELD=1

# The child does not inherit the lock's descriptor: a Gradle daemon it starts
# would otherwise hold the slot for as long as the daemon lives.
status=0
"$@" 9>&- || status=$?

# A daemon that outlives its build keeps gigabytes resident on the host, but
# `gradlew --stop` ends every daemon of this user, not only the one this run
# started. With another build holding a slot, the stop would end that build's
# daemon mid-compile, so it runs only when no other slot is held. A build that
# was left holding the last daemon stops it when it ends.
others_idle=1
m=0
while [ "$m" -lt "$cap" ]; do
  if [ "$m" -ne "$n" ] && ! flock -n "$(slot_file "$m")" true 2>/dev/null; then
    others_idle=
    break
  fi
  m=$((m + 1))
done
if [ -n "$others_idle" ] && [ -x ./android/gradlew ]; then
  (cd android && ./gradlew --stop >/dev/null 2>&1) || true
fi
exit "$status"
