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
# command's status, owned by VELOQ_BUILD_OWNER (`uid:gid`) when it is set. Nothing else is written to the worktree, and the status is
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
# The git directory is the host's and stays there: the runner mounts it
# read-only at its own path and names it in VELOQ_BUILD_GITDIR, and the warm
# tree's `.git` is a file naming it, whether the worktree's own `.git` is a
# directory (a main checkout) or such a file (a linked worktree).
#
# What is ignored is git's answer, not rsync's reading of the ignore files:
# rsync takes a `!` line for a pattern rather than a re-include, and so drops
# tracked files such as the app icons under `*.png`. The worktree's ignored
# paths are hidden from the copy, and the warm tree's are protected from the
# deletion, which is how its `target/`, Gradle caches and generated project
# stay. The one ignored file brought in is `google-services.json`: it is per
# developer, the Android project reads it, and the image holds none.
gitdir=$(git -C "$src" rev-parse --absolute-git-dir 2>/dev/null) || {
  echo "build container: $src is not a git checkout, so its ignore rules cannot be read" >&2
  exit 70
}
# The warm tree takes the worktree's ignore files first, so what it protects
# is what the branch's own rules call build output.
rsync -rlD --checksum --prune-empty-dirs \
  --exclude '/.git/' --exclude 'node_modules/' --exclude 'target/' \
  --include '*/' --include '.gitignore' --exclude '*' \
  "$src/" "$work/" || {
  echo "build container: could not bring the worktree's ignore files" >&2
  exit 70
}
rules=$(mktemp)
ignored() {
  tr '\0' '\n' | grep -vx 'google-services.json' | sed 's/[][*?\\]/\\&/g; s#^#'"$1"' /#'
}
{
  git -C "$src" ls-files -z --others --ignored --exclude-standard --directory | ignored H
  git --git-dir="$gitdir" --work-tree="$work" ls-files -z --others --ignored --exclude-standard \
    --directory | ignored P
} >"$rules" || {
  echo "build container: could not list the ignored files" >&2
  exit 70
}

lock_before=
[ -f "$work/package-lock.json" ] && lock_before=$(cksum <"$work/package-lock.json")

rsync -rlD --checksum --delete \
  --exclude '/.git' --exclude 'node_modules/' --exclude 'target/' \
  --exclude '.jest-cache/' --exclude '.tsbuild/' \
  --filter="merge $rules" \
  "$src/" "$work/" || {
  echo "build container: could not bring the warm tree to the worktree's sources" >&2
  exit 70
}
rm -f "$rules"
if [ -n "${VELOQ_BUILD_GITDIR:-}" ]; then
  rm -rf "$work/.git"
  printf 'gitdir: %s\n' "$VELOQ_BUILD_GITDIR" >"$work/.git"
fi

cd "$work" || exit 70

# The warm installation is the lockfile's it was built from. A branch that
# changed the lockfile, or a layer that holds no installation, gets the
# installation the image's own build makes, before the command reads it.
if [ -f package-lock.json ]; then
  lock_after=$(cksum <package-lock.json)
  if [ ! -d node_modules ] || [ "$lock_before" != "$lock_after" ]; then
    echo "build container: installing the dependencies of this tree's lockfile" >&2
    { npm ci --no-audit --no-fund --ignore-scripts && npm run postinstall; } || {
      echo "build container: could not install the dependencies of this tree's lockfile" >&2
      exit 71
    }
  fi
fi
# Gradle runs the SDK's ninja directly, one for each native library and several
# at once, each as wide as the cores it sees plus two, which no environment
# variable changes. So each takes the width, and one runs at a time, which makes
# the width the container's total. A ninja started by a ninja does not wait on
# its parent.
if [ -n "${VELOQ_BUILD_NINJA_JOBS:-}" ] && [ -n "${ANDROID_HOME:-}" ]; then
  for ninja in "$ANDROID_HOME"/cmake/*/bin/ninja; do
    [ -x "$ninja" ] && [ ! -e "$ninja.real" ] || continue
    mv "$ninja" "$ninja.real" && cat >"$ninja" <<SHIM && chmod 755 "$ninja" || {
#!/bin/sh
if [ -n "\${VELOQ_NINJA_HELD:-}" ]; then
  exec '$ninja.real' -j $VELOQ_BUILD_NINJA_JOBS "\$@"
fi
VELOQ_NINJA_HELD=1 exec flock '$ANDROID_HOME/ninja.lock' '$ninja.real' -j $VELOQ_BUILD_NINJA_JOBS "\$@"
SHIM
      echo "build container: could not bound $ninja" >&2
      exit 72
    }
  done
fi

"$@"
status=$?

# A build tool killed by the cgroup looks like that tool disappearing (a Gradle
# daemon "disappeared unexpectedly"), so say what killed it and the cap.
cgroup=${VELOQ_BUILD_CGROUP:-/sys/fs/cgroup}
if [ -r "$cgroup/memory.events" ]; then
  killed=$(sed -n 's/^oom_kill //p' "$cgroup/memory.events")
  if [ "${killed:-0}" -gt 0 ] 2>/dev/null; then
    cap=$(cat "$cgroup/memory.max" 2>/dev/null)
    case $cap in
      '' | *[!0-9]*) cap=unknown ;;
      *) cap="$((cap / 1073741824))g" ;;
    esac
    echo "build container: the memory cap of $cap killed $killed processes; raise memory in the host's build container setting or lower CARGO_BUILD_JOBS" >&2
  fi
fi

if [ -n "${VELOQ_BUILD_OUTPUTS:-}" ]; then
  printf '%s\n' "$VELOQ_BUILD_OUTPUTS" | while IFS= read -r output; do
    [ -n "$output" ] || continue
    [ -e "$work/$output" ] || continue
    parent=$(dirname "$output")
    # The topmost directory this creates, handed to the owner with what it holds.
    created=
    dir=$parent
    while [ "$dir" != . ] && [ ! -e "$src/$dir" ]; do
      created=$dir
      dir=$(dirname "$dir")
    done
    mkdir -p "$src/$parent"
    if [ -n "${VELOQ_BUILD_OWNER:-}" ]; then
      rsync -a --chown="$VELOQ_BUILD_OWNER" "$work/$output" "$src/$parent/" &&
        { [ -z "$created" ] || chown -R "$VELOQ_BUILD_OWNER" "$src/$created"; }
    else
      rsync -a --no-owner --no-group "$work/$output" "$src/$parent/"
    fi || echo "build container: could not copy $output back" >&2
  done
fi
exit "$status"
