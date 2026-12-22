#!/bin/sh
# Remove the generated native output a finished job leaves in its slot tree:
# `android/`, an installed `node_modules` (a link is removed, never its target),
# and the Rust `target/` directories. A tree with a process running in it is
# left alone, and a main checkout is refused.
#
#   clean-job-tree.sh        run from the tree to clean
set -eu

tree=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "clean-job-tree: not in a git tree" >&2; exit 2; }
tree=$(cd "$tree" && pwd -P)
common=$(git -C "$tree" rev-parse --path-format=absolute --git-common-dir)
main=$(cd "$(dirname "$common")" && pwd -P)
if [ "$tree" = "$main" ]; then
  echo "clean-job-tree: $tree is a main checkout, refusing" >&2
  exit 2
fi

# Ancestors of this script are the cleanup's own shell, which sits in the tree.
ancestors=" $$ "
p=$$
while [ "$p" -gt 1 ]; do
  parent=
  while read -r key value _; do
    if [ "$key" = "PPid:" ]; then parent=$value; break; fi
  done < "/proc/$p/status" 2>/dev/null || break
  [ -n "$parent" ] || break
  p=$parent
  ancestors="$ancestors$p "
done

for proc in /proc/[0-9]*; do
  pid=${proc#/proc/}
  case $ancestors in *" $pid "*) continue ;; esac
  cwd=$(readlink "$proc/cwd" 2>/dev/null) || continue
  case $cwd in
    "$tree" | "$tree"/*)
      echo "clean-job-tree: pid $pid is running in $tree, leaving it alone" >&2
      exit 0
      ;;
  esac
done

for d in android node_modules target modules/veloqrs/rust/target modules/veloqrs/build; do
  if [ -L "$tree/$d" ]; then
    rm -f "$tree/$d"
  elif [ -e "$tree/$d" ]; then
    rm -rf "$tree/$d"
  fi
done
