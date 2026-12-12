# Sourced by land-branch.sh. Needs LANDING (the landing tree) and TARGET set.
#
# Two branches that each add a link method change the same lines of the method
# table, the page schema and the bindings, and git keeps one side of each (the
# `regenerated` driver), so the merged files can lack a method the merged Rust
# sources export without differing from the base at all. The generated files
# are therefore regenerated over every merged tree, and any change becomes a
# commit on the candidate. A generator that fails stops the landing: the
# freshness guards would only say the files are stale.
# One path per line in scripts/lib/generated-files.txt, which land-resolve.sh and land-gate.sh
# read too and which .gitattributes must mark `merge=regenerated` (check-generated-files.mjs).
GENERATED_LINK_FILES=()
while IFS= read -r generated_path; do
  [ -n "$generated_path" ] && GENERATED_LINK_FILES+=("$generated_path")
done <"$(dirname "${BASH_SOURCE[0]}")/generated-files.txt"
regenerate_link_files() {
  [ -e "$LANDING/scripts/regenerate-link-files.mjs" ] || return 0
  if ! (cd "$LANDING" && node scripts/regenerate-link-files.mjs); then
    echo "land-branch: regenerating the link files failed, so no gate ran and $TARGET was not moved." >&2
    exit 1
  fi
  # One listed file that is absent makes git stage nothing, so the diff below would
  # read as clean and the stale files would land without a word.
  if ! git -C "$LANDING" add -- "${GENERATED_LINK_FILES[@]}"; then
    echo "land-branch: a generated link file is missing, so no gate ran and $TARGET was not moved." >&2
    exit 1
  fi
  git -C "$LANDING" diff --cached --quiet && return 0
  git -C "$LANDING" -c core.hooksPath=/dev/null commit -q -m "Regenerate the link files over the merged method table"
  echo "land-branch: the generated link files were stale, regenerated at $(git -C "$LANDING" rev-parse --short HEAD)"
}
