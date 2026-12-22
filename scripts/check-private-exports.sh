#!/usr/bin/env bash
# Runs `veloq import --dry-run` over each export the athlete keeps outside the repository, so the
# importer is checked against real exports without any of them entering a test, a fixture or git.
#
# VELOQ_PRIVATE_EXPORTS holds the paths, separated by colons. Each report is counts only, and no
# file name is printed, since an export's names carry the account. Unset or empty, nothing runs
# and the script exits 0. It is run by hand and by no test.
#
# Usage: VELOQ_PRIVATE_EXPORTS=/path/one.zip:/path/two.zip scripts/check-private-exports.sh

set -euo pipefail

exports="${VELOQ_PRIVATE_EXPORTS:-}"
[ -n "$exports" ] || exit 0

root="$(cd "$(dirname "$0")/.." && pwd)"
manifest="$root/modules/veloqrs/rust/Cargo.toml"

IFS=: read -r -a paths <<<"$exports"
status=0
number=0
for path in "${paths[@]}"; do
  [ -n "$path" ] || continue
  number=$((number + 1))
  echo "Export $number"
  cargo run --quiet --manifest-path "$manifest" -p veloq-cli --bin veloq -- import --dry-run "$path" || status=1
done
exit "$status"
