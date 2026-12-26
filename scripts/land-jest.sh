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
# VELOQ_RERUN_FLAKY=1, set by the canary and the nightly run only, reruns a failed file once, alone
# (scripts/rerun-flaky-jest.mjs). The gate never sets it, so a failure there stays a failure.
# `--local-time` runs only the core suites that reach a local-date API, as scripts/lib/local-time-suites.mjs
# reads them from the import graph. The canary passes it to every zone after the first, which ran
# everything, since a suite that reaches no local time gives the same result in any zone.
# `--locale` runs only the locale suites under src/__tests__/i18n/. The gate plans it when a locale
# bundle changed, since a key added to one bundle without its translations fails those suites and no
# source file imports the JSON a landing changes.
set -eu
cd "$(git rev-parse --show-toplevel)"
# The Jest command, unquoted where it runs: plain, or wrapped to rerun a failed file once.
if [ "${VELOQ_RERUN_FLAKY:-}" = 1 ]; then
  jest='node scripts/rerun-flaky-jest.mjs --'
else
  jest='npx jest'
fi
# The tooling project runs when the landing touches a path it tests. `--tooling` selects it whatever
# the paths are, and `--no-tooling` never selects it. The canary's first zone passes `--tooling`
# and each other zone `--no-tooling`, so the tooling suites run once per canary.
tooling=auto
locale=
local_time=
contracts=
while [ $# -gt 0 ]; do
  case $1 in
    --tooling) tooling=always ;;
    --no-tooling) tooling=never ;;
    --locale) locale=yes ;;
    --local-time) local_time=yes ;;
    --contracts) contracts=yes ;;
    *) break ;;
  esac
  shift
done
# `--contracts` runs the suites that read native, web and config files as text. No import reaches
# those files, so the changed-file selection below never picks them.
if [ -n "$contracts" ]; then
  exec $jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" --selectProjects app tooling \
    --passWithNoTests --runTestsByPath src/__tests__/contracts/nativeContracts.test.ts \
    src/__tests__/bindings/ffiBindingValidation.test.ts src/__tests__/scripts/linkSchemaUnits.test.ts src/__tests__/scripts/docsTranslations.test.ts
fi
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
  # VELOQ_JEST_TIMINGS names a file for the per-file results, which the canary's time budget reads.
  json=
  if [ -n "${VELOQ_JEST_TIMINGS:-}" ]; then json="--json --outputFile=$VELOQ_JEST_TIMINGS"; fi
  # shellcheck disable=SC2086
  exec $jest $json --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --passWithNoTests
fi
if [ -n "$local_time" ]; then
  local_files=$(node scripts/lib/local-time-suites.mjs .)
  if [ -z "$local_files" ]; then
    echo "land-jest: no core suite reaches local time"
    exit 0
  fi
  # shellcheck disable=SC2086
  exec $jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --passWithNoTests $local_files
fi
if [ -n "$locale" ]; then
  # A vault suite is left to `npm run test:vault`, as the core projects leave it.
  locale_files=
  for path in src/__tests__/i18n/*.test.*; do
    case $path in *.vault.test.*) continue ;; esac
    if [ -f "$path" ]; then locale_files="$locale_files $path"; fi
  done
  # shellcheck disable=SC2086
  exec $jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --passWithNoTests $locale_files
fi
files=
for path in $(printf '%s\n' "$changed" | grep -E '\.(js|jsx|ts|tsx|mjs|cjs)$|^(src|modules)/.*\.json$' || true); do
  if [ -f "$path" ]; then files="$files $path"; fi
done
if [ -z "$files" ]; then
  echo "land-jest: no changed source file remains, so no suite is reached"
  exit 0
fi
# shellcheck disable=SC2086
suites=$(node scripts/related-suites.mjs --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" --projects "$projects" $files)
if [ -z "$suites" ]; then
  echo "land-jest: no suite reaches the changed files"
  exit 0
fi
# shellcheck disable=SC2086
exec $jest --config "${VELOQ_JEST_CONFIG:-config/jest.config.js}" $select --passWithNoTests --runTestsByPath $suites
