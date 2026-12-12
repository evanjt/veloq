#!/bin/sh
# The commit gates, named once. `--staged` is the pre-commit hook: lint and the
# format check read the staged paths out of the index. `--tree` is `just check`:
# lint and the format check read the working tree. Both type-check through
# scripts/typecheck.sh, which runs `tsc -b`, since `tsc --noEmit` reads the
# generated declarations as they were last built.
#
# `VELOQ_SKIP_GATES` is read by scripts/run-gates.sh, which runs the gates.
set -eu
cd "$(dirname "$0")/.."

case "${1:-}" in
  --staged)
    audit="./scripts/check-merge-format.sh && node scripts/run-guards.mjs --set commit"
    lint="./scripts/check-staged-lint.sh"
    ;;
  --tree)
    audit="npm run format:check && node scripts/run-guards.mjs --set commit"
    lint="npm run lint"
    ;;
  *)
    echo "usage: commit-gates.sh --staged | --tree" >&2
    exit 2
    ;;
esac

exec ./scripts/run-gates.sh \
  "audit:$audit" \
  "tsc:./scripts/typecheck.sh" \
  "lint:$lint" \
  "test:npm run test:changed" \
  "rustfmt:npm run check:rust-fmt" \
  "rusttests:npm run check:rust-tests"
