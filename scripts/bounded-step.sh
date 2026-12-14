#!/bin/sh
# Sourced by the landing scripts. `run_step BOUND COMMAND...` runs one step as a process group of
# its own, so the step and everything it started die together: at BOUND (a `timeout` duration)
# the group is terminated, and `bounded_reap` ends it when the calling script exits early. The
# step's exit status comes back (124 or 137 when the bound killed it) rather than ending the
# script, so the caller decides. The group is kept after the step ends, so a child that outlived
# its parent is still reaped. The caller installs `bounded_reap` in its EXIT trap, and a
# signal trap that exits, so that the EXIT trap runs. `bounded_reap` returns once the group is gone,
# or after killing what ignored the termination.
group=
bounded_reap() {
  [ -n "$group" ] || return 0
  kill -s TERM -- "-$group" 2>/dev/null || return 0
  # A signal is delivered after the kill returns, and a tool may ignore it, so the group is
  # waited on for two seconds and then killed outright: the caller exits with nothing of it left.
  reaped=0
  while kill -s 0 -- "-$group" 2>/dev/null && [ "$reaped" -lt 20 ]; do
    sleep 0.1
    reaped=$((reaped + 1))
  done
  kill -s KILL -- "-$group" 2>/dev/null || true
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
