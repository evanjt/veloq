#!/usr/bin/env bash
# Run one tagged Maestro suite, then retry only the flows that failed.
#
# Usage: run-suite.sh <report.xml> <debug-dir> <maestro arg>...
#
# The gate used to rerun the whole suite on failure. That second pass started
# from the first pass's residual device state, so it proved nothing about a
# clean launch and cost a full run to say so. Retrying the failed flows alone
# gives each one a fresh install path, and a flow that fails twice fails the
# gate.
set -uo pipefail

# A flow force-stops the app and clears its data, so a hand run takes the
# device lock like every other script that drives a handset, then the host's
# Maestro lock, whose fixed driver port a second run on the host would take.
# CI attaches one emulator, where neither lock buys anything.
if [ -z "${CI:-}" ]; then
  if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
    exec "$(dirname "$0")/../scripts/with-device-lock.sh" "$0" "$@"
  fi
  . "$(dirname "$0")/../scripts/device-lock-path.sh"
  veloq_exec_under_maestro_lock run-suite "$0" "$@"
  veloq_record_maestro_holder
fi

# MAESTRO_BIN wins, then the installer's home directory, then whatever is on
# PATH, since a Linux package puts it in /usr/bin. The choice is printed so a
# run on a host with two installs says which one drove the flows.
if [ -n "${MAESTRO_BIN:-}" ]; then
  MAESTRO="$MAESTRO_BIN"
elif [ -x "$HOME/.maestro/bin/maestro" ]; then
  MAESTRO="$HOME/.maestro/bin/maestro"
elif MAESTRO=$(command -v maestro); then
  :
else
  echo "No Maestro found: set MAESTRO_BIN, or install it under ~/.maestro/bin or on PATH."
  exit 1
fi
echo "Using Maestro at $MAESTRO"

# Every flow names its app as ${APP_ID}. The gate sets it to the id that ships,
# and a run with none drives the development build.
. "$(dirname "$0")/../scripts/lib/maestro-app-id.sh"
app_id=$(veloq_maestro_app_id "$(dirname "$0")/../scripts") || exit 1

# Which device every invocation runs on. Maestro picks one itself when it is
# not told, and shards the suite across everything attached: an unpinned local
# run can put flows on a phone that is not the target, logged as
# `[shard 1] Selected device <serial>`. CI attaches one device, so the
# gate never sees this and the cost lands on whoever runs the suite by hand.
# `--device` is a global flag, so it goes ahead of `test`.
#
# Both arrays are expanded as `${a[@]+"${a[@]}"}`, since bash before 4.4 reads
# an empty array under `set -u` as unbound and stops the script, and macOS
# ships bash 3.2.
device=()
adb_device=()
# Under the lock the locked serial is the default, so the suite drives the
# phone whose lock it holds.
MAESTRO_DEVICE="${MAESTRO_DEVICE:-${VELOQ_DEVICE_SERIAL:-}}"
if [ -n "$MAESTRO_DEVICE" ]; then
  device=(--device "$MAESTRO_DEVICE")
  adb_device=(-s "$MAESTRO_DEVICE")
fi

report="$1"
debug="$2"
shift 2

# The recovery key shows only on a phone with a screen lock, so an emulator holds a PIN for the
# run and loses it on any exit. A phone is left alone.
. "$(dirname "$0")/../scripts/lib/device-pin.sh"
trap veloq_pin_clear EXIT
veloq_pin_set "$MAESTRO_DEVICE" || exit 1
pin_args=()
while IFS= read -r a; do [ -n "$a" ] && pin_args+=("$a"); done < <(veloq_pin_args)

# MAESTRO_SHARD=<index>/<count> runs one share of the tagged flows, which
# shard-flows.mjs deals by file name so each flow lands in exactly one share.
# Maestro takes the files in place of the directory, and the selection has
# already applied the tags, so the tag flags are not passed on.
targets=(.maestro/)
include=""
exclude=""
tag_args=()
for arg in "$@"; do
  case "$arg" in
    --include-tags=*) include="${arg#--include-tags=}" ;;
    --exclude-tags=*) exclude="${arg#--exclude-tags=}" ;;
    *) tag_args+=("$arg") ;;
  esac
done
# A real-account flow signs in with the key passed as -e API_KEY= and clears
# the app's data first, so without a key it can only fail. The dispatched sweep
# picks flows by tier and never meets one; a local run over every tier does.
if [ -z "${API_KEY:-}" ]; then
  exclude="${exclude:+$exclude,}real-account"
fi
if [ -z "${MAESTRO_SHARD:-}" ]; then
  [ -z "$include" ] || tag_args+=("--include-tags=$include")
  [ -z "$exclude" ] || tag_args+=("--exclude-tags=$exclude")
else
  targets=()
  while IFS= read -r flow; do
    [ -n "$flow" ] && targets+=("$flow")
  done < <(node "$(dirname "$0")/shard-flows.mjs" "$MAESTRO_SHARD" "$include" "$exclude" "$(dirname "$0")")
  if [ ${#targets[@]} -eq 0 ]; then
    echo "Shard $MAESTRO_SHARD selects no flow."
    exit 0
  fi
fi

if "$MAESTRO" ${device[@]+"${device[@]}"} test -e "APP_ID=$app_id" ${pin_args[@]+"${pin_args[@]}"} ${targets[@]+"${targets[@]}"} ${tag_args[@]+"${tag_args[@]}"} --debug-output "$debug" --format junit --output "$report" --no-ansi; then
  exit 0
fi

# Maestro names each testcase after the flow file's basename, so a failed
# testcase maps straight back to a file. demoMaestroFlowTags.vault.test.ts holds
# that mapping by forbidding a `name:` override in a flow header.
#
# A dead device is not a failed flow. Under software GL a MapLibre surface
# starves Maestro's driver, `viewHierarchy` and `takeScreenshot` throw
# `DeviceServerDiedException`, and every flow queued behind it reports
# `Unknown error` in milliseconds. Across three failing `map-gate` runs not one
# flow failed on an assertion. So the classification is the whole point: a
# death restarts the device once and the flows behind it get a clean shot,
# while a flow that failed on a step is retried the way it always was and
# still fails the gate if it fails twice.
#
# The 5 second floor is what separates the two `Unknown error` shapes. A flow
# poisoned by a dead device reports in 14 to 73 ms; one that ran and then
# failed takes a flow's worth of time.
failed=$(
  awk 'BEGIN { RS = "<testcase" }
    /<failure/ {
      name = ""; time = ""
      if (match($0, /name="[^"]*"/)) name = substr($0, RSTART + 6, RLENGTH - 7)
      if (match($0, /time="[^"]*"/)) time = substr($0, RSTART + 6, RLENGTH - 7)
      dead = ($0 ~ /DeviceServerDied/) || ($0 ~ /Unknown error/ && time + 0 < 5)
      print name (dead ? " device" : " step")
    }' "$report"
)

if [ -z "$failed" ]; then
  echo "Suite failed but $report names no failed flow. Not retrying."
  exit 1
fi

# Best effort, and overridable so the gate can name whatever its runner needs.
# The driver runs on the device, so the adb connection and the driver process
# are what a restart has to reach.
restart_device() {
  if [ -n "${MAESTRO_RESTART_CMD:-}" ]; then
    eval "$MAESTRO_RESTART_CMD"
    return
  fi
  # `kill-server` is server-wide: it drops every attached device's connection,
  # not just this one's. That is fine on the gate's single-device runner and
  # not fine on a workstation, so a named device gets the scoped restart and
  # only CI restarts the whole server.
  if [ ${#adb_device[@]} -eq 0 ] && [ -n "${CI:-}" ]; then
    adb kill-server || true
    adb start-server || true
  fi
  adb ${adb_device[@]+"${adb_device[@]}"} wait-for-device || true
  adb ${adb_device[@]+"${adb_device[@]}"} shell am force-stop dev.mobile.maestro || true
}

# The restart above revives the device the suite pass lost. It says nothing about
# the device the *retry* pass is standing on, and on 2026-09-09 that was the whole
# failure: one flow was retried and passed, the device went with
# it, and the four flows behind it were each retried against nothing and reported
# `Unknown error` in seconds. A flow that never saw a live device has not been
# tested, so failing the gate on it names a bug nobody observed.
device_alive() {
  if [ -n "${MAESTRO_HEALTH_CMD:-}" ]; then
    eval "$MAESTRO_HEALTH_CMD" > /dev/null 2>&1
    return
  fi
  [ "$(adb ${adb_device[@]+"${adb_device[@]}"} shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]
}

if printf '%s\n' "$failed" | grep -q ' device$'; then
  echo "The device server died. Restarting it once before the retry pass."
  restart_device
fi

# The gate is decided on the retries, and the summary and the junit check read
# the named report, so the report takes each retry's result in place of the
# first pass's. Otherwise a suite the retries recovered reads as failed. It is
# folded after every retry rather than once at the end, because a shard that
# reaches its step timeout is killed inside this pass, and a report folded only
# at the end then holds the first pass and reads retries that passed as failures.
fold_retries() {
  [ -n "$retried" ] || return 0
  if command -v node >/dev/null 2>&1; then
    # Flow names carry no spaces, since each is a file's basename.
    # shellcheck disable=SC2086
    node "$(dirname "$0")/merge-retry-reports.mjs" "$report" retry-reports $retried ||
      echo "Could not fold the retry reports into $report, so it holds the first pass."
  else
    echo "No node to fold the retry reports into $report, so it holds the first pass."
  fi
}

# Terminated mid-pass, the retry in flight is stopped rather than left driving
# the device, and the report keeps what the finished retries folded into it.
retry_pid=""
stop_retry() {
  [ -z "$retry_pid" ] || kill "$retry_pid" 2>/dev/null
  echo "Terminated during the retry pass. $report holds the retries that finished."
  exit 143
}
trap stop_retry INT TERM

mkdir -p retry-reports
status=0
retried=""
while read -r flow verdict; do
  [ -n "$flow" ] || continue
  file=".maestro/$flow.yaml"
  if [ ! -f "$file" ]; then
    echo "No flow file for failed testcase '$flow'."
    status=1
    continue
  fi
  if ! device_alive; then
    echo "The device is not answering before $file. Restarting it."
    restart_device
  fi
  echo "Retrying $file ($verdict)"
  # A report an earlier run left here would otherwise stand in for this retry.
  rm -f "retry-reports/$flow.xml"
  # In the background so a terminating signal reaches the trap while the flow
  # runs, rather than once it ends.
  "$MAESTRO" ${device[@]+"${device[@]}"} test -e "APP_ID=$app_id" ${pin_args[@]+"${pin_args[@]}"} "$file" --debug-output "$debug" \
    --format junit --output "retry-reports/$flow.xml" --no-ansi < /dev/null &
  retry_pid=$!
  wait "$retry_pid" || status=1
  retry_pid=""
  retried="$retried $flow"
  fold_retries
done <<EOF_FAILED
$failed
EOF_FAILED

exit "$status"
