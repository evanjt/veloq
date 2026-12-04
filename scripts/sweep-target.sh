#!/bin/sh
# Trim a cargo target directory by file age, never while a build is running.
#
#   sweep-target.sh <target-dir> <days>
#
# VELOQ_SWEEP_BUSY_PATTERN is an extended regex matched against process names;
# any match means a build is running and nothing is removed.
set -eu

dir=${1:?target directory}
days=${2:?age in days}
busy=${VELOQ_SWEEP_BUSY_PATTERN:-^(cargo|rustc|cc1|ld|gradle|java)$}

[ -d "$dir" ] || exit 0
if ps -eo comm= | grep -Eq "$busy"; then
  echo "sweep-target: a build is running, leaving $dir alone" >&2
  exit 0
fi
before=$(du -sk "$dir" | cut -f1)
find "$dir" -type f -atime +"$days" -mtime +"$days" -delete
find "$dir" -mindepth 1 -type d -empty -delete
after=$(du -sk "$dir" | cut -f1)
echo "sweep-target: freed $(( (before - after) / 1024 )) MB from $dir" >&2
