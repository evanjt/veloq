#!/bin/sh
set -e

# The name of the gate that failed, for a lander asking whether its target
# fails the same one. `land-branch.sh` hands over the file and reads it back,
# so its verdict rests on an exit code and a name, not on scraping the output.
step=''
record_failure() {
  code=$?
  if [ "$code" -ne 0 ] && [ -n "${VELOQ_GATE_REPORT:-}" ]; then
    echo "$step" >"$VELOQ_GATE_REPORT"
  fi
}
trap record_failure EXIT

# The check a hand landing runs, and the only one. `land-branch.sh` runs it in
# the landing tree on each candidate before the target moves, with the target it
# was built on as `VELOQ_MERGE_BASE`, and `pre-merge-commit` and `pre-commit`
# (on a conflicted merge) run it for a plain merge. One battery, so the paths
# cannot drift apart.
#
# A landing keeps what breaks the build or the history: the typecheck, a
# compile of the library when Rust changed, and the private-data check, which
# protects a public repository's history. Format, lint, the guards, the test
# tree and Android compiles, clippy and every test run in `scripts/daily-main.sh`
# on main and in CI on a push.
#
# The typecheck is incremental (`tsconfig.json` sets `incremental`), so it is
# seconds warm. The landing tree links `veloqrs` to its own module, so it judges
# the bindings the candidate carries.
step=tsc
./scripts/typecheck.sh

# A branch can add personal data and delete it again, which leaves the tree
# clean and the blob in main's history.
step=private-data
./scripts/check-no-private-data.sh --merge

# The library compile, only when the merge touches the Rust workspace. From
# `pre-merge-commit` the merged tree is staged over the old head; in the landing
# tree the candidate is committed and the range from `VELOQ_MERGE_BASE` is what
# would land.
if [ -n "${VELOQ_MERGE_BASE:-}" ]; then
  changed=$(git diff --name-only "$VELOQ_MERGE_BASE" "${VELOQ_MERGE_TEST_REVISION:-HEAD}")
else
  changed=$(git diff --cached --name-only HEAD)
fi
if printf '%s\n' "$changed" | grep -q '^modules/veloqrs/rust/'; then
  step=rust-check
  (cd modules/veloqrs/rust && cargo check -p veloqrs)
fi
