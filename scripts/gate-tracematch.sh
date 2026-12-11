#!/bin/sh
# Gives the gate's tree the engine submodule at its pin, before any lane runs.
#
# A worktree has an empty submodule directory, and a lane that needs it fails there as a failing
# test, which sent a correct build back. The commit comes from the main checkout's clone through
# `provision-landing-tree.sh`, which only checks submodules out. When it cannot, this exits 75 and
# says why, so the failure is the gate's and not a test's.
set -eu
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
[ -f .gitmodules ] || [ -f "$(git rev-parse --show-toplevel)/.gitmodules" ] || exit 0
tree=$(cd "$(git rev-parse --show-toplevel)" && pwd -P)
common=$(git -C "$tree" rev-parse --path-format=absolute --git-common-dir)
main=$(cd "$(dirname "$common")" && pwd -P)
if PROVISION_SUBMODULES_ONLY=1 "$(dirname "$0")/provision-landing-tree.sh" "$tree" "$main" >&2; then
  exit 0
fi
echo "gate: the tracematch submodule could not be put at its pin, so no lane ran (the gate's fault, not the build's)" >&2
exit 75
