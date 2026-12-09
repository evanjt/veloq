#!/bin/sh
# The core Jest suites a landing reaches. The gate runs it as a lane: the suites that import a
# file changed since VELOQ_MERGE_BASE, directly or through other files, and nothing else. The
# vault project is not selected, so no vault suite runs. Two builds that pass alone can fail a
# test together, and nothing is pushed between publications for CI to say so, so this is where
# the merged tree meets its tests.
# VELOQ_JEST_CONFIG and VELOQ_JEST_PROJECTS (space separated, empty for every project) name the
# config and the projects, for a tree that is not this one.
# `--all` runs every suite of the projects, for a gate inside a job. VELOQ_LAND_PATHS, set by the
# gate from the paths a build changed, replaces the diff against the base.
set -eu
cd "$(git rev-parse --show-toplevel)"
projects=${VELOQ_JEST_PROJECTS-app dom tooling}
select=
if [ -n "$projects" ]; then select="--selectProjects $projects"; fi
if [ "${1:-}" = --all ]; then
  # shellcheck disable=SC2086
  exec npx jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --passWithNoTests
fi
base=${VELOQ_MERGE_BASE:-}
if [ -n "${VELOQ_LAND_PATHS:-}" ]; then
  changed=$VELOQ_LAND_PATHS
elif [ -n "$base" ]; then
  changed=$( (git diff --name-only "$base"; git ls-files --others --exclude-standard) | sort -u)
else
  changed=$(git ls-files)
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
