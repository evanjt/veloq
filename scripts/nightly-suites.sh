#!/bin/sh
# The suites no landing runs, once a day: the Rust vault tests (the 256-seed and every-version
# upgrade cases among them), the Jest vault project, the Connect page browser cases that need both the browser and vault switches, and the app and dom projects in full in the
# second CI timezone, a smoke of the release build on an emulator, the check of what Delete
# library leaves on it, the Android instrumented tests the capture lane does not run, and the
# restore of a sealed backup with its activities. The daily run
# calls this script after its own lanes. It runs niced below the landing gate and takes no
# landing's lock.
#
# Usage: scripts/nightly-suites.sh
# VELOQ_LAND_SUMMARY: a file the failed lanes' blocks and every lane's time are written to. It is
#   emptied when every lane passed, and it is left alone when unset.
# VELOQ_NIGHTLY_LOGS: a directory every lane's full log and status are copied to.
# VELOQ_STEP_TIMEOUT: seconds one lane may run, 7200 by default.
# VELOQ_NIGHTLY_ZONE: the timezone of the full Jest lane, the second of ZONES in
#   scripts/ci-required.mjs by default.
#
# Every lane runs whatever the others did. The exit is 1 when any lane failed and 0 otherwise.
export LANG=en_AU.UTF-8
set -u

cd "$(dirname "$0")/.." || exit 75
# shellcheck source=bounded-step.sh
. scripts/bounded-step.sh

logs=$(mktemp -d) || exit 75
trap 'bounded_reap; rm -rf "$logs"' EXIT
trap 'exit 1' HUP INT TERM

zone=${VELOQ_NIGHTLY_ZONE:-}
if [ -z "$zone" ]; then
  zone=$(node -e "import('./scripts/ci-required.mjs').then((m) => console.log(m.ZONES[1] ?? ''))" 2>/dev/null)
fi

# lane NAME SCRIPT: one lane, a shell script run under its bound and niced, with its log,
# status and seconds beside it.
lane() {
  name=$1
  script=$2
  started=$(date +%s)
  code=0
  run_step "${VELOQ_STEP_TIMEOUT:-7200}" nice -n 10 sh -c "$script" >"$logs/$name.log" 2>&1 || code=$?
  case $code in
    124 | 137) echo "nightly-suites: $name timed out after ${VELOQ_STEP_TIMEOUT:-7200}s" >>"$logs/$name.log" ;;
  esac
  echo "$code" >"$logs/$name.status"
  echo "$(($(date +%s) - started))" >"$logs/$name.seconds"
}

# nextest runs each test in its own process, so one failing binary or a leaked setting cannot stop
# the later binaries, which hold the upgrade cases. The two measurements assert nothing. The
# allocator test installs a global allocator and needs the vault feature, so it runs on its own.
lane rust-vault 'cd modules/veloqrs/rust && code=0
cargo nextest run -p veloqrs --features synthetic --profile vault --run-ignored ignored-only --no-fail-fast -E "not (test(=sport_rungs_on_a_real_library) | test(=detail_sections_measure))" || code=1
cargo test -p veloqrs --features synthetic,vault --test original_keep_memory || code=1
exit $code'
lane jest-vault 'VELOQ_VAULT=1 node scripts/rerun-flaky-jest.mjs -- --config config/jest.config.js --selectProjects app tooling vault'
# The Connect page's browser cases that only run with the vault switch on, which the Map Pages shards
# (browser switch alone) and the vault lanes (vault switch alone) each leave out.
lane jest-vault-browser 'npm run test:vault-browser'
if [ -n "$zone" ]; then
  lane jest-zone "TZ=$zone node scripts/rerun-flaky-jest.mjs -- --config config/jest.config.js --selectProjects app dom"
else
  echo "nightly-suites: no second timezone could be read from scripts/ci-required.mjs" >"$logs/jest-zone.log"
  echo 1 >"$logs/jest-zone.status"
  echo 0 >"$logs/jest-zone.seconds"
fi

# The release build on an emulator, driven through .maestro/smoke.yaml in demo mode.
lane release-smoke 'scripts/nightly-release-smoke.sh'

# The hosts a fresh release build asks for, against the list the privacy page rests on.
lane egress 'scripts/nightly-egress.sh'

# What the debug build still holds on that emulator after Delete library, judged against
# scripts/wipe-leftover-allowlist.json. It runs after the smoke, on the same image.
lane wipe-leftovers 'scripts/nightly-wipe-leftovers.sh'

# The Android instrumented tests the capture lane leaves out, on the same emulator. The capture
# lane's own class is not run again here.
lane android-tests 'scripts/nightly-android-tests.sh'

# A sealed backup restored onto a cleared app with its activities, from a local WebDAV server.
lane restore-backup 'scripts/nightly-restore-backup.sh'

lanes="rust-vault jest-vault jest-vault-browser"
lanes="$lanes jest-zone release-smoke egress wipe-leftovers android-tests restore-backup"

summary=$logs/summary
: >"$summary"
failed=
times=
for name in $lanes; do
  seconds=$(cat "$logs/$name.seconds")
  times="$times$name ${seconds}s
"
  if [ "$(cat "$logs/$name.status")" != 0 ]; then
    failed="$failed $name"
    {
      echo "--- nightly: $name failed"
      tail -n 40 "$logs/$name.log"
    } >>"$summary"
  fi
done

printf 'nightly-suites: lane times\n%s' "$times"
if [ -n "$failed" ]; then
  printf -- '--- nightly: lane times\n%s' "$times" >>"$summary"
fi
if [ -n "${VELOQ_NIGHTLY_LOGS:-}" ]; then
  cp "$logs"/*.log "$logs"/*.status "$VELOQ_NIGHTLY_LOGS"/ 2>/dev/null
fi
if [ -n "${VELOQ_LAND_SUMMARY:-}" ]; then
  cp "$summary" "$VELOQ_LAND_SUMMARY" || echo "nightly-suites: could not write $VELOQ_LAND_SUMMARY" >&2
fi

if [ -z "$failed" ]; then
  echo "nightly-suites: every lane passed"
  exit 0
fi
echo "nightly-suites: failed lanes:$failed"
cat "$summary"
exit 1
