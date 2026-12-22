#!/bin/bash
# Make a new job worktree ready from what this machine already has.
#
#   provision-job-tree.sh          run in the job's worktree
#   provision-job-tree.sh --stale  exit 1, naming each entry, when the install
#                                  holds a package this tree's links do not, or
#                                  this tree's package.json declares one the
#                                  install does not hold, or when an installation
#                                  of the tree's own lacks an install patch
#
# A job tree starts bare. Each job ran `npm ci`, and the bindings check in its
# gates compiled the debug engine into the tree's own target directory, so
# forty trees at one commit were forty installs and forty compiles of one
# engine, which drove a 32-core host to a load of 800 and out of swap. Here the
# tree is provisioned as the landing tree is (the engine submodule at its pin,
# one link per package of the main checkout's install with `veloqrs` its own,
# the hooks), and the machine's engine library cache is filled for the tree's
# Rust source, so a tree whose change never touches Rust compiles none.
#
# The main checkout's install serves only a tree on the same lockfile, and only
# while it holds the versions that lockfile pins. A tree on another, beside a
# main checkout with no install, or beside an install that has drifted from the
# lockfile, installs its own.
#
# A tree an earlier job used is provisioned again for the next, and carries
# what that job left in its ignored files: an install made for another
# lockfile, a whole-directory link to the main checkout's, per-entry links into
# another tree's install, and the generated
# bindings' declarations built from another branch, which `tsc` reads in place
# of the bindings this tree holds.
set -euo pipefail

unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
unset GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_PREFIX

say() { echo "provision: $*" >&2; }

SCRIPTS=$(cd "$(dirname "$0")" && pwd -P)
TREE=$(git rev-parse --show-toplevel)
TREE=$(cd "$TREE" && pwd -P)
COMMON=$(git -C "$TREE" rev-parse --path-format=absolute --git-common-dir)
MAIN=$(cd "$(dirname "$COMMON")" && pwd -P)

# Two absent lockfiles agree, one absent does not.
same_lockfile() {
  local here="$TREE/package-lock.json" there="$MAIN/package-lock.json"
  if [ ! -e "$here" ] && [ ! -e "$there" ]; then return 0; fi
  cmp -s "$here" "$there"
}

# The lockfile an install of the tree's own was made from, copied in beside it.
STAMP="$TREE/node_modules/.provisioned-lockfile"

# npm writes `.package-lock.json` into an install it made, and a whole-directory
# link to the main checkout's shows that file too.
own_install() {
  [ ! -L "$TREE/node_modules" ] &&
    [ -f "$TREE/node_modules/.package-lock.json" ] && [ ! -L "$TREE/node_modules/.package-lock.json" ]
}

# An install with no stamp was made by hand, for a lockfile nobody recorded.
own_install_current() {
  own_install && [ -f "$STAMP" ] && cmp -s "$STAMP" "$TREE/package-lock.json"
}

install_own() {
  rm -rf "$TREE/node_modules"
  (cd "$TREE" && npm ci)
  if [ -e "$TREE/package-lock.json" ]; then cp "$TREE/package-lock.json" "$STAMP"; fi
}

# The entries the main checkout's install holds that this tree's links lack, one
# per line: a package by its name, a package under a scope as `scope/name`. A
# scope and `.bin` are filled entry by entry, so they are read one level down, as
# provision-landing-tree.sh links them. Nothing is reported for a tree with an
# install of its own, or one on another lockfile: nothing is linked into either.
missing_links() {
  local there="$MAIN/node_modules" here="$TREE/node_modules" entry name sub
  [ -d "$there" ] || return 0
  own_install && return 0
  same_lockfile || return 0
  for entry in "$there"/* "$there"/.[!.]*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    name=$(basename "$entry")
    case $name in
      veloqrs | .package-lock.json) continue ;;
    esac
    if [ -d "$entry" ] && [ ! -L "$entry" ]; then
      case $name in
        @* | .bin)
          for sub in "$entry"/* "$entry"/.[!.]*; do
            [ -e "$sub" ] || [ -L "$sub" ] || continue
            sub=$(basename "$sub")
            [ -e "$here/$name/$sub" ] || [ -L "$here/$name/$sub" ] || echo "$name/$sub"
          done
          continue
          ;;
      esac
    fi
    [ -e "$here/$name" ] || [ -L "$here/$name" ] || echo "$name"
  done
}

# The packages this tree's package.json declares that the install at `$1` does
# not hold, one per line. Read by the same helper provision-landing-tree.sh
# refuses a link with, so the two cannot disagree about what is declared.
declared_missing() {
  [ -f "$TREE/package.json" ] || return 0
  node "$SCRIPTS/declared-missing.mjs" "$TREE/package.json" "$1"
}

# A tree whose install was not made for its own lockfile: an install of its own
# stamped with another lockfile or none, or links into the main checkout's
# install while the tree's lockfile is not the main checkout's. Neither is
# visible from the links, and both fail a gate on a package the lockfile holds.
lockfile_stale() {
  [ "$MAIN" != "$TREE" ] || return 0
  if own_install; then
    own_install_current || echo "node_modules was installed for another lockfile than this tree's package-lock.json"
  elif ! same_lockfile; then
    echo "node_modules is not an install of this tree's package-lock.json"
  fi
}

# The first package the main checkout's install holds at another version than
# its lockfile pins, as install-drift.mjs names it. Status 0 when it has drifted,
# with the line printed; status 1 when it matches, or there is no install to read.
main_install_drift() {
  local lock="$MAIN/package-lock.json" record="$MAIN/node_modules/.package-lock.json" drift
  [ -f "$lock" ] && [ -f "$record" ] || return 1
  drift=$(node "$SCRIPTS/install-drift.mjs" "$lock" "$record") || {
    echo "${drift:-the install record or lockfile could not be read}"
    return 0
  }
  return 1
}

# The lockfile's top-level packages the tree's `node_modules` lacks, one per
# line. An install can match its stamp, or its links the main checkout's
# install, and still omit a package the lockfile pins. A package a platform may
# skip (optional, or limited by `os` or `cpu`) and a workspace link are not
# expected here.
unlocked_packages() {
  [ -f "$TREE/package-lock.json" ] || return 0
  node -e '
    const fs = require("fs");
    const path = require("path");
    const [lock, modules] = process.argv.slice(1);
    const packages = JSON.parse(fs.readFileSync(lock, "utf8")).packages || {};
    for (const [key, entry] of Object.entries(packages)) {
      const match = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(key);
      if (!match || entry.optional || entry.link || entry.os || entry.cpu) continue;
      try {
        fs.statSync(path.join(modules, match[1]));
      } catch {
        console.log(match[1]);
      }
    }
  ' "$TREE/package-lock.json" "$TREE/node_modules"
}

if [ "${1:-}" = --stale ]; then
  stale=$(missing_links)
  declared=$(declared_missing "$TREE/node_modules")
  behind=$(lockfile_stale)
  [ -n "$behind" ] || behind=$(unlocked_packages | while read -r name; do
    echo "node_modules lacks $name, which package-lock.json locks"
  done)
  if [ -n "$behind" ]; then
    say "$behind"
    exit 1
  fi
  if [ -n "$stale" ]; then
    printf '%s\n' "$stale" | while read -r name; do
      say "the install has $name, which this tree does not link"
    done
  fi
  if [ -n "$declared" ]; then
    printf '%s\n' "$declared" | while read -r name; do
      say "package.json declares $name, which the install does not hold"
    done
  fi
  # An installation of the tree's own is checked for the install patches it lacks, and writes
  # nothing while it is checked. A linked one is the main checkout's to check.
  patches=0
  if own_install && ! (cd "$TREE" && node "$SCRIPTS/patches/apply.js" --check); then
    patches=1
  fi
  if [ -n "$stale$declared" ] || [ "$patches" = 1 ]; then
    exit 1
  fi
  exit 0
fi

if [ "$MAIN" = "$TREE" ]; then
  missing=$(declared_missing "$TREE/node_modules")
  if [ -n "$missing" ]; then
    say "the install lacks packages package.json declares: $(printf '%s' "$missing" | paste -sd' ' -)"
    say "run npm ci in $TREE, then provision again."
    exit 1
  fi
  say "this is the main checkout, nothing to provision."
  exit 0
fi

if ! own_install_current; then
  if [ ! -d "$MAIN/node_modules" ]; then
    say "$MAIN has no install to link, so this tree installs its own."
    say "run npm ci in $MAIN to spare the next tree."
    install_own
  elif ! same_lockfile; then
    say "this tree's lockfile is not the main checkout's, so it installs its own."
    install_own
  elif drift=$(main_install_drift); then
    say "the main checkout's install does not match its lockfile ($drift), so this tree installs its own."
    install_own
  elif own_install; then
    say "this tree's install was made for another lockfile, so it links the main checkout's."
    rm -rf "$TREE/node_modules"
  fi
fi

# An install of the tree's own that lacks a package the tree declares is made
# again from the lockfile, which is where the package comes from. The landing
# step below refuses the tree, naming the package, when the install is still
# short after that.
if own_install && [ -n "$(declared_missing "$TREE/node_modules")" ]; then
  say "this tree's install lacks packages package.json declares, so it installs again: $(declared_missing "$TREE/node_modules" | paste -sd' ' -)"
  install_own
fi

"$SCRIPTS/provision-landing-tree.sh" "$TREE" "$MAIN"

# `postinstall` applies the install patches when an install is made, but an installation kept
# because its lockfile still matches never runs them again, so one made before a patch was added
# lacks it. Applied here to an installation of the tree's own, where every package is its own
# copy to write. A linked installation is left alone: a patch written through its links would
# write the main checkout's packages.
if own_install && ! (cd "$TREE" && node "$SCRIPTS/patches/apply.js" >&2); then
  say "could not apply the install patches to this tree's installation; see the message above."
  exit 1
fi

# The Android project reads this file from the tree's root. It is untracked,
# since it is per account, so a native build in a job tree fails in prebuild
# without the main checkout's copy.
if [ ! -f "$TREE/google-services.json" ] && [ -f "$MAIN/google-services.json" ]; then
  cp "$MAIN/google-services.json" "$TREE/google-services.json"
fi

# `tsc` reads the generated bindings through the declarations this builds and
# never rebuilds them itself, so a tree without them, or with another branch's,
# reports exports missing that its bindings hold. Not fatal: the merge gate
# builds them again.
if [ -f "$TREE/tsconfig.generated.json" ] && [ -x "$TREE/node_modules/.bin/tsc" ]; then
  if ! (cd "$TREE" && node_modules/.bin/tsc -b --force tsconfig.generated.json) >&2; then
    say "could not build the generated bindings' declarations; run npx tsc -b before tsc --noEmit."
  fi
fi

# The typed routes are written when Expo starts and git ignores them, so a tree
# an earlier job used keeps the routes of that job's branch. `tsc` reads that
# file in place of the plain string routes a tree without it has, and rejects
# every route literal the file does not list. The tree writes its own, so the
# `tsc` gate reads the routes of this branch and no other. Not fatal: the type
# check writes them again.
if [ -d "$TREE/src/app" ]; then
  if ! node "$SCRIPTS/generate-typed-routes.cjs" "$TREE" >&2; then
    say "could not write the typed routes; the type check writes them."
  fi
fi

# Not fatal: the bindings check builds what is missing, under the same lock.
if ! "$TREE/modules/veloqrs/scripts/host-library.sh" >/dev/null; then
  say "could not fill the engine library cache; the bindings check will build the engine."
fi
