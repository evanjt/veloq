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
pushed_sha=
while read -r local_ref local_sha remote_ref remote_sha; do
  [ "$remote_ref" = "refs/heads/$branch" ] || continue
  [ -n "$local_sha" ] && [ "$local_sha" != "$zero" ] || continue
  pushes_branch=yes
  pushed_sha=$local_sha
done

[ -n "$pushes_branch" ] || exit 0

# The steps read the checkout, so a green run only speaks for the commit being pushed when the
# checkout holds that commit's tree. Trees are compared and not ids, since a squashed publish
# branch carries the same content under another sha.
cd "$root" || exit 1
pushed_tree=$(git rev-parse --verify --quiet "$pushed_sha^{tree}" 2>/dev/null)
head_tree=$(git rev-parse --verify --quiet "HEAD^{tree}" 2>/dev/null)
if [ -z "$pushed_tree" ] || [ "$pushed_tree" != "$head_tree" ]; then
  echo "Refusing to push $branch: the commit being pushed ($pushed_sha) differs from the checkout, so the push gate would judge other files. Check out the commit and push again." >&2
  exit 1
fi
if ! git diff --quiet HEAD -- || [ -n "$(git ls-files --others --exclude-standard)" ]; then
  echo "Refusing to push $branch: the checkout has changed tracked or untracked files, so the push gate would judge more than the commit being pushed. Commit, remove or ignore them and push again." >&2
  exit 1
fi

echo "Pushing $branch: running the push gate..."
if ! sh "$root/scripts/push-gate.sh"; then
  echo "Refusing to push $branch: a check GitHub runs on push is red locally (see the push-gate lines above)." >&2
  exit 1
fi
