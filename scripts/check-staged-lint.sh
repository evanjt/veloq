#!/bin/sh
# ESLint over the files a commit stages, read from the index. `npm run lint` covers
# the whole working tree, so one finding on main blocked unrelated commits.
set -e

repo=${VELOQ_STAGED_LINT_REPO:-$(git rev-parse --show-toplevel)}

staged=$(git -c core.quotePath=off diff --cached --name-only --diff-filter=ACMR)
[ -n "$staged" ] || exit 0

# The whole index, not the staged paths alone: the config and any plugin it loads
# are read from the copy, and `import/*` resolves across files. About 0.13 s.
git_dir=$(git rev-parse --absolute-git-dir)
copy=$(mktemp -d "$git_dir/veloq-staged-lint.XXXXXX")
trap 'rm -rf "$copy"' EXIT

git checkout-index -a --prefix="$copy/"
ln -s "$repo/node_modules" "$copy/node_modules"

cd "$copy"
printf '%s\n' "$staged" | tr '\n' '\0' | xargs -0 "$repo/node_modules/.bin/eslint" \
  --no-warn-ignored --max-warnings 0
