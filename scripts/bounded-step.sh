#!/bin/sh
# Sourced by the landing scripts. `run_step BOUND COMMAND...` runs one step as a process group of
# its own, so the step and everything it started die together: at BOUND (a `timeout` duration)
# the group is terminated, and `bounded_reap` ends it when the calling script exits early. The
# step's exit status comes back (124 or 137 when the bound killed it) rather than ending the
# script, so the caller decides. The group is kept after the step ends, so a child that outlived
# its parent is still reaped. The caller installs `bounded_reap` in its EXIT trap, and a
# signal trap that exits, so that the EXIT trap runs.
group=
bounded_reap() {
  if [ -n "$group" ]; then
    kill -TERM -- "-$group" 2>/dev/null || true
  fi
}

run_step() {
  bound=$1
  shift
  timeout -k 30 "$bound" "$@" </dev/null &
  group=$!
  step_status=0
  wait "$group" || step_status=$?
  return "$step_status"
}
