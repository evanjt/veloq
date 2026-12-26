#!/bin/sh
# The landing gate and the canary the lander runs. The `gate` and `canary` facts call this script,
# so what each runs is written here and nowhere else.
#
# The gate ends its wait at the first lane that fails and stops the lanes still running with their
# children, naming each as not judged; the canary waits for every lane. Every gate run prints each
# lane's wall seconds (`gate: lane types 79 s`) ahead of the failing blocks.
#
# The gate proves the merged tree builds: `tsc -b`, and `cargo build` of the engine and its tests when the
# landing touches Rust, and it runs the commit guards. When the landing touches Rust it also checks the
# library for an Android target through cargo-ndk, and runs the core engine tests with nextest (the
# vault tests are ignored), so a failing test or device-only compile error refuses the batch
# before main moves. It runs no rustfmt, no doctest and no vault test. When a
# landing touches app source, tests or their config it runs the app and dom Jest projects once, in
# the first CI zone, and the tooling project when `land-jest.sh` finds a path it tests. A landing
# that changes only a locale bundle runs the locale suites alone. CI runs the rest on push, and the
# canary runs the second zone after each landed batch.
#
# It runs one Android module's JVM tests: the USB watch module's, when a landing changes a path
# under it, since that module holds the one USB transport the release build may carry. No other
# module's tests run here and the canary runs none. The rest run in CI's build-android step, so a
# landing that changes other Kotlin is checked by CI on push. The guard
# `check-android-jvm-modules.mjs` keeps that step's module list complete.
#
# The gate runs in a systemd user scope at a raised CPU weight, so the jobs building on the machine do
# not stretch it (`gate_cpu_weight`). The canary, the listings and a job's settle run keep their weight.
#
# VELOQ_GATE_LANES=fast narrows the gate (never the canary) to types, the commit guards and, when Rust
# changed, the cargo build and the migration test binary; the Jest lanes and the other engine tests
# are left to the canary.
#
# Usage: scripts/land-gate.sh [--canary] [--list-lanes [BASE]]
#   (none)         the gate lanes: types, the commit guards, cargo build and the core engine tests when Rust changed, and the
#                  core Jest suites in the first zone when the app changed
#   --canary       the whole-suite lanes: `tsc -b`, the core Jest suites once in each CI zone, the
#                  engine tests of every binary including the synthetic ones and the doctests, `cargo audit`, the bitwise
#                  goldens when the tracematch pin moved since the last pin the canary judged, the
#                  tests of the link, link-client, cli, import and unseal crates when a path under
#                  modules/veloqrs/rust, Cargo.lock or web/connect/methods.json changed, the
#                  tracematch tests when its pin changed, and
#                  every guard with `cargo fmt --check`. The zones are ZONES in
#                  scripts/ci-required.mjs, run one after another at full width. The first zone also runs the tooling project. Each
#                  failing lane prints `--- gate: <lane> failed`. Each lane's wall and CPU seconds
#                  are printed as a table, with the start and peak load. The gate prints the same
#                  table; no wall time is judged.
#   --list-lanes   print the lanes and exit, before anything is built
#   --list-steps   print the steps planned before the lanes (`regenerate-link-files`), and exit
#   --list-bounds  print each Jest lane's bound and the link-file regeneration's, in seconds, and
#                  exit
# VELOQ_LAND_BASE: the head the batch was carried onto. Unset, the merge base with main.
# VELOQ_LAND_PATHS: the paths the build changes, whitespace separated. Unset, the diff against the
# base plus untracked files.
# Provisioning is bounded by VELOQ_PROVISION_TIMEOUT seconds. Each other step is bounded from its
# own default, and VELOQ_STEP_TIMEOUT replaces every one of those bounds. A Jest lane runs the
# whole core suite in the canary, so its default there is 3600 seconds, not the gate's 900;
# VELOQ_JEST_TIMEOUT replaces that default.
set -eu
export LANG=en_AU.UTF-8
# The CPU weight the gate runs at in its systemd scope, against the default of 100 that every job's
# processes run at. Measured on the 32-thread build host with the real gate on one touched engine
# file: 148 to 169 s with only the fleet's jobs running, 412 s with 32 busy loops in 12 scopes and
# 1,020 s with 128 loops, all at the default weight; 222 s with 128 loops at CPUWeight=1000, and 221 s
# with 32 loops at CPUWeight=10000. Weight is shared against every sibling scope, and 38 job scopes
# at 100 left 1000 about a fifth of the CPU, so the default is the cgroup maximum.
gate_cpu_weight=${VELOQ_GATE_CPU_WEIGHT:-10000}
# shellcheck source=bounded-step.sh
. "$(dirname "$0")/bounded-step.sh"
trap bounded_reap EXIT
trap 'exit 1' HUP INT TERM

canary=
list=
bounds=
steps_only=
base_arg=
while [ $# -gt 0 ]; do
  case $1 in
    --canary) canary=yes ;;
    --list-bounds) bounds=yes ;;
    --list-steps) steps_only=yes ;;
    --list-lanes)
      list=yes
      if [ $# -gt 1 ] && [ "${2#--}" = "$2" ]; then
        base_arg=$2
        shift
      fi
      ;;
    *)
      echo "usage: scripts/land-gate.sh [--canary] [--list-lanes [BASE]] [--list-steps] [--list-bounds]" >&2
      exit 2
      ;;
  esac
  shift
done

# The gate, and not the canary, a listing or a job's own settle run, runs in a systemd user scope at
# gate_cpu_weight. The weighted run carries VELOQ_GATE_WEIGHTED so it does not re-execute again. Where
# the probe fails (no systemd, no user manager, macOS) the gate runs unweighted.
if [ -z "$canary$list$bounds$steps_only" ] && [ "${VELOQ_JOB_GATE:-}" != 1 ] && [ -z "${VELOQ_GATE_WEIGHTED:-}" ]; then
  if command -v systemd-run >/dev/null 2>&1 && systemd-run --user --quiet --scope true >/dev/null 2>&1; then
    export VELOQ_GATE_WEIGHTED=1
    exec systemd-run --user --quiet --scope -p "CPUWeight=$gate_cpu_weight" sh "$0" "$@"
  fi
  echo "gate: no user systemd scope answers, so the gate runs unweighted" >&2
fi

# step LABEL DEFAULT_SECONDS COMMAND...: one step under its bound. A step that outlives it is
# killed with everything it started, and the gate refuses naming the step.
step() {
  label=$1
  default=$2
  shift 2
  step_bound=${VELOQ_STEP_TIMEOUT:-$default}
  status=0
  run_step "$step_bound" "$@" || status=$?
  case $status in
    124 | 137)
      echo "gate: $label timed out after ${step_bound}s, so the gate refuses" >&2
      return 1
      ;;
  esac
  return "$status"
}

cd "$(git rev-parse --show-toplevel)"
landing=${VELOQ_LAND_BASE:+yes}
# A landing lowers a suite ceiling that sits above its count, and the batch commits the lowered file
# after the lanes. A single commit, the canary and a job's own gate keep the ceiling strict.
if [ -n "$landing" ] && [ -z "$canary" ] && [ "${VELOQ_JOB_GATE:-}" != 1 ]; then
  export VELOQ_CEILINGS=lower
fi
base=${base_arg:-${VELOQ_LAND_BASE:-$(git merge-base HEAD main 2>/dev/null || true)}}
if [ -n "${VELOQ_LAND_PATHS:-}" ]; then
  changed=$(printf '%s\n' "$VELOQ_LAND_PATHS" | tr -s ' \t' '\n\n' | grep . | sort -u || true)
elif [ -n "$base" ]; then
  changed=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
else
  changed=$(git ls-files)
fi
touches() { printf '%s\n' "$changed" | grep -Eq "$1"; }

WATCH_PATHS='^watch/garmin/'
USB_WATCH_PATHS='^modules/veloq-usb-watch/'
RUST_PATHS='^(modules/veloqrs/|Cargo\.lock|\.cargo/)'
LOCALE_PATHS='^(src/i18n/locales/|src/__tests__/i18n/)'
# The app, its tests and the config Jest reads. A path under the locale bundles alone is left to the
# locale suites.
APP_PATHS='^(src/|config/|package(-lock)?\.json$|babel\.config\.|tsconfig[^/]*\.json$|jest\.)'
# Native, web, plugin and config paths that no Jest import reaches, which the contract suites read as
# text. The pattern is owned by scripts/lib/contract-paths.regex, which job-check.sh reads too.
CONTRACT_PATHS=$(cat scripts/lib/contract-paths.regex) ||
  { echo "gate: cannot read scripts/lib/contract-paths.regex, so no lane ran" >&2; exit 1; }
# The first-party crates beside veloqrs, which no veloqrs lane builds. A path here, or a link method
# change, plans their tests in the canary.
CRATES_PATHS='^(modules/veloqrs/rust/|Cargo\.lock|web/connect/methods\.json)'
TRACEMATCH_PIN='^modules/veloqrs/rust/tracematch$'
APPLE_CRYPTO_PATHS='(^|/)Cargo\.(toml|lock)$'
touches_app() { printf '%s\n' "$changed" | grep -E "$APP_PATHS" | grep -Evq "$LOCALE_PATHS"; }

# The canary's Jest lanes take the zones from the list CI runs, so the two cannot drift. The first
# zone runs the tooling project, and each other zone runs the app and dom projects alone, so the
# tooling suites run once per canary.
JEST_ZONES=
tooling_zone=
# VELOQ_GATE_LANES=fast: the gate plans types, the commit guards and, when Rust changed, the cargo
# build and the migration test binary, and leaves the Jest lanes and the other engine tests to the
# canary. The canary ignores it.
fast=
if [ -z "$canary" ] && [ "${VELOQ_GATE_LANES:-}" = fast ]; then fast=yes; fi
if [ -n "$canary" ]; then
  JEST_ZONES=$(node -e "import('./scripts/ci-required.mjs').then((m) => console.log(m.ZONES.join(' ')))") ||
    { echo "gate: cannot read ZONES from scripts/ci-required.mjs, so no canary ran" >&2; exit 1; }
  tooling_zone=${JEST_ZONES%% *}
elif [ -z "$fast" ] && touches_app; then
  JEST_ZONES=$(node -e "import('./scripts/ci-required.mjs').then((m) => console.log(m.ZONES[0]))") ||
    { echo "gate: cannot read ZONES from scripts/ci-required.mjs, so no Jest lane ran" >&2; exit 1; }
fi

# What the link-file generators read is owned by scripts/lib/generator-inputs.mjs, which job-check.sh
# reads too. It judges the npm lockfile by the entries the generators run, not by its path. Read once
# here, so an unreadable owner stops the gate before any lane rather than planning no regeneration.
regenerate_planned=
if [ -z "$canary" ]; then
  regenerate_planned=$(printf '%s\n' "$changed" | node scripts/lib/generator-inputs.mjs ${base:+"$base"}) ||
    { echo "gate: cannot read scripts/lib/generator-inputs.mjs, so no lane ran" >&2; exit 1; }
fi

planned_steps() {
  if [ "$regenerate_planned" = yes ]; then
    echo regenerate-link-files
  fi
}

planned_lanes() {
  echo types
  echo guards
  if [ -n "$canary" ]; then
    for zone in $JEST_ZONES; do echo "jest-$zone"; done
    echo rust-tests
    if touches "$CRATES_PATHS"; then echo rust-crates; fi
    if touches "$TRACEMATCH_PIN"; then echo tracematch-tests; fi
    echo cargo-audit
    echo goldens
  elif touches "$RUST_PATHS"; then
    echo rust-check
    if [ -n "$fast" ]; then
      echo rust-migration-tests
    else
      echo rust-device-check
      echo rust-core-tests
    fi
  fi
  # The contract suites read native, web and config files as text, so no import graph selects them.
  if [ -z "$canary" ] && [ -z "$fast" ] && touches "$CONTRACT_PATHS"; then
    echo contract-suites
  fi
  # The Apple dependency tree changes only with a manifest or the lockfile.
  if [ -z "$canary" ] && touches "$APPLE_CRYPTO_PATHS"; then
    echo apple-crypto
  fi
  # The watch code is built with the Connect IQ SDK, which only some machines have. The lane passes
  # and says so where it is absent.
  if touches "$WATCH_PATHS"; then
    echo watch-fields
  fi
  # Only the USB watch module's JVM tests run here, and only for a landing that changes it.
  if [ -z "$canary" ] && touches "$USB_WATCH_PATHS"; then
    echo usb-watch-jvm
  fi
  # The Jest lane covers the locale suites, so a landing that plans it plans no locale lane.
  if [ -z "$canary" ]; then
    if [ -n "$JEST_ZONES" ]; then
      echo "jest-$JEST_ZONES"
    elif [ -z "$fast" ] && touches "$LOCALE_PATHS"; then
      echo locale-suites
    fi
  fi
}

# The bound a Jest lane gets: the canary runs every core suite, the gate only what a landing reaches.
if [ -n "$canary" ]; then jest_default=3600; else jest_default=900; fi
jest_bound=${VELOQ_JEST_TIMEOUT:-$jest_default}
# The bound the link-file regeneration gets. Measured by hand under a load average of 240 to 350:
# 433 seconds with 287 crates compiled from an empty target, 317 seconds in a fresh tree whose
# crates came from the compiler cache. The 300-second bound this replaces refused a sound landing,
# so this is about four times the longest run.
regenerate_default=1800

if [ -n "$bounds" ]; then
  for name in $(planned_lanes); do
    case $name in jest-* | locale-suites) echo "$name ${VELOQ_STEP_TIMEOUT:-$jest_bound}" ;; esac
  done
  echo "regenerate-link-files ${VELOQ_STEP_TIMEOUT:-$regenerate_default}"
  exit 0
fi

if [ -n "$steps_only" ]; then
  planned_steps
  exit 0
fi

if [ -n "$list" ]; then
  planned_lanes
  exit 0
fi

# Cargo resolves its config from the ancestors of the tree, so the caller links it there.
# A tree is provisioned when it has no install, and again when the main checkout's install has
# gained a package its links lack. A check that does not answer in time provisions too.
links_stale=0
run_step "${VELOQ_STEP_TIMEOUT:-60}" scripts/provision-job-tree.sh --stale || links_stale=$?
if [ ! -x node_modules/.bin/tsc ] || [ "$links_stale" -ne 0 ]; then
  provision_status=0
  run_step "${VELOQ_PROVISION_TIMEOUT:-900}" scripts/provision-job-tree.sh >/dev/null || provision_status=$?
  case $provision_status in
    0) ;;
    124 | 137)
      echo "gate: provisioning the tree failed: it timed out after ${VELOQ_PROVISION_TIMEOUT:-900}s (scripts/provision-job-tree.sh), so no gate ran" >&2
      exit 1
      ;;
    *)
      echo "gate: provisioning the tree failed (scripts/provision-job-tree.sh), so no gate ran" >&2
      exit 1
      ;;
  esac
  if [ ! -x node_modules/.bin/tsc ]; then
    echo "gate: provisioning left no install (node_modules/.bin/tsc is missing), so no gate ran" >&2
    exit 1
  fi
fi

# The engine submodule at its pin comes before any lane. A tree that cannot have it fails here as
# the gate's own fault (exit 75), not as a test.
step 'the tracematch submodule' 600 scripts/gate-tracematch.sh

if [ -z "$canary" ]; then
  # The batch's files are formatted and committed over it before the lanes read the tree, so a
  # layout-only difference lands rather than refusing it.
  if [ -n "$landing" ]; then
    scripts/format-landing.sh "$base"
  fi
fi

logs=$(mktemp -d)
trap 'bounded_reap; [ -z "${load_sampler:-}" ] || kill "$load_sampler" 2>/dev/null || true; rm -rf "$logs"' EXIT
: >"$logs/.exits"

# Each lane is timed with a function, since the lanes are functions of this shell.
. "$PWD/scripts/gate-lane-time.sh"

# Independent checks run side by side, so the wall clock is the slowest lane's.
lane() {
  name=$1
  shift
  file=$logs/$(printf %s "$name" | tr / _)
  if [ -n "$canary" ]; then
    # Each lane's wall and CPU seconds go to `<lane>.time`, which the summary judges.
    (lane_time "$file.time" "$@") >"$file" 2>&1 &
  else
    # The gate also writes each lane's exit status to `<lane>.status` when it ends, and its wall
    # seconds to `<lane>.secs`, so the wait below can act on the first failure.
    (
      # The lane writes its status on every way out but SIGKILL: a signal the shell can catch, and
      # a failed command under `set -e`, leave 1 or 143 rather than no file. A lane that has not
      # reached its own exit status counts as failed.
      set +e
      lane_exit=1
      lane_start=$(date +%s) || lane_start=0
      lane_finish() {
        echo $(($(date +%s) - lane_start)) >"$file.secs"
        echo "$lane_exit" >"$file.status.tmp"
        mv "$file.status.tmp" "$file.status"
      }
      trap lane_finish EXIT
      trap 'lane_exit=143; exit 143' HUP INT TERM
      lane_result=0
      (lane_time "$file.time" "$@") || lane_result=$?
      lane_exit=$lane_result
      exit "$lane_exit"
    ) >"$file" 2>&1 &
  fi
  echo "$name $!" >>"$logs/.pids"
}

lane_base() { printf '%s/%s' "$logs" "$(printf %s "$1" | tr / _)"; }

# Whether a lane's process is still running. A process that has ended is not, and neither is a zombie:
# `kill -0` still answers for a zombie until the gate waits on it, so the state is read from `ps`.
# A `ps` that gives no answer (it could not fork, or read the process table, under load) is not
# a process that has gone: the pid is probed with `kill -0` first, and only a pid that answers there
# and reads as a zombie in `ps` counts as ended.
lane_running() {
  kill -s 0 "$1" 2>/dev/null || return 1
  lr_state=$(ps -o stat= -p "$1" 2>/dev/null | tr -d ' ') || lr_state=
  [ "${lr_state#Z}" = "$lr_state" ]
}

# Whether a lane is gone with no status file. A lane writes its status before its process exits, so
# the status file is checked after the process is seen gone. A lane gone without one was killed before
# it could write it, as the out-of-memory killer ends a process.
lane_died() {
  ! lane_running "$2" && [ ! -f "$(lane_base "$1").status" ]
}

start_load=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)

# The highest one-minute load seen while the lanes run, sampled every 5 seconds into a file. The
# lane table prints it beside the lane times, since other work starting mid-run stretches the wall
# time as much as a loaded start does. The loop writes only to its own file, so its output goes to
# /dev/null: an inherited descriptor holds the gate's output open for the loop's last sleep.
echo "$start_load" >"$logs/.peak_load"
(
  peak=$start_load
  while sleep 5; do
    now=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)
    if awk -v a="$now" -v b="$peak" 'BEGIN { exit !(a > b) }'; then
      peak=$now
      echo "$peak" >"$logs/.peak_load"
    fi
  done
) >/dev/null 2>&1 &
load_sampler=$!

# The test lanes run through the lane wrapper: no global git config, as in CI, and workers capped
# from the free memory so the OOM killer is not what ends them.
LANE_ENV="$PWD/scripts/gate-lane-env.sh"
types() { await_regeneration || return 1; step 'the type check' 900 ./scripts/typecheck.sh; }
rust_check() {
  cd modules/veloqrs/rust || return 1
  # One compile serves the type check and the link-file generators: the generator examples run from
  # this build, so the regeneration compiles no engine of its own.
  cargo build -p veloqrs --tests --examples --features synthetic
}
# Device-only code (the Android and iOS logging setup) is compiled by no host build, so the library is
# checked for an Android target through cargo-ndk, which supplies the NDK compilers the native
# dependencies need. Check only: nothing links.
rust_device_check() {
  cd modules/veloqrs/rust || return 1
  cargo ndk -t x86_64 check -p veloqrs --lib
}
# Runs the engine's nextest over the packages and targets given. The build runs at once, beside the
# regeneration, and the tests wait for it: the migration tests read the golden it rewrites. The
# run-only flags stay here, since nextest refuses them beside --no-run.
engine_nextest() {
  "$LANE_ENV" cargo nextest run "$@" --no-run || return 1
  await_regeneration || return 1
  "$LANE_ENV" cargo nextest run "$@" --no-fail-fast --failure-output immediate-final
}
# The core engine tests of a landing that touches Rust: the vault tests are ignored without their
# feature, so this is the set the canary runs, less the doctests and the empty-target check. It
# shares the build directory with `rust_check`, so the test binaries compile once between them.
rust_core_tests() {
  cd modules/veloqrs/rust || return 1
  engine_nextest -p veloqrs --features synthetic
}
# The migration binary alone: checksums, a fresh install and the upgrade from every release.
rust_migration_tests() {
  cd modules/veloqrs/rust || return 1
  engine_nextest -p veloqrs --features synthetic --test migration
}
# The link files follow from the merged tree. The regeneration runs beside the lanes, and the lanes
# that read what it writes wait for it. A landing commits its output over the batch after the lanes.
regenerate() { step 'regenerating the link files' "$regenerate_default" node scripts/regenerate-link-files.mjs; }
# A lane that reads the regeneration's files waits for its status. If the regeneration is killed
# before it writes one, the wait ends and the lane fails, rather than polling a file that never comes.
await_regeneration() {
  if [ -z "$(planned_steps)" ]; then return 0; fi
  aw_pid=$(awk '$1 == "regenerate-link-files" { print $2 }' "$logs/.pids")
  while [ ! -f "$logs/regenerate-link-files.status" ]; do
    if lane_died regenerate-link-files "$aw_pid"; then
      echo "gate: lane regenerate-link-files died without a status, so this lane does not run" >&2
      return 1
    fi
    sleep 0.2
  done
  if [ "$(cat "$logs/regenerate-link-files.status")" != 0 ]; then
    echo "gate: regenerate-link-files failed, so this lane does not run" >&2
    return 1
  fi
}
jest_zone() {
  zone=$1
  shift
  await_regeneration || return 1
  step "the core Jest suites in $zone" "$jest_bound" env "TZ=$zone" "$LANE_ENV" scripts/land-jest.sh "$@"
}
locale_suites() {
  await_regeneration || return 1
  step 'the locale suites' "$jest_bound" "$LANE_ENV" scripts/land-jest.sh --no-tooling --locale
}
# Every engine test binary with the synthetic ones, as CI runs them, then the doctests and the empty
# target check. The lane runs inside `lane_time`, where errexit is off, so each run's status is kept
# by hand: a failing run fails the lane whatever the runs after it do.
# Only the end of a failing lane's output is kept, so nextest runs last and repeats there what each
# failing test printed, and the end of each earlier step that failed is printed again after it.
rust_step() {
  rs_name=$1
  shift
  rs_status=0
  "$@" >"$logs/rust-step.$rs_name" 2>&1 || rs_status=1
  cat "$logs/rust-step.$rs_name"
  if [ "$rs_status" -ne 0 ]; then
    rt_status=1
    rt_failed="$rt_failed $rs_name"
  fi
}
# The crates that are not part of veloqrs, as CI runs them. A test that stops one compiling fails
# here rather than on a release tag.
rust_crates() {
  cd modules/veloqrs/rust || return 1
  rt_status=0
  rust_step link "$LANE_ENV" cargo nextest run -p veloq-link --features client,discover,relay --no-fail-fast --failure-output immediate-final
  rust_step link-client "$LANE_ENV" cargo nextest run -p veloq-link-client --no-fail-fast --failure-output immediate-final
  rust_step cli "$LANE_ENV" cargo nextest run -p veloq-cli --features vault --no-fail-fast --failure-output immediate-final
  rust_step import "$LANE_ENV" cargo nextest run -p veloq-import --no-fail-fast --failure-output immediate-final
  rust_step unseal "$LANE_ENV" cargo nextest run -p veloq-unseal --no-fail-fast --failure-output immediate-final
  rust_step python "$LANE_ENV" cargo nextest run -p veloq-python --no-fail-fast --failure-output immediate-final
  return "$rt_status"
}
# The tracematch tests, when the pin the head carries has moved.
tracematch_tests() {
  cd modules/veloqrs/rust || return 1
  "$LANE_ENV" cargo nextest run -p tracematch --features synthetic --no-fail-fast \
    --failure-output immediate-final
}
empty_targets() { (cd ../../.. && node scripts/lint-empty-test-binaries.js -p veloqrs --features synthetic); }
rust_tests() {
  cd modules/veloqrs/rust || return 1
  rt_status=0
  rt_failed=
  rust_step doctests "$LANE_ENV" cargo test -p veloqrs --features synthetic --doc
  rust_step empty-targets empty_targets
  "$LANE_ENV" cargo nextest run -p veloqrs --features synthetic --no-fail-fast \
    --failure-output immediate-final || rt_status=1
  for rs_name in $rt_failed; do
    echo "--- rust-tests: $rs_name failed"
    tail -n 15 "$logs/rust-step.$rs_name"
  done
  return "$rt_status"
}
goldens() { "$LANE_ENV" scripts/canary-goldens.sh; }
contract_suites() {
  await_regeneration || return 1
  step 'the contract suites' "$jest_bound" "$LANE_ENV" scripts/land-jest.sh --contracts
}
apple_crypto() { step 'the Apple crypto check' 600 node scripts/check-apple-crypto.mjs; }
usb_watch_jvm() { step 'the USB watch JVM tests' 1500 scripts/usb-watch-jvm-check.sh; }
watch_fields() { step 'the watch field tests' 900 scripts/watch-fields-check.sh; }
# The commit guards are what the pre-commit hook runs, and a landing commits with no hook, so the
# gate runs them on every landing and a batch that breaks one is refused. The gate formats the batch's
# files itself, and rustfmt runs in the sweep.
guards() {
  await_regeneration || return 1
  # Several guards read the index, so they judge what would land and not what is on disk. A build's
  # change is not committed when its gate runs, so it is staged here. The regeneration has rewritten
  # its link files in the tree, and a batch gate has staged nothing, so those are staged here too.
  # The tree's index is put back afterwards. They drop GIT_INDEX_FILE, so a second index would not
  # reach them.
  index=
  if [ "${VELOQ_JOB_GATE:-}" = 1 ] || [ -n "$(planned_steps)" ]; then
    index=$(git rev-parse --git-path index)
    cp "$index" "$logs/index" || return 1
  fi
  if [ "${VELOQ_JOB_GATE:-}" = 1 ]; then
    git add -A || return 1
  fi
  if [ -n "$(planned_steps)" ]; then
    GENERATED=$(tr '\n' ' ' <scripts/lib/generated-files.txt)
    # shellcheck disable=SC2086
    if [ -n "$(git status --porcelain -- $GENERATED)" ]; then
      # shellcheck disable=SC2086
      git add -- $GENERATED || return 1
    fi
  fi
  guards_status=0
  if [ -n "$canary" ]; then
    # Style guards and rustfmt run in the daily sweep, whose failure files a normal item and does
    # not turn the head red.
    "$LANE_ENV" node scripts/run-guards.mjs --set canary || guards_status=1
  else
    "$LANE_ENV" node scripts/run-guards.mjs --set commit || guards_status=1
  fi
  [ -z "$index" ] || cp "$logs/index" "$index" || return 1
  return "$guards_status"
}
cargo_audit() { "$LANE_ENV" scripts/gate-cargo-audit.sh cargo audit --deny warnings; }

if [ -n "$(planned_steps)" ]; then lane regenerate-link-files regenerate; fi
queued_zones=
for name in $(planned_lanes); do
  case $name in
    types) lane "$name" types ;;
    rust-check) lane "$name" rust_check ;;
    rust-device-check) lane "$name" rust_device_check ;;
    rust-core-tests) lane "$name" rust_core_tests ;;
    rust-migration-tests) lane "$name" rust_migration_tests ;;
    jest-*)
      # The canary's zones are queued and run in turn below, once the other lanes are running.
      if [ -n "$canary" ]; then
        queued_zones="$queued_zones $name"
      else
        zone=${name#jest-}
        lane "$name" jest_zone "$zone" --all
      fi
      ;;
    rust-tests) lane "$name" rust_tests ;;
    rust-crates) lane "$name" rust_crates ;;
    tracematch-tests) lane "$name" tracematch_tests ;;
    cargo-audit) lane "$name" cargo_audit ;;
    goldens) lane "$name" goldens ;;
    watch-fields) lane "$name" watch_fields ;;
    usb-watch-jvm) lane "$name" usb_watch_jvm ;;
    guards) lane "$name" guards ;;
    locale-suites) lane "$name" locale_suites ;;
    contract-suites) lane "$name" contract_suites ;;
    apple-crypto) lane "$name" apple_crypto ;;
  esac
done

# The canary's Jest zones run one after another, each at full width, since two zones side by side
# do not fit the machine's memory. Each zone's status goes to .exits, which the report reads.
for name in $queued_zones; do
  zone=${name#jest-}
  # The first zone runs every suite. A later zone runs only the suites that reach local time.
  if [ "$zone" = "$tooling_zone" ]; then scope='--tooling --all'; else scope='--no-tooling --local-time'; fi
  file=$logs/$(printf %s "$name" | tr / _)
  zone_status=0
  # Only the canary reruns a failed Jest file, once and alone. A gate run never reaches this loop.
  export VELOQ_RERUN_FLAKY=1 VELOQ_FLAKE_RECORD="$logs/flakes"
  if [ "$zone" = "$tooling_zone" ]; then export VELOQ_JEST_TIMINGS="$logs/jest-timings.json"; else unset VELOQ_JEST_TIMINGS; fi
  (lane_time "$file.time" jest_zone "$zone" $scope) >"$file" 2>&1 || zone_status=$?
  if [ "$zone" = "$tooling_zone" ] && [ "$zone_status" = 0 ]; then
    # The lane's time is recorded for the budget, which judges and never refuses.
    node scripts/jest-budget.mjs --history "$(git rev-parse --git-common-dir)/veloq-state/jest-budget.json" \
      --time "$file.time" --results "$logs/jest-timings.json" --file-item >>"$file" 2>&1 || true
  fi
  echo "$name $zone_status" >>"$logs/.exits"
done

failed=''
killed=''
stopped=''
record_lane() {
  if [ "$2" -ne 0 ]; then
    failed="$failed $1"
    if scripts/gate-oom.sh "$logs/$(printf %s "$1" | tr / _)" "$2"; then killed="$killed $1"; fi
  fi
}

# Every process below a pid, found from the parent column of `ps`.
descendants() {
  ps -e -o pid= -o ppid= | awk -v root="$1" '
    { parent[$1] = $2; order[++n] = $1 }
    END {
      for (i = 1; i <= n; i++) {
        x = order[i]
        for (depth = 0; depth < 64 && (x in parent); depth++) {
          if (parent[x] == root) { print order[i]; break }
          x = parent[x]
        }
      }
    }'
}

# Ends a lane and everything it started, the way a bound ends a step's group: the lane's shell
# first, so it writes no status of its own, then the processes below it.
stop_lane() {
  sl_pid=$1
  sl_kids=$(descendants "$sl_pid")
  kill -s TERM "$sl_pid" 2>/dev/null || true
  # shellcheck disable=SC2086
  [ -z "$sl_kids" ] || kill -s TERM $sl_kids 2>/dev/null || true
  sl_waited=0
  # shellcheck disable=SC2086
  while [ -n "$sl_kids" ] && kill -s 0 $sl_kids 2>/dev/null && [ "$sl_waited" -lt 20 ]; do
    sleep 0.1
    sl_waited=$((sl_waited + 1))
  done
  # shellcheck disable=SC2086
  [ -z "$sl_kids" ] || kill -s KILL $sl_kids 2>/dev/null || true
  kill -s KILL "$sl_pid" 2>/dev/null || true
  wait "$sl_pid" 2>/dev/null || true
}

if [ -z "$canary" ]; then
  # The gate needs one verdict to split a batch, so it ends the wait at the first lane that
  # failed and stops the lanes still running. A lane that failed before the poll saw it is
  # reported with it. A lane gone with no status counts as failed.
  while :; do
    total=0
    ended=0
    bad=0
    while read -r name pid; do
      total=$((total + 1))
      if [ -f "$(lane_base "$name").status" ]; then
        ended=$((ended + 1))
        [ "$(cat "$(lane_base "$name").status")" = 0 ] || bad=1
      elif lane_died "$name" "$pid"; then
        ended=$((ended + 1))
        bad=1
      fi
    done <"$logs/.pids"
    [ "$ended" -lt "$total" ] || break
    [ "$bad" -eq 0 ] || break
    sleep 0.2
  done
  while read -r name pid; do
    if [ -f "$(lane_base "$name").status" ]; then
      wait "$pid" 2>/dev/null || true
      record_lane "$name" "$(cat "$(lane_base "$name").status")"
    elif lane_died "$name" "$pid"; then
      lane_status=0
      wait "$pid" 2>/dev/null || lane_status=$?
      [ "$lane_status" -ne 0 ] || lane_status=1
      echo "gate: lane $name died without a status, so it failed" >>"$(lane_base "$name")"
      record_lane "$name" "$lane_status"
    else
      stopped="$stopped $name"
      stop_lane "$pid"
    fi
  done <"$logs/.pids"
  while read -r name pid; do
    if [ -f "$(lane_base "$name").secs" ]; then
      echo "gate: lane $name $(cat "$(lane_base "$name").secs") s"
    fi
  done <"$logs/.pids"
else
  while read -r name pid; do
    lane_status=0
    wait "$pid" || lane_status=$?
    record_lane "$name" "$lane_status"
  done <"$logs/.pids"
  while read -r name lane_status; do
    record_lane "$name" "$lane_status"
  done <"$logs/.exits"
fi

# The gate and the canary print each lane's time and the loads. A summary that cannot be printed
# fails the run. The first zone also records its CPU seconds for the Jest time budget, which refuses nothing.
summary_failed=
summary_lanes=$(cut -d' ' -f1 "$logs/.pids" "$logs/.exits")
if [ -n "$summary_lanes" ]; then
  # shellcheck disable=SC2086
  kill "$load_sampler" 2>/dev/null || true
  peak_load=$(cat "$logs/.peak_load" 2>/dev/null || echo "$start_load")
  node scripts/gate-lane-summary.mjs --peak-load "$peak_load" "$logs" "$start_load" $summary_lanes || summary_failed=yes
fi

if [ -z "$failed" ] && [ -n "$landing" ] && [ -n "$(planned_steps)" ]; then
  GENERATED=$(tr '\n' ' ' <scripts/lib/generated-files.txt)
  # shellcheck disable=SC2086
  if [ -n "$(git status --porcelain -- $GENERATED)" ]; then
    # shellcheck disable=SC2086
    git add -- $GENERATED
    git -c core.hooksPath=/dev/null commit --quiet -m 'Regenerate the engine bindings over the merged tree'
    echo "gate: regenerated the generated files over the batch and committed them"
  fi
fi

# The suite ceilings a landing lowered to the merged counts. A batch whose lanes failed commits nothing.
if [ -z "$failed" ] && [ -n "$landing" ] && [ -z "$canary" ] && [ "${VELOQ_JOB_GATE:-}" != 1 ]; then
  if [ -n "$(git status --porcelain -- config/suite-ceilings.json)" ]; then
    git add -- config/suite-ceilings.json
    git -c core.hooksPath=/dev/null commit --quiet -m 'Lower the suite ceilings to the merged counts'
    echo "gate: lowered the suite ceilings to the merged counts and committed them"
  fi
fi

if [ -z "$failed" ]; then
  [ -z "$summary_failed" ] && exit 0
  echo "gate: could not print the lane table" >&2
  exit 1
fi

# The failing lanes last, so the tail kept on a sent-back build is theirs.
for name in $failed; do
  echo "--- gate: $name failed"
  tail -n 40 "$logs/$(printf %s "$name" | tr / _)"
done
# A lane the gate stopped judged nothing, and is never passed to the out-of-memory check.
for name in $stopped; do
  echo "gate: $name not judged, stopped when$failed failed"
done
# A lane the OOM killer ended says nothing about the build, so the failure is reported as such.
if [ -n "$killed" ]; then
  echo "gate: out of memory ended${killed}, which is the gate's fault and not the build's, so run it again" >&2
  exit 75
fi
exit 1
