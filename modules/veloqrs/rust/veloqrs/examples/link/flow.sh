#!/bin/sh
# Pair with Veloq, list recent activities, read one, export it and reconnect,
# with the veloq command and jq. The first run prints a QR code to scan in Veloq,
# Linked devices. It asks for the read right only.
set -eu
export VELOQ_STATE="${VELOQ_STATE:-veloq-pairing.json}"

[ -f "$VELOQ_STATE" ] || veloq pair --scope read --json

recent() {
  page=$(veloq get feed.page '{"limit":5}' --json)
  printf '%s\n' "$page" |
    jq -r '.cards[] | "\(.startDateLocal[0:10])  \(.sportType // "-")  \(.name)"'
}

recent
newest=$(printf '%s\n' "$page" | jq -c '{id: .cards[0].id}')

record=$(veloq get activity.record "$newest" --json)
printf '%s\n' "$record" |
  jq -r '.record | "Read \(.name): moving \(.movingTime | floor) s"'

exported=$(veloq get export.activityGpx "$newest" --json)
if [ "$(printf '%s\n' "$exported" | jq -r .outcome)" = ready ]; then
  name=$(basename "$(printf '%s\n' "$exported" | jq -r .file.filename)")
  printf '%s\n' "$exported" | jq -j .file.content >"$name"
  echo "Exported $name"
else
  echo "Not exported: $(printf '%s\n' "$exported" | jq -r .outcome)"
fi

echo "Reconnected with no new pairing:"
recent
