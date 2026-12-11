#!/bin/sh
# Runs a gate test lane the way CI runs it, and no wider than the free memory allows.
#
# CI has no global git config, so a test that needs a git identity must fail here as it fails
# there: the lane sees an empty one. The gate's own git steps run outside this wrapper and keep
# their identity.
#
# A Jest worker peaked at 0.65 to 0.9 GB over the core app and dom projects, measured across 1,624
# files, and cargo takes about 1 GB per job. The OOM killer ended lanes that took the machine's width
# while other sessions built. The widths are capped from the memory available now, one worker per
# 1,000 MB free for each: JEST_WORKERS at most 8, CARGO_BUILD_JOBS at most 8, each at least 1. A
# width the caller already set is kept. VELOQ_KEEP_GIT_CONFIG=1 leaves the git config alone, for a
# lane that is a build and not a test. VELOQ_FREE_MB replaces the measured memory.
#
# Usage: scripts/gate-lane-env.sh COMMAND...
set -eu

free_mb() {
  if [ -n "${VELOQ_FREE_MB:-}" ]; then
    echo "$VELOQ_FREE_MB"
  elif [ -r /proc/meminfo ]; then
    awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo
  else
    echo 8192
  fi
}

# cap PER_UNIT_MB MAX: free memory divided by the unit, between 1 and MAX.
cap() {
  n=$(($(free_mb) / $1))
  [ "$n" -le "$2" ] || n=$2
  [ "$n" -ge 1 ] || n=1
  echo "$n"
}

if [ -z "${VELOQ_KEEP_GIT_CONFIG:-}" ]; then
  GIT_CONFIG_GLOBAL=/dev/null
  export GIT_CONFIG_GLOBAL
fi
JEST_WORKERS=${JEST_WORKERS:-$(cap 1000 8)}
CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-$(cap 1000 8)}
export JEST_WORKERS CARGO_BUILD_JOBS
exec "$@"
