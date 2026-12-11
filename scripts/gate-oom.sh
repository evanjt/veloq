#!/bin/sh
# Exit 0 when a gate lane ended because the machine ran out of memory, so the gate reports its own
# failure and not the build's.
#
# Usage: scripts/gate-oom.sh LANE_LOG EXIT_STATUS
# A SIGKILL exit (137) is the OOM killer's. A log naming a killed worker or an allocation failure
# is the same thing seen from inside Jest, cargo or the linker.
set -eu
log=${1:?usage: gate-oom.sh LANE_LOG EXIT_STATUS}
status=${2:?usage: gate-oom.sh LANE_LOG EXIT_STATUS}
[ "$status" -ne 137 ] || exit 0
grep -Eqi 'signal: 9|\(SIGKILL\)|out of memory|Cannot allocate memory|ENOMEM|JavaScript heap out of memory|ld terminated with signal 9' "$log"
