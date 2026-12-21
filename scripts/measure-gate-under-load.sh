#!/bin/bash
# Times the landing gate on one fixed change while stand-in jobs hold the processors, and records
# what the stand-ins got meanwhile.
#
#   measure-gate-under-load.sh <results.tsv> <label> <spinners> <remedy>
#
# spinners: busy loops started before the gate, spread over 12 systemd scopes, the way each job
#           runs in a scope of its own. 0 starts none.
# remedy:   none          gate and stand-ins as they run today
#           weight:N      the gate runs in a scope with CPUWeight=N (stand-ins keep the default 100)
#           nice:N        the stand-ins run at nice N, the gate at 0
#           nice+weight:N both: stand-ins at nice 19, the gate in a scope with CPUWeight=N
#
# The gate's change is one touched Rust file, so every run regenerates the link files, checks the
# engine crate, runs the type check from no build info, and runs the commit guards. It runs with
# no landing base, so it commits nothing. Each row: label, spinners, remedy, load at start, gate
# wall seconds, gate exit, load at end, the stand-ins' CPU seconds during the gate, the same as a
# share of what the machine could give, and whether the cpu controller was on for the scopes.
set -uo pipefail

OUT=${1:?usage: measure-gate-under-load.sh <results.tsv> <label> <spinners> <remedy>}
LABEL=${2:?label}
SPIN=${3:?spinners}
REMEDY=${4:?remedy}
SCOPES=12
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
RUST=modules/veloqrs/rust/veloqrs/src/clock.rs
[ -f "$RUST" ] || { echo "no $RUST" >&2; exit 2; }
SLICE=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup | sed 's|/[^/]*$||')
TAG=gate-load-$$

spin_nice=0
gate_weight=
case $REMEDY in
  none) ;;
  weight:*) gate_weight=${REMEDY#weight:} ;;
  nice:*) spin_nice=${REMEDY#nice:} ;;
  nice+weight:*) spin_nice=19; gate_weight=${REMEDY#nice+weight:} ;;
  *) echo "unknown remedy $REMEDY" >&2; exit 2 ;;
esac

units=()
stop_spinners() {
  for u in "${units[@]}"; do systemctl --user stop "$u" 2>/dev/null; done
}
trap stop_spinners EXIT

# Each stand-in scope holds its share of the busy loops and accounts its CPU time.
if [ "$SPIN" -gt 0 ]; then
  per=$(((SPIN + SCOPES - 1) / SCOPES))
  for i in $(seq 1 "$SCOPES"); do
    u="$TAG-$i.scope"
    systemd-run --user --quiet --scope --unit="$u" -p CPUAccounting=yes \
      nice -n "$spin_nice" sh -c "for j in \$(seq 1 $per); do (while :; do :; done) & done; wait" \
      >/dev/null 2>&1 &
    units+=("$u")
  done
  sleep 20
fi

spin_cpu() {
  total=0
  for u in "${units[@]}"; do
    v=$(awk '/^usage_usec/ {print $2}' "$SLICE/$u/cpu.stat" 2>/dev/null || echo 0)
    total=$((total + ${v:-0}))
  done
  echo "$total"
}

touch "$RUST"
rm -f .tsbuildinfo
rm -rf .tsbuild

gate=(env JEST_WORKERS=2 CARGO_BUILD_JOBS=4 VELOQ_STEP_TIMEOUT=1800 "VELOQ_LAND_PATHS=$RUST" scripts/land-gate.sh)
if [ -n "$gate_weight" ]; then
  gate=(systemd-run --user --quiet --scope --unit="$TAG-gate.scope" -p "CPUWeight=$gate_weight" "${gate[@]}")
fi

load0=$(cut -d' ' -f1 /proc/loadavg)
cpu0=$(spin_cpu)
t0=$(date +%s.%N)
"${gate[@]}" >"/tmp/$TAG.log" 2>&1 &
gate_pid=$!
sleep 5
controller=off
grep -qw cpu "$SLICE/cgroup.subtree_control" 2>/dev/null && controller=on
wait "$gate_pid"
status=$?
t1=$(date +%s.%N)
cpu1=$(spin_cpu)
load1=$(cut -d' ' -f1 /proc/loadavg)

wall=$(echo "$t1 - $t0" | bc)
got=$(echo "scale=1; ($cpu1 - $cpu0) / 1000000" | bc)
share=$(echo "scale=3; $got / ($wall * $(nproc))" | bc)
printf '%s\t%s\t%s\t%s\t%.0f\t%s\t%s\t%s\t%s\t%s\n' \
  "$LABEL" "$SPIN" "$REMEDY" "$load0" "$wall" "$status" "$load1" "$got" "$share" "$controller" | tee -a "$OUT"
[ "$status" -eq 0 ] || tail -n 20 "/tmp/$TAG.log"
rm -f "/tmp/$TAG.log"
