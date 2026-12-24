#!/usr/bin/env bash
# Start a long-lived process outside the caller's cgroup.
#
#     . scripts/lib/detached-unit.sh
#     veloq_detach <unit-name> <log-file> <command> [args...]
#
# `setsid` leaves the session and not the cgroup, so when the kernel kills one
# process of a job's scope, systemd stops the whole scope with it and takes
# every detached child along. A transient user unit of its own is a cgroup of
# its own: a kill of one unit leaves the others running. Without systemd-run
# the process is detached with `setsid nohup`, as before, and the caller learns
# which it got from VELOQ_DETACH_MODE (unit or session).
#
# A transient unit starts from the user manager's environment, so PATH and HOME
# are passed on; any other variable the command needs goes through `env`.

veloq_cgroup_of() {
  sed -n 's/^0:://p' "/proc/$1/cgroup" 2>/dev/null | head -n 1
}

veloq_detach() {
  _unit=$1
  _log=$2
  shift 2
  if command -v systemd-run >/dev/null 2>&1; then
    systemctl --user reset-failed "$_unit.service" >/dev/null 2>&1 || true
    if systemd-run --user --quiet --collect --unit="$_unit" \
      --setenv=PATH="$PATH" --setenv=HOME="${HOME:-}" \
      -p StandardInput=null -p StandardOutput="append:$_log" -p StandardError="append:$_log" \
      "$@"; then
      VELOQ_DETACH_MODE=unit
      VELOQ_DETACH_PID=$(systemctl --user show -p MainPID --value "$_unit.service" 2>/dev/null || true)
      [ "${VELOQ_DETACH_PID:-0}" != 0 ] || VELOQ_DETACH_PID=""
      return 0
    fi
  fi
  VELOQ_DETACH_MODE=session
  setsid nohup "$@" </dev/null >>"$_log" 2>&1 &
  VELOQ_DETACH_PID=$!
}
