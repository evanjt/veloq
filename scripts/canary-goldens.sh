#!/bin/sh
# The canary's golden lane: runs both bitwise goldens when the tracematch pin differs from the
# last pin this tree judged, and says so when it does not.
#
# The last judged pin is a stamp under the tree's own git directory, which is never tracked and
# survives between runs. With no stamp the pin on the head is recorded and nothing runs, since a
# pin already on the head has not moved. The stamp moves to the pin only when both goldens ran and
# passed, so a failure or a skipped golden leaves the pin to be judged again by the next canary.
# The commands come from `goldenCommands` in scripts/lib/mergeTestTargets.ts. This script never
# sets TRACEMATCH_BITWISE_REBASE.
set -eu
cd "$(git rev-parse --show-toplevel)"
sub=modules/veloqrs/rust/tracematch
if [ "${VELOQ_JOB_GATE:-}" = 1 ] && [ -e "$sub/.git" ]; then
  # A build's tree: the submodule's own head is the candidate, the head's pin is the base.
  pin=$(git -C "$sub" rev-parse HEAD 2>/dev/null || true)
else
  pin=$(git ls-tree HEAD "$sub" | awk '{ print $3 }')
fi
if [ -z "$pin" ]; then
  echo "goldens: no tracematch pin on the head, nothing judged"
  exit 0
fi
stamp=$(git rev-parse --absolute-git-dir)/canary-goldens-pin

if [ ! -f "$stamp" ]; then
  echo "$pin" >"$stamp"
  echo "goldens: first run, recorded pin $pin, nothing judged"
  exit 0
fi
judged=$(cat "$stamp")
if [ "$judged" = "$pin" ]; then
  echo "goldens: pin $pin already judged, nothing to run"
  exit 0
fi

echo "goldens: pin moved from $judged to $pin"
commands=$(npx tsx scripts/plan-goldens.ts)
all_ran=yes
status=0
while IFS= read -r command; do
  [ -n "$command" ] || continue
  echo "+ $command"
  case $command in "echo 'skipped "*) all_ran=no ;; esac
  sh -c "$command" || status=1
done <<EOF
$commands
EOF

if [ "$status" -ne 0 ]; then
  echo "goldens: failed at pin $pin, the pin stays unjudged"
  exit 1
fi
if [ "$all_ran" = no ]; then
  echo "goldens: a golden had no data, the pin stays unjudged"
  exit 0
fi
echo "$pin" >"$stamp"
echo "goldens: both goldens passed at pin $pin"
