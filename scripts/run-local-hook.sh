#!/usr/bin/env sh
# Runs a machine's own check for a hook, when that machine has one.
#
# The committed hooks live in .husky and `core.hooksPath` points git at them,
# so anything a local tool installs under the repository's own hooks directory
# never runs. A machine that keeps a check of its own (one that refuses names
# this public tree must not carry, say) puts it at
# `<git common dir>/hooks/local-<hook>`, executable, and the committed hook
# calls this with the hook's name. The path sits in the common directory so
# every worktree runs the same check. With nothing there it does nothing, which
# is every clone but the machine's own and every CI runner.
#
# Usage: scripts/run-local-hook.sh HOOK [ARG...]
# The check gets the hook's arguments and environment, and its exit code is
# this script's.

set -u

hook="${1:-}"
[ -n "$hook" ] || {
  echo "usage: scripts/run-local-hook.sh HOOK [ARG...]" >&2
  exit 2
}
shift

common="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || exit 0
local_hook="$common/hooks/local-$hook"
[ -e "$local_hook" ] || exit 0
if [ ! -x "$local_hook" ]; then
  echo "$local_hook is not executable, so the local $hook check cannot run." >&2
  exit 1
fi
exec "$local_hook" "$@"
