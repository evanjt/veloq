#!/bin/sh
# The one gate a build passes. The lander runs it on each batch in its kept
# tree, and a job runs it before reporting DONE, so a build that passes here
# lands unless a build landed in between changed what it touches.
#
# It judges whether the merged tree builds and keeps stored data safe: the type check, the
# commit hook's correctness and data-safety guards, the style guards a hand landing runs, the core Jest suites the changed files reach
# (scripts/land-jest.sh) and, when the landing touches Rust, `cargo check` of the engine, plus the
# lib tests of the Rust modules it changes, the migration checksum test when it touches a
# migration, the schema or the checksum golden. A guard that names paths runs only when the landing touches one of them. A job commits with no hook, so
# a commit guard left out here would reach main unjudged and refuse every later commit. Lint,
# format and every other suite, the vault included, run in CI on push. Running
# them here held each landing for seven to ten minutes, and landings queue behind each other.
#
# The generated link files and bindings follow from the merged tree, so at a
# landing they are regenerated and committed over the batch, and the commit
# lands with it. Refusing them sent a correct build back for a whole new job.
#
# Usage: scripts/land-gate.sh
#        scripts/land-gate.sh --list-guards [BASE]
#        scripts/land-gate.sh --list-lanes [BASE]
# `--list-guards` prints the guards a landing on BASE runs and exits, before anything is built.
# `--list-lanes [BASE]` prints the lanes it runs, one per line, selected by the paths the landing touches,
# and the command the rust-check lane runs, the same way.
# VELOQ_PROVISION_TIMEOUT bounds provisioning in seconds; past it the gate refuses. Each other
# Node step runs bounded the same way, from its own default in seconds, and VELOQ_STEP_TIMEOUT
# replaces every one of those bounds.
# VELOQ_LAND_BASE: the head the batch merged onto, set by the lander.
# Three variables are read when set, and each unset leaves the gate as described above.
# VELOQ_JOB_GATE=1: the gate runs inside a job, on the job's own slot beside other jobs, so it runs
# its whole suites: every engine lib test, every core Jest project and every guard, not the lanes
# the changed paths select. The serial landing gate keeps its scoped lanes.
# VELOQ_LAND_PATHS: the paths a build changed, separated by whitespace, for a head gated alone on
# that build's behalf. The lanes are planned from them and not from the diff against the base.
# VELOQ_LAND_SUMMARY: a file the gate writes each failing lane's failing blocks to (each failing
# Jest test's header and the first lines of its error, each failed guard's block, each failing
# nextest test and its panic line, the type errors), before the lanes' tails.
# Unset, the gate runs as a job's: against the commit the branch was created at (the merge base
# with main when the branch has no reflog), over the
# working tree, and committing nothing. Its guards judge the working tree too:
# the work is staged for their run (scripts/stage-job-work.sh) and the index put
# back after.
set -eu
export LANG=en_AU.UTF-8
# shellcheck source=bounded-step.sh
. "$(dirname "$0")/bounded-step.sh"
trap bounded_reap EXIT
trap 'exit 1' HUP INT TERM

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
base=${VELOQ_LAND_BASE:-$(git merge-base HEAD main 2>/dev/null || true)}
# A job's checkout does not move its local main, so the merge base reaches every file changed since
# main was last updated. The commit the branch was created at is the start of the job's own change.
job_base() {
  branch=$(git symbolic-ref --short HEAD 2>/dev/null || true)
  start=
  if [ -n "$branch" ]; then
    start=$(git reflog show --format=%H "$branch" 2>/dev/null | tail -n 1 || true)
  fi
  if [ -n "$start" ] && git merge-base --is-ancestor "$start" HEAD 2>/dev/null; then
    echo "$start"
  else
    echo "$base"
  fi
}
if [ -z "$landing" ]; then base=$(job_base); fi
if [ "${1:-}" = --list-lanes ] && [ -n "${2:-}" ]; then base=$2; fi
export VELOQ_MERGE_BASE="$base"

if [ "${1:-}" = --list-lanes ]; then
  base=${2:-$base}
  export VELOQ_MERGE_BASE="$base"
fi

if [ "${1:-}" = --list-guards ]; then
  VELOQ_MERGE_BASE="${2:-$base}"
  export VELOQ_MERGE_BASE
  exec node scripts/run-guards.mjs --set landing --planned
fi

if [ -n "${VELOQ_LAND_PATHS:-}" ]; then
  changed=$(printf '%s\n' "$VELOQ_LAND_PATHS" | tr -s ' \t' '\n\n' | grep . | sort -u || true)
  export VELOQ_LAND_PATHS="$changed"
elif [ -n "$base" ]; then
  changed=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
else
  changed=$(git ls-files)
fi
job_gate=
if [ "${VELOQ_JOB_GATE:-}" = 1 ]; then job_gate=yes; fi
# A changed set above this size means the base is not the start of the change (a squashed main shares
# no usable history with a branch cut from an older head), so the gate refuses rather than plan lanes
# over thousands of unrelated files.
max_changed=${LAND_GATE_MAX_CHANGED:-1500}
count=$(printf '%s\n' "$changed" | grep -c . || true)
if [ "$count" -gt "$max_changed" ]; then
  echo "gate: $count files changed since ${base:-the start of history}, above the $max_changed the gate judges (LAND_GATE_MAX_CHANGED)." >&2
  echo "gate: the base is not the start of this change, so cut the branch from the published head of main or name the landing base." >&2
  exit 1
fi
touches() { printf '%s\n' "$changed" | grep -Eq "$1"; }

# Two branches that pass alone can break together, and that is what the gate is here to catch: a
# merged tree that no longer builds for the next job and the next device build, or that loses
# stored data. Lint and format never break a build.
RUST_COMMAND='cargo check -p veloqrs'
RUST_PATHS='^(modules/veloqrs/|Cargo\.lock|\.cargo/)'
# A conflicting merge can resolve the checksum golden wrongly, or edit a shipped migration, and
# `cargo check` judges neither, so the checksum test runs when a landing touches the migrations,
# the schema or the golden itself.
# A broken lib test in a module a landing changes reached main unseen, because `cargo check` builds
# no tests. The lane runs the engine's lib tests of the modules whose source files changed: a file
# `a/b.rs` or `a/b/mod.rs` selects the tests under `a::b::`, and `lib.rs` or `main.rs` selects them all.
# A test file `a/tests/b.rs` is the `tests` module of `a/b.rs`, so it selects `a::b::` too.
RUST_SRC='modules/veloqrs/rust/veloqrs/src/'
RUST_LIB_PATHS="^${RUST_SRC}.*\\.rs\$"
rust_lib_command() {
  modules=$(printf '%s\n' "$changed" | grep -E "$RUST_LIB_PATHS" | sed "s|^${RUST_SRC}||; s|\\.rs\$||; s|/mod\$||" | sed -E 's#(^|/)tests/([^/]+)$#\1\2#' | sort -u)
  if [ -n "$job_gate" ] || printf '%s\n' "$modules" | grep -Eqx '(lib|main)'; then
    echo 'cargo nextest run -p veloqrs --lib'
    return
  fi
  alternation=$(printf '%s\n' "$modules" | sed 's|/|::|g; s|$|::|' | paste -sd'|')
  # A module whose tests all sit in the vault selects only ignored ones, which is nothing to run.
  echo "cargo nextest run -p veloqrs --lib --no-tests=pass -E 'test(/^($alternation)/)'"
}
MIGRATION_PATHS='^modules/veloqrs/rust/veloqrs/(src/migrations/|src/persistence/schema\.rs$|tests/fixtures/migration_checksums\.txt$)'
MIGRATION_FILTER='test(/migration_checksums::/)'
MIGRATION_COMMAND="cargo nextest run -p veloqrs --features synthetic --test migration -E '$MIGRATION_FILTER'"

# The core Jest suites a landing reaches run when it changes a script or source file, so a failure
# only the merged tree shows is the gate's and not a later push's.
JEST_PATHS='\.(js|jsx|ts|tsx|mjs|cjs)$'
JEST_COMMAND='scripts/land-jest.sh'
if [ -n "$job_gate" ]; then JEST_COMMAND='scripts/land-jest.sh --all'; fi

planned_lanes() {
  echo types
  echo guards
  if touches "$JEST_PATHS"; then echo jest; fi
  if touches "$RUST_PATHS"; then echo rust-check; fi
  if touches "$RUST_LIB_PATHS"; then echo rust-lib-tests; fi
  if touches "$MIGRATION_PATHS"; then echo migration-checksums; fi
}

if [ "${1:-}" = --list-lanes ]; then
  planned_lanes
  if touches "$JEST_PATHS"; then printf 'jest: %s\n' "$JEST_COMMAND"; fi
  if touches "$RUST_PATHS"; then printf 'rust-check: %s\n' "$RUST_COMMAND"; fi
  if touches "$RUST_LIB_PATHS"; then printf 'rust-lib-tests: %s\n' "$(rust_lib_command)"; fi
  if touches "$MIGRATION_PATHS"; then printf 'migration-checksums: %s\n' "$MIGRATION_COMMAND"; fi
  exit 0
fi

# A tree is provisioned when it has no install, and a kept tree again when what provisioning reads
# moved: the lockfile, the engine pin or the generated bindings. A tree also when the main checkout's
# install has gained a package its links lack, which a tree provisioned before that install changed
# never sees otherwise. A provisioning that fails, or finishes with no install,
# refuses here and says so, rather than the gate failing later at a step that needs the install. A
# check that does not answer in time provisions too, which is bounded in turn.
links_stale=0
run_step "${VELOQ_STEP_TIMEOUT:-60}" scripts/provision-job-tree.sh --stale || links_stale=$?
if [ ! -x node_modules/.bin/tsc ] || { [ -n "$landing" ] &&
  touches '^(package-lock\.json|modules/veloqrs/rust/tracematch|modules/veloqrs/src/generated/)'; } ||
  [ "$links_stale" -ne 0 ]; then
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

GENERATED='web/connect/methods.json python/veloq-link/src/veloq_link/methods.json modules/veloqrs/rust/veloqrs/examples/link/vectors.json web/connect/schema.d.ts web/connect/schema.json docs/api/index.html modules/veloqrs/src/generated'
if touches '^(modules/veloqrs/|web/connect/|Cargo\.lock)'; then
  step 'regenerating the link files' 300 node scripts/regenerate-link-files.mjs
  # shellcheck disable=SC2086
  if [ -n "$landing" ] && [ -n "$(git status --porcelain -- $GENERATED)" ]; then
    # shellcheck disable=SC2086
    git add -- $GENERATED
    git -c core.hooksPath=/dev/null commit --quiet -m 'Regenerate the engine bindings over the merged tree'
    echo "gate: regenerated the generated files over the batch and committed them"
  fi
fi

# At a landing the batch's files are formatted and committed over it before the
# lanes read the tree, so a layout-only difference lands rather than refusing it.
if [ -n "$landing" ]; then
  scripts/format-landing.sh "$base"
fi

logs=$(mktemp -d)
trap 'bounded_reap; rm -rf "$logs"' EXIT

# Independent checks run side by side. The gate is the one serial step every
# landing waits on, so its wall clock is the fleet's throughput.
lane() {
  name=$1
  shift
  ("$@") >"$logs/$name" 2>&1 &
  echo "$name $!" >>"$logs/.pids"
}

types() { step 'the type check' 900 npx tsc -b; }
# The guards read the index. A job's work is on disk until the job commits it, so a job stages
# that work for its guard run and restores the index after. A landing's work is already committed.
guards() {
  if [ -n "$job_gate" ]; then
    # Every guard, whatever the paths: with no base the runner skips none.
    VELOQ_MERGE_BASE= GUARD_WORKERS=${GUARD_WORKERS:-12} scripts/stage-job-work.sh node scripts/run-guards.mjs --set landing
  elif [ -n "$landing" ]; then
    GUARD_WORKERS=${GUARD_WORKERS:-12} node scripts/run-guards.mjs --set landing
  else
    GUARD_WORKERS=${GUARD_WORKERS:-12} scripts/stage-job-work.sh node scripts/run-guards.mjs --set landing
  fi
}
jest_lane() { step 'the core Jest suites' 900 "$JEST_COMMAND"; }
rust_check() {
  cd modules/veloqrs/rust
  $RUST_COMMAND
}
rust_lib_tests() {
  cd modules/veloqrs/rust
  eval "$(rust_lib_command)"
}
migration_checksums() {
  cd modules/veloqrs/rust
  cargo nextest run -p veloqrs --features synthetic --test migration -E "$MIGRATION_FILTER"
}

for name in $(planned_lanes); do
  case $name in
    jest) lane jest jest_lane ;;
    rust-check) lane rust-check rust_check ;;
    rust-lib-tests) lane rust-lib-tests rust_lib_tests ;;
    migration-checksums) lane migration-checksums migration_checksums ;;
    *) lane "$name" "$name" ;;
  esac
done

failed=''
while read -r name pid; do
  wait "$pid" || failed="$failed $name"
done <"$logs/.pids"

[ -z "$failed" ] && exit 0

# failing_blocks LANE LOG: the part of a lane's log that names what failed.
failing_blocks() {
  case $1 in
    jest)
      awk '
        /^(PASS|Test Suites:|Tests:|Snapshots:|Time:|Ran all)/ { on = 0 }
        /^FAIL / { print; on = 0; next }
        /^  ● Console/ { on = 0; next }
        /^  ● / { print ""; print; on = 1; shown = 0; next }
        on && shown < 12 { print; shown++ }
      ' "$2"
      ;;
    guards)
      awk '
        /^--- .* failed/ { on = 1; shown = 0 }
        /^--- .* timed out/ { on = 1; shown = 0 }
        /^run-guards: [0-9]+ of / { on = 0 }
        on && shown < 25 { print; shown++ }
      ' "$2"
      ;;
    types) grep -E 'error TS[0-9]+' "$2" || true ;;
    rust-lib-tests | migration-checksums)
      grep -E '^ *(FAIL|SIGABRT|SIGSEGV|TIMEOUT) |panicked at' -A1 "$2" | grep -v '^--$' || true
      ;;
    *) ;;
  esac
}
if [ -n "${VELOQ_LAND_SUMMARY:-}" ]; then
  : >"$VELOQ_LAND_SUMMARY"
  for name in $failed; do
    blocks=$(failing_blocks "$name" "$logs/$name")
    if [ -n "$blocks" ]; then
      printf -- '--- gate: %s failed\n%s\n' "$name" "$blocks" >>"$VELOQ_LAND_SUMMARY"
    fi
  done
fi
# The failing lanes last, so the tail the lander keeps on a sent-back build is theirs.
for name in $failed; do
  echo "--- gate: $name failed"
  tail -n 40 "$logs/$name"
done
exit 1
