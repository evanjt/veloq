#!/bin/sh
# The number of suites `--findRelatedTests` selects for each source named, app and dom projects.
# Usage: measure/barrel-cycle/related.sh FILE...
for f in "$@"; do
  n=$(npx jest --config config/jest.config.js --selectProjects app dom --listTests --findRelatedTests "$f" 2>/dev/null | grep -c '\.test\.')
  echo "$n $f"
done
