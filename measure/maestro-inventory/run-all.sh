#!/bin/sh
# Run every tagged test flow once, in one Maestro session, with a JUnit report
# that times each flow. Tier0 and tier1 go first, then tier2, tier3, and last
# the flows no runner selects, so a run cut short still holds the gate's flows.
#
#   measure/maestro-inventory/run-all.sh REPORT.xml DEBUG_DIR
#
# Runs through scripts/with-maestro.sh, which takes the device and host locks
# and passes APP_ID. Export ANDROID_SERIAL first.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
report=$1
debug=$2
cd "$root"

flows=$(node -e '
const fs = require("fs");
// The header is parsed as YAML: a comment line inside the tags block must not end it.
const yaml = require("js-yaml");
const tags = (src) => {
  const head = yaml.load(src.split(/^---\s*$/m)[0]) ?? {};
  return Array.isArray(head.tags) ? head.tags : [];
};
const files = fs.readdirSync(".maestro").filter((f) => f.endsWith(".yaml") && f !== "config.yaml").sort();
const rank = (t) => t.includes("tier0") || t.includes("tier1") ? 0 : t.includes("tier2") ? 1 : t.includes("tier3") ? 2 : 3;
const unselected = new Set(["largest-text-size.yaml", "debug-regenerate-notification.yaml", "backup-import-recovery-key.yaml"]);
const picked = files
  .map((f) => ({ f, t: tags(fs.readFileSync(".maestro/" + f, "utf8")) }))
  .filter(({ f, t }) => t.some((x) => /^tier[0-3]$/.test(x)) || unselected.has(f))
  .sort((a, b) => rank(a.t) - rank(b.t) || a.f.localeCompare(b.f));
console.log(picked.map(({ f }) => ".maestro/" + f).join("\n"));
')

# shellcheck disable=SC2086
exec ./scripts/with-maestro.sh test $flows --format junit --output "$report" --debug-output "$debug" --no-ansi
