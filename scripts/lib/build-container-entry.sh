#!/bin/sh
# What runs inside a build container, as `sh /entry.sh -- COMMAND...`.
#
# The container's warm tree holds `node_modules`, a built Rust `target/`, the
# generated Android project and Gradle's caches, all of main. The worktree is
# mounted as VELOQ_BUILD_SRC. This brings the warm tree to the worktree's
# sources by content, not by time: a file that is the same is left alone, with
# its time, so cargo and Gradle see only what the branch changed, and a file
# the branch deleted is deleted. What the worktree's own ignore files name
# stays out in both directions: a host's `target/` or `node_modules` never
# enters the container, and the container's never leaves it.
#
# Then it runs the command, and copies the outputs named in VELOQ_BUILD_OUTPUTS
# (one worktree-relative path a line) back to the worktree, whatever the
# command's status. Nothing else is written to the worktree, and the status is
# the command's own.
set -u

: "${VELOQ_BUILD_SRC:?VELOQ_BUILD_SRC names the mounted worktree}"
: "${VELOQ_BUILD_WORK:?VELOQ_BUILD_WORK names the warm tree}"
src=$VELOQ_BUILD_SRC
work=$VELOQ_BUILD_WORK

if [ "${1:-}" = -- ]; then shift; fi
if [ "$#" -eq 0 ]; then
  echo "build container: no command to run" >&2
  exit 2
fi

# Times, permissions and owners are left as the warm tree has them: the container
# runs as the host's user, who owns none of it, and an unchanged file keeps the
# time cargo and Gradle compared it by.
#
# The `.git` directory is the host's and stays there; a worktree's `.git` is a
# file naming the host's git directory, which the runner mounts read-only at
# the same path, and that file is copied.
rsync -rlD --checksum --delete \
  --exclude '/.git/' --exclude 'node_modules/' --exclude 'target/' \
  --exclude '.jest-cache/' --exclude '.tsbuild/' \
  --filter=':- .gitignore' \
  "$src/" "$work/" || {
  echo "build container: could not bring the warm tree to the worktree's sources" >&2
  exit 70
}

cd "$work" || exit 70
"$@"
status=$?

if [ -n "${VELOQ_BUILD_OUTPUTS:-}" ]; then
  printf '%s\n' "$VELOQ_BUILD_OUTPUTS" | while IFS= read -r output; do
    [ -n "$output" ] || continue
    [ -e "$work/$output" ] || continue
    parent=$(dirname "$output")
    mkdir -p "$src/$parent"
    rsync -a --no-owner --no-group "$work/$output" "$src/$parent/" || echo "build container: could not copy $output back" >&2
  done
fi
exit "$status"
