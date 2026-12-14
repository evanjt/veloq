#!/bin/sh
# Formats, and commits over the batch, the files a landing changed that the
# format check judges. A batch whose merged files differ from prettier's output
# only in layout lands with a format commit on top, rather than going back for
# formatting alone.
#
# Prettier's output is deterministic and carries no judgement, so the gate
# writes it, the way it regenerates the generated files. The commit goes in
# before the other lanes read the tree.
#
# Usage: scripts/format-landing.sh BASE
# BASE is the head the batch merged onto. The files are the ones the range
# BASE..HEAD changed that scripts/format-scope.sh names. The landing tree is
# clean by design, so a staged path is someone else's work: it is refused, not
# committed under this format commit.
set -eu

base=${1:?usage: scripts/format-landing.sh BASE}
cd "$(git rev-parse --show-toplevel)"

changed=$(git -c core.quotePath=off diff --name-only --diff-filter=d "$base" HEAD)
files=$(printf '%s\n' "$changed" | scripts/format-scope.sh)
rust=$(printf '%s\n' "$changed" | grep '\.rs$' || true)
[ -n "$files" ] || [ -n "$rust" ] || exit 0

staged=$(git diff --cached --name-only)
if [ -n "$staged" ]; then
  echo "format-landing: the landing tree holds staged work, which a format commit would take:"
  printf '%s\n' "$staged" | sed 's/^/  /'
  exit 1
fi

set --
while IFS= read -r path; do
  [ -n "$path" ] && set -- "$@" "$path"
done <<EOF_FILES
$files
EOF_FILES
prettier_count=$#

# A prettier that dies of a signal (a core dump is 134) says nothing about the files, so it runs
# once more, and a second crash is reported as the gate's failure (exit 75). An ordinary error
# exit is the build's own.
run_prettier() {
  node_modules/.bin/prettier --write --log-level warn "$@"
}
prettier_status=0
[ "$prettier_count" -eq 0 ] || run_prettier "$@" || prettier_status=$?
if [ "$prettier_status" -ge 128 ]; then
  prettier_status=0
  run_prettier "$@" || prettier_status=$?
  if [ "$prettier_status" -ge 128 ]; then
    echo "format-landing: prettier crashed twice (exit $prettier_status), which is the gate's fault and not the build's" >&2
    exit 75
  fi
fi
[ "$prettier_status" -eq 0 ] || exit "$prettier_status"

# rustfmt writes the Rust the landing changed, in the scope CI's cargo fmt checks. The script
# drops the submodule and anything else outside it.
if [ -n "$rust" ]; then
  while IFS= read -r path; do
    set -- "$@" "$path"
  done <<EOF_RUST
$rust
EOF_RUST
  printf '%s\n' "$rust" | tr '\n' '\0' | xargs -0 node_modules/.bin/tsx scripts/check-rust-fmt.ts --write
fi

if git diff --quiet -- "$@"; then
  exit 0
fi
git add -- "$@"
git -c core.hooksPath=/dev/null commit --quiet -m 'Format the merged files'
echo "format-landing: formatted the merged files and committed them"
