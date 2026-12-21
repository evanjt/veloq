#!/bin/sh
# The checks a hand landing no longer runs, in one pass over the tree on main. The daily run calls
# this script, and a hand landing runs the merge gates and not these lanes.
#
# Usage: scripts/daily-main.sh
# VELOQ_LAND_SUMMARY: a file the failed lanes' blocks are written to. It is emptied when every lane
#   passed, and it is left alone when unset.
# VELOQ_STEP_TIMEOUT: seconds one command may run, 1800 by default.
# VELOQ_PROVISION_TIMEOUT: seconds the tree may take to provision, 900 by default.
#
# The prelude gives the tree an install when it has none or its links are stale, and puts the
# engine submodule at its pin. A prelude failure exits 75 and runs no lane. Every lane then runs
# whatever the others did. The JavaScript lanes run beside the cargo lanes, and the cargo lanes run
# one after another, since they share a target directory. A lane whose tool is absent fails naming
# the tool, and is never skipped. The failed lanes are printed last, each as `--- daily: <lane>
# failed` over the tail of its log. The exit is 1 when any lane failed and 0 when every lane passed.
#
# The lanes:
#   guards      every guard set (`scripts/run-guards.mjs --set all`)
#   counts      the guard, core Rust test, tagged flow and core Jest file counts against
#               `config/suite-ceilings.json` (`scripts/lint-suite-counts.mjs`)
#   lint        ESLint through its content cache
#   format      Prettier over the sources the format check covers
#   docs        the docs pages whose cited files changed after the page was last committed, each to
#               be read again and committed (`scripts/docs-facts.ts --changed`)
#   rustfmt     `cargo fmt --check` for the packages CI's Rust Lint checks
#   test-tree   `cargo check --tests` for veloqrs and tracematch, synthetic on
#   android     `cargo ndk check` for the library and for its test tree
#   clippy      clippy with warnings denied, for veloqrs and tracematch
#   replay      `scripts/replay-known-bugs.mjs`, after the lanes above: every patch under
#               `config/replay` puts a fixed bug back, and a patch no core test catches fails the run
#   nightly     `scripts/nightly-suites.sh`, after the lanes above: the Rust and Jest vault suites and
#               the app and dom projects in full in the second timezone
export LANG=en_AU.UTF-8
set -u

cd "$(dirname "$0")/.." || exit 75
# shellcheck source=bounded-step.sh
. scripts/bounded-step.sh

rust=modules/veloqrs/rust
logs=$(mktemp -d) || exit 75
trap 'bounded_reap; rm -rf "$logs"' EXIT
trap 'exit 1' HUP INT TERM

# step LABEL COMMAND...: one command under its bound. A command that outlives it is killed with
# everything it started, and the lane fails naming the command.
step() {
  label=$1
  shift
  bound=${VELOQ_STEP_TIMEOUT:-1800}
  code=0
  run_step "$bound" "$@" || code=$?
  case $code in
    124 | 137) echo "daily-main: $label timed out after ${bound}s" >&2 ;;
  esac
  return "$code"
}

# lane NAME FUNCTION: runs one lane in its own shell, so a `cd` in it stays there, with its output
# in its own log and its status beside it.
lane() {
  name=$1
  fn=$2
  (
    trap bounded_reap EXIT
    "$fn"
  ) >"$logs/$name.log" 2>&1
  echo "$?" >"$logs/$name.status"
}

check_guards() {
  step 'the guard set' node scripts/run-guards.mjs --set all
}

check_counts() {
  step 'the suite counts' node scripts/lint-suite-counts.mjs
}

check_lint() {
  step 'ESLint' npm run lint
}

check_format() {
  step 'Prettier check' npm run format:check
}

check_docs() {
  step 'the docs pages to read again' npx tsx scripts/docs-facts.ts --changed
}

check_rustfmt() {
  cd "$rust" || return 1
  step 'cargo fmt' cargo fmt -p veloqrs -p veloq-link -p veloq-import -p veloq-link-client -p veloq-cli -p veloq-python -p veloq-unseal -- --check
}

check_test_tree() {
  cd "$rust" || return 1
  step 'cargo check, veloqrs tests' cargo check --tests -p veloqrs --features synthetic || return 1
  step 'cargo check, tracematch tests' cargo check --tests -p tracematch --features synthetic
}

check_android() {
  cd "$rust" || return 1
  if ! cargo ndk --version >/dev/null 2>&1; then
    echo "daily-main: cargo ndk is not installed, so the android lane cannot run (cargo install cargo-ndk)" >&2
    return 1
  fi
  step 'cargo ndk check' cargo ndk -t arm64-v8a check -p veloqrs || return 1
  step 'cargo ndk test tree' cargo ndk -t arm64-v8a check --tests -p veloqrs --features synthetic
}

check_clippy() {
  cd "$rust" || return 1
  step 'clippy, veloqrs' cargo clippy -p veloqrs --all-targets --all-features -- -D warnings || return 1
  step 'clippy, tracematch' cargo clippy -p tracematch -- -D clippy::iter_over_hash_type
}

check_replay() {
  step 'the known-bug replay' node scripts/replay-known-bugs.mjs
}

# The prelude. The install is checked first, as the land gate checks it, so a stale link set is
# provisioned even when `node_modules/.bin/tsc` is present.
links_stale=0
run_step 60 scripts/provision-job-tree.sh --stale >/dev/null 2>&1 || links_stale=$?
if [ ! -x node_modules/.bin/tsc ] || [ "$links_stale" -ne 0 ]; then
  provision_status=0
  run_step "${VELOQ_PROVISION_TIMEOUT:-900}" scripts/provision-job-tree.sh >/dev/null || provision_status=$?
  if [ "$provision_status" -ne 0 ]; then
    echo "daily-main: provisioning the tree failed (scripts/provision-job-tree.sh, status $provision_status), so no lane ran" >&2
    exit 75
  fi
  if [ ! -x node_modules/.bin/tsc ]; then
    echo "daily-main: provisioning left no install (node_modules/.bin/tsc is missing), so no lane ran" >&2
    exit 75
  fi
fi

submodule_status=0
run_step 600 scripts/gate-tracematch.sh || submodule_status=$?
if [ "$submodule_status" -ne 0 ]; then
  echo "daily-main: the tracematch submodule could not be put at its pin (scripts/gate-tracematch.sh, status $submodule_status), so no lane ran" >&2
  exit 75
fi

(
  lane guards check_guards
  lane counts check_counts
  lane lint check_lint
  lane format check_format
  lane docs check_docs
) &
(
  lane rustfmt check_rustfmt
  lane test-tree check_test_tree
  lane android check_android
  lane clippy check_clippy
) &
wait

# The replay runs after the lanes above, so its scratch tree builds without sharing the cargo lanes'
# load, and its failing report joins the summary below.
lane replay check_replay

# The suites no landing runs. They run after the lanes above, niced, and a failed lane's block
# joins the summary below.
nightly_status=0
VELOQ_LAND_SUMMARY=$logs/nightly.summary scripts/nightly-suites.sh >"$logs/nightly.log" 2>&1 || nightly_status=$?
echo "$nightly_status" >"$logs/nightly.status"

failed=
for name in guards counts lint format docs rustfmt test-tree android clippy replay; do
  if [ "$(cat "$logs/$name.status" 2>/dev/null)" != 0 ]; then
    failed="$failed $name"
  fi
done

summary=$logs/summary
: >"$summary"
for name in $failed; do
  {
    echo "--- daily: $name failed"
    tail -n 40 "$logs/$name.log"
  } >>"$summary"
done
if [ "$nightly_status" -ne 0 ]; then
  failed="$failed nightly"
  cat "$logs/nightly.summary" >>"$summary" 2>/dev/null
fi
if [ -n "${VELOQ_LAND_SUMMARY:-}" ]; then
  cp "$summary" "$VELOQ_LAND_SUMMARY" || echo "daily-main: could not write $VELOQ_LAND_SUMMARY" >&2
fi

if [ -z "$failed" ]; then
  echo "daily-main: every lane passed"
  exit 0
fi
echo "daily-main: failed lanes:$failed"
cat "$summary"
exit 1
