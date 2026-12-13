#!/bin/sh
# Prettier over the whole tree, for `npm run format` and `npm run format:check`.
# The files are the tracked and untracked, non-ignored paths that
# scripts/format-scope.sh names, so the two npm scripts share one list.
#
# Usage: scripts/format-tree.sh --write | --check
set -eu

case ${1:-} in
  --write | --check) mode=$1 ;;
  *)
    echo "usage: scripts/format-tree.sh --write | --check" >&2
    exit 2
    ;;
esac

listed=$(git -c core.quotePath=off ls-files --cached --others --exclude-standard)
files=$(printf '%s\n' "$listed" | scripts/format-scope.sh)

set --
while IFS= read -r path; do
  # A tracked path deleted in the working tree is listed but is not a file.
  if [ -f "$path" ]; then
    set -- "$@" "$path"
  fi
done <<EOF_FILES
$files
EOF_FILES
[ "$#" -gt 0 ] || exit 0

exec node_modules/.bin/prettier "$mode" "$@"
