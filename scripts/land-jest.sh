#!/bin/sh
# The core Jest suites a landing reaches: the suites that import a
# file changed since VELOQ_MERGE_BASE, directly or through other files, and nothing else. The
# vault project is not selected, so no vault suite runs. Two builds that pass alone can fail a
# test together, and nothing is pushed between publications for CI to say so, so this is where
# the merged tree meets its tests.
# VELOQ_JEST_CONFIG and VELOQ_JEST_PROJECTS (space separated, empty for every project) name the
# config and the projects, for a tree that is not this one.
# `--all` runs every suite of the projects, as the canary does. VELOQ_LAND_PATHS replaces the diff
# against the base.
set -eu
cd "$(git rev-parse --show-toplevel)"
# The tooling project runs when the landing touches a path it tests. `--tooling` selects it whatever
# the paths are, and `--no-tooling` never selects it. The canary's first zone passes `--tooling`
# and each other zone `--no-tooling`, so the tooling suites run once per canary.
tooling=auto
case ${1:-} in
  --tooling) tooling=always; shift ;;
  --no-tooling) tooling=never; shift ;;
esac
base=${VELOQ_MERGE_BASE:-}
if [ -n "${VELOQ_LAND_PATHS:-}" ]; then
  changed=$VELOQ_LAND_PATHS
elif [ -n "$base" ]; then
  changed=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
else
  changed=$(git ls-files)
fi
if [ -n "${VELOQ_JEST_PROJECTS+x}" ]; then
  projects=$VELOQ_JEST_PROJECTS
elif [ "$tooling" = always ] || { [ "$tooling" = auto ] && printf '%s\n' "$changed" | grep -Eq '^(scripts/|config/|\.husky/|\.github/|\.maestro/|package\.json$)'; }; then
  projects='app dom tooling'
else
  projects='app dom'
fi
select=
if [ -n "$projects" ]; then select="--selectProjects $projects"; fi
if [ "${1:-}" = --all ]; then
  # shellcheck disable=SC2086
  exec npx jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --passWithNoTests
fi
files=
for path in $(printf '%s\n' "$changed" | grep -E '\.(js|jsx|ts|tsx|mjs|cjs)$' || true); do
  if [ -f "$path" ]; then files="$files $path"; fi
done
if [ -z "$files" ]; then
  echo "land-jest: no changed source file remains, so no suite is reached"
  exit 0
fi
# shellcheck disable=SC2086
exec npx jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --findRelatedTests --passWithNoTests $files
