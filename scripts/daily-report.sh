#!/bin/sh
# Reads the lanes' logs of one daily run, names every failure, keeps the logs and files the
# nightly suites' own item. The daily run calls this after its lanes.
#
# Usage: scripts/daily-report.sh LOGDIR
# LOGDIR holds NAME.log and NAME.status for the style lanes, and nightly.log, nightly.status,
#   nightly.summary and the nightly lanes' logs under nightly-logs/.
# Writes LOGDIR/summary (failed names first, then each style lane's block) and LOGDIR/nightly.names.
# VELOQ_DAILY_LOGS: where each run's full logs are kept, ~/.local/state/veloq-daily by default.
#   The newest 14 runs stay.
# VELOQ_TRACKER: the command that files the nightly item, unset by default, so no item is filed.
#   It takes the verbs search, close, edit and new. The item is filed or its body replaced while
#   a lane is red, and closed when every nightly lane passes.
#
# The exit is 1 when any lane failed and 0 when every lane passed.
set -u

logs=${1:?usage: daily-report.sh LOGDIR}
tracker=${VELOQ_TRACKER:-}
title="the nightly suites failed on main"

style_lanes="guards counts lint format docs rustfmt test-tree android clippy replay"

# Failing names in one lane's log: each guard, nextest test and Jest file or test.
names_in() {
  sed -n \
    -e 's/^--- \([^ ]*\) failed (.*/\1/p' \
    -e 's/^--- \([^ ]*\) timed out .*/\1/p' \
    -e 's/^ *FAIL \[[^]]*\] *//p' \
    -e 's/^ *FAIL \(\/\|[a-z]*\/\|src\/\)\([^ ]*\).*/\1\2/p' \
    -e 's/^ *● \(.*\)/\1/p' "$1" | sort -u
}

failed=
for name in $style_lanes; do
  if [ "$(cat "$logs/$name.status" 2>/dev/null)" != 0 ]; then
    failed="$failed $name"
  fi
done

summary=$logs/summary
: >"$summary"
if [ -n "$failed" ]; then
  headline="daily: failed:"
  for name in $failed; do
    detail=
    if [ "$name" = guards ]; then
      detail=$(names_in "$logs/guards.log" | tr '\n' ',' | sed 's/,$//; s/,/, /g')
    fi
    if [ -n "$detail" ]; then
      headline="$headline $name ($detail);"
    else
      headline="$headline $name;"
    fi
  done
  echo "${headline%;}" >>"$summary"
  for name in $failed; do
    {
      echo "--- daily: $name failed"
      tail -n 40 "$logs/$name.log"
    } >>"$summary"
  done
fi

nightly_status=$(cat "$logs/nightly.status" 2>/dev/null || echo 0)
nightly_names=$logs/nightly.names
: >"$nightly_names"
if [ "$nightly_status" -ne 0 ]; then
  sed -n 's/^--- nightly: \(.*\) failed$/\1/p' "$logs/nightly.summary" 2>/dev/null >"$nightly_names"
fi

# Each run's full logs stay beside the summary, so a failure is read from its own log.
keep=${VELOQ_DAILY_LOGS:-$HOME/.local/state/veloq-daily}
if [ -n "$failed" ] || [ "$nightly_status" -ne 0 ]; then
  dest=$keep/$(date +%Y%m%dT%H%M%S)
  if mkdir -p "$dest" && cp -R "$logs/." "$dest/"; then
    echo "daily-report: full logs kept in $dest" >>"$summary"
    # shellcheck disable=SC2012
    ls -1d "$keep"/*/ 2>/dev/null | sort | head -n -14 | while read -r old; do rm -rf "$old"; done
  else
    echo "daily-report: could not keep the logs in $dest" >&2
  fi
fi

file_nightly() {
  [ -n "$tracker" ] || return 0
  existing=$($tracker search "$title" --state open --json 2>/dev/null |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const t=process.argv[1];const m=JSON.parse(s).find(i=>i.title===t);if(m)console.log(m.id)}catch{}})' "$title")
  if [ "$nightly_status" -eq 0 ]; then
    [ -n "$existing" ] && $tracker close "$existing" "every nightly lane passed on a rerun" >/dev/null 2>&1
    return 0
  fi
  body=$(
    echo "**Evidence.** These nightly lanes failed in the daily run:"
    echo
    sed 's/^/- `/; s/$/`/' "$nightly_names"
    echo
    echo "Failing tests and files, from each lane's log:"
    echo
    for log in "$logs"/nightly-logs/*.log; do
      [ -f "$log" ] || continue
      lane=$(basename "$log" .log)
      [ "$(cat "${log%.log}.status" 2>/dev/null)" = 0 ] && continue
      names_in "$log" | sed "s/^/- $lane: /"
    done
    echo
    echo "Full logs: ${dest:-not kept}"
    echo
    echo "**Fix.** Make the named lanes pass. This item closes when a rerun of them passes."
    echo
    echo '**Release.** current: a red nightly lane is a failing core or vault promise.'
  )
  if [ -n "$existing" ]; then
    printf '%s\n' "$body" | $tracker edit "$existing" --body - >/dev/null 2>&1
  else
    printf '%s\n' "$body" | $tracker new B "$title" --body - --release current --priority high \
      --complexity medium --area gates,-tests-and-device-conduct >/dev/null 2>&1
  fi
}
file_nightly || echo "daily-report: could not file the nightly item" >&2

if [ -z "$failed" ] && [ "$nightly_status" -eq 0 ]; then
  echo "daily-main: every lane passed"
  exit 0
fi
[ -n "$failed" ] && echo "daily-main: failed lanes:$failed"
[ "$nightly_status" -ne 0 ] && echo "daily-main: nightly lanes failed, filed as their own item: $(tr '\n' ' ' <"$nightly_names")"
cat "$summary"
exit 1
