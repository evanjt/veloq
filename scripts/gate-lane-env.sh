#!/bin/sh
# Runs a gate test lane the way CI runs it, and no wider than the free memory allows.
#
# CI has no global git config, so a test that needs a git identity must fail here as it fails
# there: the lane sees an empty one. The gate's own git steps run outside this wrapper and keep
# their identity.
#
# A Jest worker peaked at up to 1.15 GB over the core app and dom projects, measured on a quiet
# machine with 12 workers, and cargo takes about 1 GB per job. The OOM killer ended lanes that took
# the machine's width while other sessions built. The widths are capped from the memory available
# now: one JEST_WORKERS per 1,150 MB free, at most 12, and one CARGO_BUILD_JOBS per 1,000 MB free, at
# most 8, each at least 1. GUARD_WORKERS is 8, not sized from memory. A width the caller already set
# is kept. VELOQ_KEEP_GIT_CONFIG=1 leaves the git config alone, for a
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
JEST_WORKERS=${JEST_WORKERS:-$(cap 1150 12)}
CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-$(cap 1000 8)}
GUARD_WORKERS=${GUARD_WORKERS:-8}
export JEST_WORKERS CARGO_BUILD_JOBS GUARD_WORKERS
exec "$@"
