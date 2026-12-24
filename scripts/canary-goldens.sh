#!/bin/sh
# The canary's golden lane: runs both bitwise goldens when the tracematch pin differs from the
# last pin this tree judged, and says so when it does not.
#
# The last judged pin is a stamp under the tree's own git directory, which is never tracked and
# survives between runs. With no stamp the pin on the head is judged like a moved one. The stamp
# moves to the pin only when both goldens ran and passed, so a failure or a skipped golden leaves
# the pin to be judged again by the next canary. A golden with no data is named as not judged; it
# fails the lane once a pin has moved, unless the host names it in VELOQ_GOLDEN_UNJUDGED.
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

judged=
[ ! -f "$stamp" ] || judged=$(cat "$stamp")
if [ "$judged" = "$pin" ]; then
  echo "goldens: pin $pin already judged, nothing to run"
  exit 0
fi

if [ -z "$judged" ]; then
  echo "goldens: no pin judged yet, judging $pin"
else
  echo "goldens: pin moved from $judged to $pin"
fi
commands=$(npx tsx scripts/plan-goldens.ts)
unjudged=
status=0
while IFS= read -r command; do
  [ -n "$command" ] || continue
  echo "+ $command"
  case $command in
    "echo 'skipped "*)
      name=${command#"echo 'skipped "}
      name=${name%%:*}
      unjudged="$unjudged $name"
      ;;
  esac
  sh -c "$command" || status=1
done <<EOF
$commands
EOF

if [ "$status" -ne 0 ]; then
  echo "goldens: failed at pin $pin, the pin stays unjudged"
  exit 1
fi
if [ -n "$unjudged" ]; then
  # A golden a host knowingly cannot run is named in VELOQ_GOLDEN_UNJUDGED; any other has lost its data.
  lost=
  for name in $unjudged; do
    case " $(echo "${VELOQ_GOLDEN_UNJUDGED:-}" | tr ',' ' ') " in
      *" $name "*) ;;
      *) lost="$lost $name" ;;
    esac
  done
  echo "goldens: not judged:$unjudged, the pin stays unjudged"
  # With no earlier pin nothing is known to have moved, so the first run reports and passes.
  if [ -n "$lost" ] && [ -n "$judged" ]; then
    echo "goldens: the pin moved and$lost had no data"
    exit 1
  fi
  exit 0
fi
echo "$pin" >"$stamp"
echo "goldens: both goldens passed at pin $pin"
