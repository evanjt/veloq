#!/usr/bin/env bash
# Measures the activity list request the window sync sends, for a set of
# spans ending today: rows, body bytes, gzip bytes on the wire, time to the
# first byte and total time. Takes each span twice.
#
#   scripts/measure-activity-list.sh <env file> [years ...]
#
# The env file holds EXPO_PUBLIC_API_KEY and EXPO_PUBLIC_ATHLETE_ID. Neither
# is printed.
set -euo pipefail

env_file=${1:?usage: measure-activity-list.sh <env file> [years ...]}
shift
[ $# -gt 0 ] || set -- 1 5 10 20

set -a
# shellcheck disable=SC1090
. "$env_file"
set +a

root=$(cd "$(dirname "$0")/.." && pwd)
wire="$root/modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs"
base=$(sed -n 's/^pub const ACTIVITY_FIELDS: &str = "\(.*\)";$/\1/p' "$wire")
extra=$(awk '/^pub const ACTIVITY_STATS_EXTRA/{f=1} f{print} f&&/";$/{exit}' "$wire" \
  | tr -d '\n' | sed 's/.*= "//; s/";$//; s/\\ *//g')
fields="$base,$extra"

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
newest=$(date +%F)

printf '%-6s %-4s %6s %12s %12s %8s %8s\n' years run rows body_bytes gzip_bytes ttfb_s total_s
for years in "$@"; do
  oldest=$(date -d "$newest - $years years" +%F)
  for run in 1 2; do
    timing=$(curl -sS -o "$out/body.gz" \
      -u "API_KEY:$EXPO_PUBLIC_API_KEY" -H 'Accept-Encoding: gzip' \
      -w '%{http_code} %{size_download} %{time_starttransfer} %{time_total}' \
      --get "https://intervals.icu/api/v1/athlete/$EXPO_PUBLIC_ATHLETE_ID/activities" \
      --data-urlencode "oldest=$oldest" --data-urlencode "newest=$newest" \
      --data-urlencode "fields=$fields")
    read -r code gz ttfb total <<<"$timing"
    if [ "$code" != 200 ]; then
      echo "$years years: HTTP $code" >&2
      exit 1
    fi
    if gzip -t "$out/body.gz" 2>/dev/null; then
      gzip -dc "$out/body.gz" > "$out/body.json"
    else
      cp "$out/body.gz" "$out/body.json"
    fi
    rows=$(python3 -I -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$out/body.json")
    printf '%-6s %-4s %6s %12s %12s %8s %8s\n' \
      "$years" "$run" "$rows" "$(wc -c < "$out/body.json")" "$gz" "$ttfb" "$total"
  done
done
