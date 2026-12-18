#!/bin/sh
# The paths Prettier judges: the one list. `npm run format`, `npm run format:check`,
# the landing format check and the landing format commit all read it, so none of
# them can judge a different set of files.
#
# Reads one path per line on stdin and writes the ones in scope, one per line.
# The paths are git's, so the git that produces them runs with core.quotePath=off.
#
# Generated module bindings are out of scope: the generator writes them, and
# formatting them would make a regeneration differ from the committed file.
set -e

while IFS= read -r path || [ -n "$path" ]; do
  case $path in
    modules/veloqrs/src/generated/*) continue ;;
    src/*.ts | src/*.tsx | scripts/*.mjs | scripts/*.cjs | scripts/*.js | scripts/*.ts) ;;
    modules/veloqrs/src/*.ts | web/*.ts | web/*.tsx | oauth-proxy/src/*.ts) ;;
    site/*.mjs | site/src/*.ts) ;;
    config/*.js | src/plugins/*.js | app.json) ;;
    */*) continue ;;
    *.config.js) ;;
    *) continue ;;
  esac
  printf '%s\n' "$path"
done
