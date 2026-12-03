#!/bin/sh
# The one gate a build passes. `docket land` runs it on each batch in its kept
# tree, and a job runs it before reporting DONE, so a build that passes here
# lands unless a build landed in between changed what it touches.
#
# It judges the tree, not behaviour: the type check, the lint, formatting, the
# land set of guards and the Rust test tree. A guard that names paths runs only
# when the landing touches one of them, so a landing outside those paths does not
# wait for it. A job runs the suites its change reaches and CI runs every suite,
# so no suite runs here, except the vault tests the change reaches, which only this gate would run. A full suite on every landing held each one for about
# fifteen minutes, and landings queue behind each other.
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
# and the Rust command the rust lane runs, the same way.
# VELOQ_PROVISION_TIMEOUT bounds provisioning in seconds; past it the gate refuses. Each other
# Node step runs bounded the same way, from its own default in seconds, and VELOQ_STEP_TIMEOUT
# replaces every one of those bounds.
# DOCKET_LAND_BASE: the head the batch merged onto, set by `docket land`.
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
landing=${DOCKET_LAND_BASE:+yes}
base=${DOCKET_LAND_BASE:-$(git merge-base HEAD main 2>/dev/null || true)}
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
  exec node scripts/run-guards.mjs --set land --planned
fi

if [ -n "$base" ]; then
  changed=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
else
  changed=$(git ls-files)
fi
# A changed set above this size means the base is not the start of the change (a squashed main shares
# no usable history with a branch cut from an older head), so the gate refuses rather than plan lanes
# over thousands of unrelated files or hand a list too long for execve to jest.
max_changed=${LAND_GATE_MAX_CHANGED:-1500}
count=$(printf '%s\n' "$changed" | grep -c . || true)
if [ "$count" -gt "$max_changed" ]; then
  echo "gate: $count files changed since ${base:-the start of history}, above the $max_changed the gate judges (LAND_GATE_MAX_CHANGED)." >&2
  echo "gate: the base is not the start of this change, so cut the branch from the published head of main or name the landing base." >&2
  exit 1
fi
touches() { printf '%s\n' "$changed" | grep -Eq "$1"; }

# The Rust lane runs the command CI's lint job runs, so a lint it denies is refused here.
RUST_COMMAND='cargo clippy -p veloqrs --all-targets --all-features -- -D warnings'
RUST_PATHS='^(modules/veloqrs/|Cargo\.lock|\.cargo/)'

# The lanes a landing runs. The first three always run; each of the others runs when the landing
# touches the paths CI's matching job reads.
ANDROID_PATHS='^modules/[^/]+/android/'
TRACEMATCH_PATHS='^modules/veloqrs/rust/tracematch'
# The commands tracematch's own CI runs to judge a detector change: the synthetic suite, and the
# public-corpus golden in a release build.
TRACEMATCH_SYNTHETIC_COMMAND='cargo test --features synthetic'
TRACEMATCH_GOLDEN_COMMAND='cargo test --release --features public-corpus --test geolife_bitwise'
IOS_PATHS='^(app\.json|app\.config\.js|ios/|src/plugins/)|/ios/'
# Vault tests run only under VELOQ_VAULT=1 or `--features vault`, and nothing else on the landing path
# sets either, so a landing that broke one stayed red until the nightly coverage run. The lanes run
# the vault tests the landing reaches and no others: the Jest tests related to the changed app files,
# and the Rust tests in the changed modules and test binaries.
VAULT_JS_FILES=$(printf '%s\n' "$changed" | grep -E '^(src|modules/[^/]+/src)/.*\.(ts|tsx|js|jsx)$' | grep -v '/generated/' || true)
VAULT_JS_FILES=$(for f in $VAULT_JS_FILES; do if [ -f "$f" ]; then echo "$f"; fi; done)
# A locale bundle is JSON, which no Jest module imports, so a landing that changes one alone reaches
# no test. The completeness suite judges every bundle against the reference, so it runs whenever one
# changes.
TRANSLATIONS_TEST=src/__tests__/i18n/translations.test.ts
if touches '^src/i18n/locales/' && [ -f "$TRANSLATIONS_TEST" ]; then
  VAULT_JS_FILES=$(printf '%s\n%s\n' "$VAULT_JS_FILES" "$TRANSLATIONS_TEST" | grep . | sort -u)
fi
# The engine crate sets `autotests = false`, so a file under `tests/` is a binary only when a
# `[[test]]` stanza names it. A changed file with no target contributes nothing: nextest refuses a
# `binary()` name it does not list. A target at `tests/D/main.rs` owns every file under `tests/D/`.
vault_rust_targets() {
  awk '
    /^\[\[test\]\]/ { name = ""; next }
    /^name[ \t]*=/ { split($0, a, "\""); name = a[2]; next }
    /^path[ \t]*=/ && name != "" {
      split($0, a, "\""); path = a[2]
      sub(/main\.rs$/, "", path)
      print path "\t" name
    }
  ' modules/veloqrs/rust/veloqrs/Cargo.toml 2>/dev/null || true
}
vault_rust_filter() {
  targets=$(vault_rust_targets)
  {
    printf '%s\n' "$changed" | sed -n -E \
      -e 's#^modules/veloqrs/rust/veloqrs/src/([^/.]+)(/.*|\.rs)$#test(/\1::/)#p'
    printf '%s\n' "$changed" | sed -n -E 's#^modules/veloqrs/rust/veloqrs/(tests/.*\.rs)$#\1#p' |
      while read -r file; do
        [ -f "modules/veloqrs/rust/veloqrs/$file" ] || continue
        printf '%s\n' "$targets" | while IFS="$(printf '\t')" read -r target name; do
          case $target in
            */) case $file in "$target"*) echo "binary($name)" ;; esac ;;
            *) [ "$file" = "$target" ] && echo "binary($name)" ;;
          esac
        done
      done
  } | grep -v -E '^test\(/(lib|main)::/\)$' | sort -u | paste -sd'|' - | sed 's#|# | #g'
}
VAULT_RUST_FILTER=$(vault_rust_filter)
VAULT_JEST_COMMAND='VELOQ_VAULT=1 jest --findRelatedTests'
planned_lanes() {
  echo types
  echo guards
  echo format
  if touches "$RUST_PATHS"; then echo rust; echo nextest; fi
  if touches "$ANDROID_PATHS"; then echo android-jvm; fi
  if touches "$TRACEMATCH_PATHS"; then echo tracematch-hash-order; echo tracematch-tests; fi
  if touches "$IOS_PATHS"; then echo ios-project; fi
  if [ -n "$VAULT_JS_FILES" ]; then echo vault-jest; fi
  if [ -n "$VAULT_RUST_FILTER" ]; then echo vault-rust; fi
}

if [ "${1:-}" = --list-lanes ]; then
  planned_lanes
  if touches "$RUST_PATHS"; then printf 'rust: %s\n' "$RUST_COMMAND"; fi
  if touches "$TRACEMATCH_PATHS"; then
    printf 'tracematch-tests: %s\n' "$TRACEMATCH_SYNTHETIC_COMMAND" "$TRACEMATCH_GOLDEN_COMMAND"
  fi
  if [ -n "$VAULT_JS_FILES" ]; then
    printf 'vault-jest: %s %s\n' "$VAULT_JEST_COMMAND" "$(printf '%s' "$VAULT_JS_FILES" | paste -sd' ' -)"
  fi
  if [ -n "$VAULT_RUST_FILTER" ]; then
    printf 'vault-rust: cargo nextest run -p veloqrs --features synthetic,vault --profile ci -E %s\n' "'$VAULT_RUST_FILTER'"
  fi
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

GENERATED='web/connect/methods.json modules/veloqrs/rust/veloqrs/examples/link/vectors.json web/connect/schema.d.ts web/connect/schema.json docs/api/index.html modules/veloqrs/src/generated'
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

types() { step 'the type check' 900 npx tsc -b && npm run --silent lint; }
# The guards read the index. A job's work is on disk until the job commits it, so a job stages
# that work for its guard run and restores the index after. A landing's work is already committed.
guards() {
  if [ -n "$landing" ]; then
    GUARD_WORKERS=${GUARD_WORKERS:-12} node scripts/run-guards.mjs --set land
  else
    GUARD_WORKERS=${GUARD_WORKERS:-12} scripts/stage-job-work.sh node scripts/run-guards.mjs --set land
  fi
}
format() {
  if [ -n "$landing" ]; then scripts/check-merge-format.sh; else npm run --silent format:check; fi
}
rust() {
  rs=$(printf '%s\n' "$changed" | grep -E '^modules/veloqrs/rust/veloqrs/.*\.rs$' || true)
  for file in $rs; do
    if [ -f "$file" ]; then rustfmt --check --edition 2024 "$file"; fi
  done
  cd modules/veloqrs/rust
  $RUST_COMMAND
}

# The Rust suites as CI's `ci` profile runs them, so a test that hangs or a target that executes
# nothing fails here as it does there. A tree without cargo-nextest refuses, since skipping the
# lane would pass what CI refuses.
nextest() {
  if ! cargo nextest --version >/dev/null 2>&1; then
    echo "gate: cargo-nextest is not installed, so the Rust suites cannot run as CI runs them (cargo install cargo-nextest --locked)" >&2
    return 1
  fi
  step 'the empty test binary check' 900 node scripts/lint-empty-test-binaries.js -p veloqrs --features synthetic
  cd modules/veloqrs/rust
  cargo nextest run -p veloqrs --features synthetic --profile ci
}
vault_jest() {
  # shellcheck disable=SC2086
  VELOQ_VAULT=1 npx jest --config config/jest.config.js --selectProjects app dom vault \
    --passWithNoTests --findRelatedTests $VAULT_JS_FILES
}
vault_rust() {
  cd modules/veloqrs/rust
  cargo nextest run -p veloqrs --features synthetic,vault --profile ci -E "$VAULT_RUST_FILTER"
}
android_jvm() { ./scripts/check-android-jvm.sh; }
tracematch_hash_order() {
  cd modules/veloqrs/rust/tracematch
  cargo clippy -- -D clippy::iter_over_hash_type
}
ios_project() { step 'the iOS project check' 300 node scripts/check-ios-project.mjs; }
# The detector's own tests. Moving the pointer lands a detector change, and only these tests read
# the committed golden, so the lane runs them as tracematch's CI does. The corpus is the gitignored
# geolife/ directory of the tracematch tree, or of the main checkout when this tree has none, or
# LAB_GEOLIFE_DIR. Without one the lane refuses, since skipping it would pass what CI refuses.
tracematch_tests() {
  tm=$PWD/modules/veloqrs/rust/tracematch
  corpus=${LAB_GEOLIFE_DIR:-}
  if [ -z "$corpus" ]; then
    main=$(cd "$(git rev-parse --git-common-dir)/.." && pwd)
    for dir in "$tm" "$main/modules/veloqrs/rust/tracematch"; do
      if [ -d "$dir/geolife/Geolife Trajectories 1.3/Data" ]; then
        corpus="$dir/geolife/Geolife Trajectories 1.3/Data"
        break
      fi
    done
  fi
  if [ -z "$corpus" ]; then
    echo "gate: no GeoLife corpus, so the golden cannot run (scripts/fetch_geolife.sh in the tracematch tree, or set LAB_GEOLIFE_DIR)" >&2
    return 1
  fi
  cd "$tm"
  $TRACEMATCH_SYNTHETIC_COMMAND
  LAB_GEOLIFE_DIR=$corpus $TRACEMATCH_GOLDEN_COMMAND
}

for name in $(planned_lanes); do
  case $name in
    nextest) lane nextest nextest ;;
    android-jvm) lane android-jvm android_jvm ;;
    tracematch-hash-order) lane tracematch-hash-order tracematch_hash_order ;;
    tracematch-tests) lane tracematch-tests tracematch_tests ;;
    ios-project) lane ios-project ios_project ;;
    vault-jest) lane vault-jest vault_jest ;;
    vault-rust) lane vault-rust vault_rust ;;
    *) lane "$name" "$name" ;;
  esac
done

failed=''
while read -r name pid; do
  wait "$pid" || failed="$failed $name"
done <"$logs/.pids"

[ -z "$failed" ] && exit 0
# The failing lanes last, so the tail docket keeps on a sent-back item is theirs.
for name in $failed; do
  echo "--- gate: $name failed"
  tail -n 40 "$logs/$name"
done
exit 1
