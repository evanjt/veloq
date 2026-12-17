#!/bin/sh
# The landing gate and the canary the lander runs. The `gate` and `canary` facts call this script,
# so what each runs is written here and nowhere else.
#
# The gate proves the merged tree builds: `tsc -b`, and `cargo check` of the engine when the
# landing touches Rust, and it runs the commit guards. It runs no rustfmt, no Jest suite and no engine test. CI runs those on push,
# and the canary runs them after each landed batch.
#
# It runs no Android JVM test either, and the canary does not. The Gradle tests of the modules
# with tracked files under `android/src/test` run only in CI's build-android step, so a landing
# that changes Kotlin is checked by CI on push. The guard `check-android-jvm-modules.mjs` keeps
# that step's module list complete. Running them here would need the Gradle toolchain and an
# Android SDK on the gate machine.
#
# Usage: scripts/land-gate.sh [--canary] [--list-lanes [BASE]]
#   (none)         the gate lanes: types, the commit guards, and cargo check when Rust changed
#   --canary       the whole-suite lanes: `tsc -b`, the core Jest suites once in each CI zone, the
#                  engine tests of every binary including the synthetic ones and the doctests, `cargo audit`, the bitwise
#                  goldens when the tracematch pin moved since the last pin the canary judged, and
#                  every guard with `cargo fmt --check`. The zones are ZONES in
#                  scripts/ci-required.mjs. The first zone also runs the tooling project. Each
#                  failing lane prints `--- gate: <lane> failed`. Each lane's wall and CPU seconds
#                  are printed as a table with the verdict on config/suite-budget.json, which
#                  reports and never fails the canary.
#   --list-lanes   print the lanes and exit, before anything is built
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
# shellcheck source=bounded-step.sh
. "$(dirname "$0")/bounded-step.sh"
trap bounded_reap EXIT
trap 'exit 1' HUP INT TERM

canary=
list=
bounds=
base_arg=
while [ $# -gt 0 ]; do
  case $1 in
    --canary) canary=yes ;;
    --list-bounds) bounds=yes ;;
    --list-lanes)
      list=yes
      if [ $# -gt 1 ] && [ "${2#--}" = "$2" ]; then
        base_arg=$2
        shift
      fi
      ;;
    *)
      echo "usage: scripts/land-gate.sh [--canary] [--list-lanes [BASE]] [--list-bounds]" >&2
      exit 2
      ;;
  esac
  shift
done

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
base=${base_arg:-${VELOQ_LAND_BASE:-$(git merge-base HEAD main 2>/dev/null || true)}}
if [ -n "${VELOQ_LAND_PATHS:-}" ]; then
  changed=$(printf '%s\n' "$VELOQ_LAND_PATHS" | tr -s ' \t' '\n\n' | grep . | sort -u || true)
elif [ -n "$base" ]; then
  changed=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
else
  changed=$(git ls-files)
fi
touches() { printf '%s\n' "$changed" | grep -Eq "$1"; }

RUST_PATHS='^(modules/veloqrs/|Cargo\.lock|\.cargo/)'

# The canary's Jest lanes take the zones from the list CI runs, so the two cannot drift. The first
# zone runs the tooling project, and each other zone runs the app and dom projects alone, so the
# tooling suites run once per canary.
JEST_ZONES=
tooling_zone=
if [ -n "$canary" ]; then
  JEST_ZONES=$(node -e "import('./scripts/ci-required.mjs').then((m) => console.log(m.ZONES.join(' ')))") ||
    { echo "gate: cannot read ZONES from scripts/ci-required.mjs, so no canary ran" >&2; exit 1; }
  tooling_zone=${JEST_ZONES%% *}
fi

planned_lanes() {
  echo types
  echo guards
  if [ -n "$canary" ]; then
    for zone in $JEST_ZONES; do echo "jest-$zone"; done
    echo rust-tests
    echo cargo-audit
    echo goldens
  elif touches "$RUST_PATHS"; then
    echo rust-check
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
    case $name in jest-*) echo "$name ${VELOQ_STEP_TIMEOUT:-$jest_bound}" ;; esac
  done
  echo "regenerate-link-files ${VELOQ_STEP_TIMEOUT:-$regenerate_default}"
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
  GENERATED=$(tr '\n' ' ' <scripts/lib/generated-files.txt)
  if touches '^(modules/veloqrs/|web/connect/|Cargo\.lock)'; then
    step 'regenerating the link files' "$regenerate_default" node scripts/regenerate-link-files.mjs
    # The generated files follow from the merged tree, so a landing commits them over the batch.
    # shellcheck disable=SC2086
    if [ -n "$landing" ] && [ -n "$(git status --porcelain -- $GENERATED)" ]; then
      # shellcheck disable=SC2086
      git add -- $GENERATED
      git -c core.hooksPath=/dev/null commit --quiet -m 'Regenerate the engine bindings over the merged tree'
      echo "gate: regenerated the generated files over the batch and committed them"
    fi
  fi
  # The batch's files are formatted and committed over it before the lanes read the tree, so a
  # layout-only difference lands rather than refusing it.
  if [ -n "$landing" ]; then
    scripts/format-landing.sh "$base"
  fi
fi

logs=$(mktemp -d)
trap 'bounded_reap; rm -rf "$logs"' EXIT

# The canary times each lane with a function, since the lanes are functions of this shell.
[ -z "$canary" ] || . "$PWD/scripts/gate-lane-time.sh"

# Independent checks run side by side, so the wall clock is the slowest lane's.
lane() {
  name=$1
  shift
  file=$logs/$(printf %s "$name" | tr / _)
  if [ -n "$canary" ]; then
    # The canary records each lane's wall and CPU seconds in `<lane>.time`.
    (lane_time "$file.time" "$@") >"$file" 2>&1 &
  else
    ("$@") >"$file" 2>&1 &
  fi
  echo "$name $!" >>"$logs/.pids"
}

start_load=$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo 0)

# The test lanes run through the lane wrapper: no global git config, as in CI, and workers capped
# from the free memory so the OOM killer is not what ends them.
LANE_ENV="$PWD/scripts/gate-lane-env.sh"
types() { step 'the type check' 900 ./scripts/typecheck.sh; }
rust_check() {
  cd modules/veloqrs/rust
  cargo check -p veloqrs --tests --features synthetic
}
jest_zone() {
  zone=$1
  shift
  step "the core Jest suites in $zone" "$jest_bound" env "TZ=$zone" "$LANE_ENV" scripts/land-jest.sh "$@"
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
# The commit guards are what the pre-commit hook runs, and a landing commits with no hook, so the
# gate runs them on every landing and a batch that breaks one is refused. The gate formats the batch's
# files itself, and rustfmt runs in the sweep.
guards() {
  # A build's change is not committed when its gate runs, and several guards read the index. The
  # change is staged while they run, so they judge what would land, and the tree's index is put
  # back afterwards. They drop GIT_INDEX_FILE, so a second index would not reach them.
  index=
  if [ "${VELOQ_JOB_GATE:-}" = 1 ]; then
    index=$(git rev-parse --git-path index)
    cp "$index" "$logs/index" || return 1
    git add -A || return 1
  fi
  guards_status=0
  if [ -n "$canary" ]; then
    # Style guards and rustfmt run in the daily sweep, whose failure files a normal item and does
    # not turn the head red.
    node scripts/run-guards.mjs --set canary || guards_status=1
  else
    node scripts/run-guards.mjs --set commit || guards_status=1
  fi
  [ -z "$index" ] || cp "$logs/index" "$index" || return 1
  return "$guards_status"
}
cargo_audit() { "$LANE_ENV" scripts/gate-cargo-audit.sh cargo audit --deny warnings; }

for name in $(planned_lanes); do
  case $name in
    types) lane "$name" types ;;
    rust-check) lane "$name" rust_check ;;
    jest-*)
      zone=${name#jest-}
      if [ "$zone" = "$tooling_zone" ]; then flag=--tooling; else flag=--no-tooling; fi
      lane "$name" jest_zone "$zone" "$flag" --all
      ;;
    rust-tests) lane "$name" rust_tests ;;
    cargo-audit) lane "$name" cargo_audit ;;
    goldens) lane "$name" goldens ;;
    guards) lane "$name" guards ;;
  esac
done

failed=''
killed=''
while read -r name pid; do
  lane_status=0
  wait "$pid" || lane_status=$?
  if [ "$lane_status" -ne 0 ]; then
    failed="$failed $name"
    if scripts/gate-oom.sh "$logs/$(printf %s "$name" | tr / _)" "$lane_status"; then killed="$killed $name"; fi
  fi
done <"$logs/.pids"

# The canary prints each lane's time and the suite budget's verdict. It reports and never fails.
if [ -n "$canary" ]; then
  # shellcheck disable=SC2046
  node scripts/gate-lane-summary.mjs "$logs" "$start_load" $(cut -d' ' -f1 "$logs/.pids") || true
fi

[ -z "$failed" ] && exit 0

# The failing lanes last, so the tail kept on a sent-back build is theirs.
for name in $failed; do
  echo "--- gate: $name failed"
  tail -n 40 "$logs/$(printf %s "$name" | tr / _)"
done
# A lane the OOM killer ended says nothing about the build, so the failure is reported as such.
if [ -n "$killed" ]; then
  echo "gate: out of memory ended${killed}, which is the gate's fault and not the build's, so run it again" >&2
  exit 75
fi
exit 1
