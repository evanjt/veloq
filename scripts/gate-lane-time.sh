# Sourced by scripts/land-gate.sh, which defines the lanes as shell functions that an external
# command could not see. `lane_time TIME_FILE COMMAND...` runs the command in the calling shell and
# writes `wall_seconds cpu_seconds` to the file: the wall clock, and the CPU of the lane's own shell
# plus every process it waited on. The command's exit status is the function's. Call it in a subshell, so that
# `times` counts only this lane.
lane_time() {
  lt_file=$1
  shift
  lt_start=$(date +%s.%N)
  lt_status=0
  "$@" || lt_status=$?
  lt_end=$(date +%s.%N)
  # `times` prints the shell's own user and system time, then its waited-for children's; both count.
  # In the calling subshell the counters start at zero, so the sum is this lane alone.
  # It runs in this shell, since a command substitution would report its own empty children.
  times >"$lt_file.times"
  lt_cpu=$(sed -n '1,2p' "$lt_file.times" | tr -d 's' | tr '\n' ' ' | tr 'm' ' ' | awk '{ print $1 * 60 + $2 + $3 * 60 + $4 + $5 * 60 + $6 + $7 * 60 + $8 }')
  rm -f "$lt_file.times"
  awk -v s="$lt_start" -v e="$lt_end" -v c="$lt_cpu" 'BEGIN { printf "%.3f %.3f\n", e - s, c }' >"$lt_file"
  return "$lt_status"
}
