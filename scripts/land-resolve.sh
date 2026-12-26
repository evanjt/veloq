#!/bin/sh
# Settles a build's merge that conflicts at a landing, in the landing's own
# tree, so the build lands in this batch instead of going back for a new job.
# The lander runs it with the merge in progress. Exit 0 with every path
# staged keeps the build in the batch, and `scripts/land-gate.sh` then judges
# the merged tree as it judges any other. Anything else leaves the build out
# as a conflict for the lead.
#
# A conflict sent back cost a whole new job and a second wait in the landing
# queue, by which time the base had moved again.
#
# A file that follows from others is settled here first, with no model: a generated file is
# regenerated from the merged sources, a locale JSON takes the union of both sides' keys, the
# migration checksum golden is regenerated, and the engine pin takes the newer commit when one
# holds the other. Only what is left goes to the model.
#
# VELOQ_LAND_ITEM, VELOQ_LAND_BRANCH, VELOQ_LAND_FILES and VELOQ_LAND_BASE
# are set by the lander. VELOQ_RESOLVE_MODEL picks the model.
# VELOQ_REGENERATE and VELOQ_REGENERATE_CHECKSUMS replace the commands that regenerate the
# generated files and the checksum golden.
# VELOQ_PROVISION_TIMEOUT bounds provisioning in seconds, run only before a regenerate step.
# A warm run takes about 8 s, so the default leaves room for a cold engine build.
set -eu
export LANG=en_AU.UTF-8
cd "$(git rev-parse --show-toplevel)"

# shellcheck source=bounded-step.sh
. "$(dirname "$0")/bounded-step.sh"
trap bounded_reap EXIT
trap 'exit 1' HUP INT TERM

# Provisioning builds the engine when the replay changed Rust, minutes per conflict, so only the
# regenerate steps that read the engine pay for it. Ordinary source goes to the model as it is.
provision() {
  status=0
  run_step "${VELOQ_PROVISION_TIMEOUT:-900}" scripts/provision-job-tree.sh >/dev/null || status=$?
  case $status in
    0) ;;
    124 | 137)
      echo "resolve: provisioning the tree timed out after ${VELOQ_PROVISION_TIMEOUT:-900}s" >&2
      exit 1
      ;;
    *)
      echo "resolve: provisioning the tree failed" >&2
      exit 1
      ;;
  esac
}

ENGINE=modules/veloqrs/rust/tracematch
GOLDEN=modules/veloqrs/rust/veloqrs/tests/fixtures/migration_checksums.txt
regenerate=${VELOQ_REGENERATE:-node scripts/regenerate-link-files.mjs}
regenerate_checksums=${VELOQ_REGENERATE_CHECKSUMS:-"cd modules/veloqrs/rust && UPDATE_GOLDEN=1 cargo nextest run -p veloqrs --features synthetic --test migration -E 'test(/migration_checksums::/)'"}
generated_files=
checksum_files=
settled_any=no

# The newer of two engine commits when one holds the other, else nothing.
newer_pin() {
  [ -e "$ENGINE/.git" ] || return 1
  git -C "$ENGINE" merge-base --is-ancestor "$1" "$2" 2>/dev/null && { echo "$2"; return 0; }
  git -C "$ENGINE" merge-base --is-ancestor "$2" "$1" 2>/dev/null && { echo "$1"; return 0; }
  return 1
}

settle_locale() {
  scratch=$(mktemp -d)
  if git show ":1:$1" >"$scratch/base" 2>/dev/null &&
    git show ":2:$1" >"$scratch/ours" 2>/dev/null &&
    git show ":3:$1" >"$scratch/theirs" 2>/dev/null &&
    node scripts/merge-locale-json.mjs "$scratch/base" "$scratch/ours" "$scratch/theirs" 2>/dev/null; then
    cp "$scratch/ours" "$1"
    git add -- "$1"
    settled_any=yes
  fi
  rm -rf "$scratch"
}

settle_pin() {
  ours=$(git ls-files -u -- "$1" | awk '$3 == 2 {print $2}')
  theirs=$(git ls-files -u -- "$1" | awk '$3 == 3 {print $2}')
  [ -n "$ours" ] && [ -n "$theirs" ] || return 0
  if pin=$(newer_pin "$ours" "$theirs"); then
    git update-index --cacheinfo "160000,$pin,$1"
    settled_any=yes
  fi
}

# The regenerated files, one per line, shared with the landing and the merge driver attributes.
generated_list=$(cat "$(dirname "$0")/lib/generated-files.txt")
is_generated() {
  printf '%s\n' "$generated_list" | grep -qxF -- "$1"
}

for file in $(git diff --name-only --diff-filter=U); do
  if is_generated "$file"; then
    git checkout --ours -- "$file"
    generated_files="$generated_files $file"
    settled_any=yes
    continue
  fi
  case $file in
    "$GOLDEN")
      git checkout --ours -- "$file"
      checksum_files="$checksum_files $file"
      settled_any=yes
      ;;
    src/i18n/locales/*.json) settle_locale "$file" ;;
    "$ENGINE") settle_pin "$file" ;;
  esac
done

# Conflicted paths other than the ones regenerated at the end.
unsettled() {
  git diff --name-only --diff-filter=U | grep -vxF -e "$(printf '%s\n' $generated_files $checksum_files | grep . || echo __none__)" || true
}
all_files=$VELOQ_LAND_FILES
remaining=$(unsettled)
if [ -n "$remaining" ]; then VELOQ_LAND_FILES=$remaining; fi

model=${VELOQ_RESOLVE_MODEL:-claude-opus-5-5}
brief="You are finishing a git merge in $(pwd). The build for work item $VELOQ_LAND_ITEM, on branch $VELOQ_LAND_BRANCH, is being merged onto main at $VELOQ_LAND_BASE and conflicts in:
$VELOQ_LAND_FILES

First learn why the two sides meet here: read the work item behind this build and behind each commit main gained in these files since the branch's merge base. Resolve every conflicted file so that both sides' changes survive and each item's intent still holds: read each side's commits (git log -p $VELOQ_LAND_BASE..$VELOQ_LAND_BRANCH -- <file>, and the commits main gained since the branch's merge base) to learn what each change meant. Where both sides add to a list, keep both entries. Where both sides renumber the same thing (a schema version, a migration number), take the next free number and renumber the branch's side. Then git add each resolved file.

Leave a tree that builds. After resolving, check the code you touched: cargo check -p veloqrs --features synthetic (from modules/veloqrs/rust) when a Rust file conflicted, npx tsc --noEmit -p . when a TypeScript file did. Fix what the merge broke, in the conflicted files or in a call site the other side renamed.

Rules: do not commit, do not run git merge --abort, git reset, git checkout or git stash, and change no file the merge did not conflict in unless a check you ran needs it. If you cannot tell what one side meant, stop and leave that file unstaged. Read AGENTS.md files only for the directories you touch."

# The model is skipped only when this script settled a file and nothing is left.
if [ -n "$remaining" ] || [ "$settled_any" = no ]; then
  brief="$brief

These files follow from others and are regenerated after you finish, so leave them alone: $(printf '%s ' $generated_files $checksum_files)"
  run_step 20m claude -p "$brief" --model "$model" --effort high --dangerously-skip-permissions || exit $?
fi

if [ -n "$(unsettled)" ]; then
  echo "resolve: paths are still unmerged"
  exit 1
fi
if [ -n "$generated_files$checksum_files" ]; then
  provision
fi
if [ -n "$generated_files" ]; then
  run_step 10m sh -c "$regenerate" || { echo "resolve: regenerating the generated files failed"; exit 1; }
  # shellcheck disable=SC2086
  git add -- $generated_files
fi
if [ -n "$checksum_files" ]; then
  run_step 10m sh -c "$regenerate_checksums" || { echo "resolve: regenerating the migration checksums failed"; exit 1; }
  # shellcheck disable=SC2086
  git add -- $checksum_files
fi

if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
  echo "resolve: paths are still unmerged"
  exit 1
fi
newline='
'
IFS=$newline
for file in $all_files; do
  [ -f "$file" ] || continue
  if grep -Eq '^(<<<<<<<|>>>>>>>)( |$)' "$file"; then
    echo "resolve: $file still holds conflict markers"
    exit 1
  fi
done
