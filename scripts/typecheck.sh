#!/bin/sh
# The one type check: writes the typed routes, then runs `tsc` with the given arguments, or
# `tsc -b` with none, after rebuilding the generated declarations. `tsc` reads
# `.expo/types/router.d.ts`, which git ignores, so a check that does not write it first sees every
# route as a plain string.
set -eu
cd "$(dirname "$0")/.."
node scripts/generate-typed-routes.cjs
if [ "$#" -eq 0 ]; then
  # `tsc -b` judges the generated declarations by file timestamps, and `.tsbuild/` is git-ignored,
  # so an output dated after its source but built from older bindings passes without the root
  # project being checked against the current ones. Rebuild it from content every run.
  npx tsc -b tsconfig.generated.json --force
  set -- -b
fi
exec npx tsc "$@"
