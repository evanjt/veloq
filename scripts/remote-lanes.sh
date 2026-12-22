#!/bin/sh
# Run the landing gate or the canary on a named host instead of the machine that lands.
#
# Usage: VELOQ_LANES_HOST=buildhost scripts/remote-lanes.sh [land-gate.sh arguments]
#
# The candidate commit is the checked-out HEAD, and the engine submodule's pinned commit is pushed
# beside it, because the pin is not on any remote. Both go to a warm tree on the host over ssh
# (VELOQ_LANES_DIR, default ~/lanes-tree, created on first use), which keeps its cargo and jest
# caches between runs. scripts/land-gate.sh runs there with the same arguments and the VELOQ_*
# variables the gate reads, its log streams back, and this script exits with its status.
#
# When no host is named, or the host cannot be reached or refuses the push before the gate starts,
# the gate runs here and the log says so. Once the gate has started on the host its status is
# final: a failing lane is never re-run locally.
# After a passing gate, commits the gate made on the host (regenerated files, formatting) are
# fetched back and the local worktree is fast-forwarded to them; a host HEAD that does not descend
# from the candidate fails the run.
# VELOQ_LANES_GATE replaces the local gate script, for tests.
set -u
here=$(dirname "$0")
gate=${VELOQ_LANES_GATE:-$here/land-gate.sh}
host=${VELOQ_LANES_HOST:-}
dir=${VELOQ_LANES_DIR:-lanes-tree}
sub=modules/veloqrs/rust/tracematch

local_gate() {
  echo "remote-lanes: $1, running locally" >&2
  exec "$gate" "$@"
}

[ -n "$host" ] || { echo "remote-lanes: no VELOQ_LANES_HOST, running locally" >&2; exec "$gate" "$@"; }

fallback() {
  reason=$1
  shift
  echo "remote-lanes: $host unreachable ($reason), running locally" >&2
  exec "$gate" "$@"
}

commit=$(git rev-parse HEAD) || fallback "no commit" "$@"
pin=$(git ls-tree HEAD "$sub" | awk '{print $3}')

ssh -o BatchMode=yes -o ConnectTimeout=15 "$host" \
  "mkdir -p $dir && cd $dir && { [ -d .git ] || git init -q; } && mkdir -p $sub && { [ -d $sub/.git ] || git -C $sub init -q; }" ||
  fallback "ssh failed" "$@"
git push -q -f "$host:$dir" "$commit:refs/lanes/candidate" || fallback "push failed" "$@"
if [ -n "$pin" ]; then
  git -C "$sub" push -q -f "$host:$dir/$sub" "$pin:refs/lanes/pin" || fallback "pin push failed" "$@"
fi

args=
for a in "$@"; do args="$args '$(printf %s "$a" | sed "s/'/'\\\\''/g")'"; done
# VELOQ_GATE_WEIGHTED is not forwarded: it marks a run already inside the local systemd scope, and the
# host decides its own scope.
envs=
for v in VELOQ_LAND_BASE VELOQ_LAND_PATHS VELOQ_STEP_TIMEOUT VELOQ_JOB_GATE VELOQ_JEST_TIMEOUT VELOQ_PROVISION_TIMEOUT VELOQ_GATE_CPU_WEIGHT VELOQ_GATE_LANES; do
  eval "set_=\${$v+x}"
  [ -n "$set_" ] || continue
  eval "val=\${$v}"
  envs="$envs $v='$(printf %s "$val" | sed "s/'/'\\\\''/g")'"
done

echo "remote-lanes: gate for $commit on $host:$dir" >&2
# The proxy's own install is read by check-oauth-proxy-types.mjs, and the lanes tree has none
# until this installs it. The marker holds the lockfile the install was made from.
remote="cd $dir && git checkout -q -f --detach $commit && { [ -z '$pin' ] || git -C $sub checkout -q -f --detach $pin; } && { [ -d node_modules ] || npm ci --no-audit --no-fund >&2; } && { cmp -s oauth-proxy/package-lock.json oauth-proxy/node_modules/.veloq-lock 2>/dev/null || (cd oauth-proxy && npm ci --no-audit --no-fund >&2 && cp package-lock.json node_modules/.veloq-lock); } && env$envs VELOQ_JEST_CACHE=\$HOME/.jest-cache-lanes scripts/land-gate.sh$args"
ssh -o BatchMode=yes "$host" "$remote"
status=$?
[ "$status" -eq 0 ] || exit "$status"

# The gate commits over the batch (regenerated bindings, formatted files). Those commits sit on
# the host's tree, so bring them back: the host's HEAD must descend from the candidate, and the
# local worktree is fast-forwarded to it.
git fetch -q "$host:$dir" HEAD || { echo "remote-lanes: fetching the host's HEAD failed" >&2; exit 1; }
head=$(git rev-parse FETCH_HEAD) || { echo "remote-lanes: no fetched HEAD" >&2; exit 1; }
[ "$head" != "$commit" ] || exit 0
if ! git merge-base --is-ancestor "$commit" "$head"; then
  echo "remote-lanes: host HEAD $head does not descend from candidate $commit" >&2
  exit 1
fi
echo "remote-lanes: gate commits moved HEAD to $head, fast-forwarding" >&2
git merge -q --ff-only "$head" || { echo "remote-lanes: fast-forward to $head failed" >&2; exit 1; }
exit 0
