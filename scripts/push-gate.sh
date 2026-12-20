#!/bin/sh
# The checks GitHub runs on a push to main that need no device, run locally. A squash runs this
# before it rewrites the work branch, so a red GitHub would show is seen first.
#
# The steps are scripts/lib/push-gate-steps.txt, and src/__tests__/scripts/pushGate.test.ts
# reads each one back out of its workflow. Maestro stays on GitHub.
#
# Every step runs, so one run lists every red. A failing step prints `--- push-gate: LABEL failed`
# above its own output, and the script exits 1.
#
# Usage: scripts/push-gate.sh [--only LABEL]... | --list
# VELOQ_PUSH_GATE_STEPS replaces the steps file.
set -u

root=$(cd "$(dirname "$0")/.." && pwd)
steps=${VELOQ_PUSH_GATE_STEPS:-$root/scripts/lib/push-gate-steps.txt}

only=
list=
while [ $# -gt 0 ]; do
  case $1 in
    --list) list=yes ;;
    --only)
      [ $# -gt 1 ] || { echo "push-gate: --only needs a label" >&2; exit 2; }
      only="$only $2"
      shift
      ;;
    *)
      echo "usage: scripts/push-gate.sh [--only LABEL]... | --list" >&2
      exit 2
      ;;
  esac
  shift
done

tab=$(printf '\t')
failed=
ran=0
while IFS="$tab" read -r label dir command || [ -n "$label" ]; do
  case $label in '' | '#'*) continue ;; esac
  if [ -n "$list" ]; then
    printf '%s\t%s\t%s\n' "$label" "$dir" "$command"
    continue
  fi
  if [ -n "$only" ]; then
    case " $only " in *" $label "*) ;; *) continue ;; esac
  fi
  ran=$((ran + 1))
  echo "push-gate: $label"
  if ! (cd "$root/$dir" && sh -c "$command") 2>&1; then
    echo "--- push-gate: $label failed"
    failed="$failed $label"
  fi
done <"$steps"

[ -n "$list" ] && exit 0
if [ -n "$only" ] && [ "$ran" -eq 0 ]; then
  echo "push-gate: no step matches:$only" >&2
  exit 2
fi
if [ -n "$failed" ]; then
  echo "push-gate: red:$failed" >&2
  exit 1
fi
echo "push-gate: green"
