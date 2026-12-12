#!/bin/sh
# The one type check: writes the typed routes, then runs `tsc` with the given arguments, or
# `tsc -b` with none. `tsc` reads `.expo/types/router.d.ts`, which git ignores, so a check that
# does not write it first sees every route as a plain string.
set -eu
cd "$(dirname "$0")/.."
node scripts/generate-typed-routes.cjs
if [ "$#" -eq 0 ]; then set -- -b; fi
exec npx tsc "$@"
