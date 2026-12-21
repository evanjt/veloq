#!/bin/sh
# Lands a build the lander sent back: carries it onto the head, gates it alone there, and queues it
# only when that gate passed. Queueing it bare would put it into the next batch ungated, and
# a build that still fails takes the whole batch through the split again.
#
# Usage: VELOQ_LANDER=<the lander's command> scripts/land-again.sh ID
#   VELOQ_LANDER          required: the command that rebases a build (`rebase ID --in DIR`) and
#                         queues it (`land ID`).
#   VELOQ_LAND_AGAIN_DIR  the worktree to carry the build in, for a branch a job's slot still
#                         holds. Unset, a temporary one is added under the project root and removed
#                         on exit.
# Exit codes: 0 queued, 1 the rebase or the gate failed and nothing was queued, 2 usage, and the
# gate's own code otherwise, so 75 (out of memory) reaches the caller unchanged.
set -eu

if [ $# -ne 1 ] || [ -z "$1" ]; then
  echo "usage: scripts/land-again.sh ID" >&2
  exit 2
fi
id=$1
lander=${VELOQ_LANDER:-}
if [ -z "$lander" ]; then
  echo "land-again: VELOQ_LANDER is not set, so there is no command to rebase and queue $id" >&2
  exit 2
fi

checkout=$(git rev-parse --show-toplevel)
root=$(dirname "$checkout")
owned=
if [ -n "${VELOQ_LAND_AGAIN_DIR:-}" ]; then
  dir=$VELOQ_LAND_AGAIN_DIR
else
  dir=$root/.land-again-$id-$$
  owned=yes
fi

cleanup() {
  if [ -n "$owned" ] && [ -e "$dir" ]; then
    git -C "$checkout" worktree remove --force "$dir" >/dev/null 2>&1 || rm -rf "$dir"
    git -C "$checkout" worktree prune >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

"$lander" rebase "$id" --in "$dir" || {
  echo "land-again: the rebase of $id did not finish, so nothing was gated or queued" >&2
  exit 1
}

# The rebase leaves the build as one commit on the head, so the head is its parent.
base=$(git -C "$dir" rev-parse HEAD~1)

if [ -x "$dir/scripts/provision-job-tree.sh" ]; then
  (cd "$dir" && scripts/provision-job-tree.sh >/dev/null) || {
    echo "land-again: provisioning the tree for $id failed, so nothing was queued" >&2
    exit 1
  }
fi

status=0
(cd "$dir" && VELOQ_JOB_GATE=1 VELOQ_LAND_BASE=$base scripts/land-gate.sh) || status=$?
if [ "$status" -ne 0 ]; then
  echo "land-again: the gate failed for $id on $base (exit $status), so nothing was queued" >&2
  [ "$status" -eq 75 ] && exit 75
  exit 1
fi

"$lander" land "$id"
