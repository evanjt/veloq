#!/bin/sh
# Runs scripts/push-gate.sh when a push updates the branch GitHub checks on push, so a red check
# is seen before the push and not after it. Reads the pre-push ref lines on stdin; a push of any
# other ref, or a delete, runs nothing. Exits non-zero naming the failed steps.
# VELOQ_PUSH_GATE_BRANCH names the branch (default main).
set -u

root=$(cd "$(dirname "$0")/.." && pwd)
branch=${VELOQ_PUSH_GATE_BRANCH:-main}
zero=0000000000000000000000000000000000000000

pushes_branch=
while read -r local_ref local_sha remote_ref remote_sha; do
  [ "$remote_ref" = "refs/heads/$branch" ] || continue
  [ -n "$local_sha" ] && [ "$local_sha" != "$zero" ] || continue
  pushes_branch=yes
done

[ -n "$pushes_branch" ] || exit 0

echo "Pushing $branch: running the push gate..."
if ! sh "$root/scripts/push-gate.sh"; then
  echo "Refusing to push $branch: a check GitHub runs on push is red locally (see the push-gate lines above)." >&2
  exit 1
fi
