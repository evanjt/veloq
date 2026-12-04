#!/bin/sh
# Run one build command in a fresh container from a warm image.
#
#   scripts/in-build-container.sh [--out PATH]... [--pass NAME]... -- COMMAND [ARG]...
#
# The container starts from the warm image of this tree's native fingerprint,
# or from the toolchain layer when the host holds none, capped in memory and
# CPUs by the host's setting, with the worktree mounted as the source. Each
# --out PATH, relative to the worktree, is copied back before the container is
# removed, and nothing else it built is left on the host. The decisions are in
# scripts/lib/build-container.js and the work inside in build-container-entry.sh.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
exec node "$here/lib/build-container.js" "$@"
