#!/bin/sh
# Compile the engine for an Apple target on the Mac, the one machine that has the SDK.
#
#   scripts/check-apple-target.sh
#
# Exit 0: compiled. Exit 1: the compile failed. Exit 3: not judged, because the Mac could not be
# reached or the tree could not be sent. Not judged is never a pass, so the daily run and a
# squash must read the exit code and say so. The landing gate does not run this.
#
# VELOQ_APPLE_HOST names the ssh host, which the caller sets; VELOQ_APPLE_TARGET the cargo target.
set -u

host=${VELOQ_APPLE_HOST:-}
target=${VELOQ_APPLE_TARGET:-aarch64-apple-darwin}
remote=veloq-apple-check
ssh_opts="-o BatchMode=yes -o ConnectTimeout=20"

cd "$(dirname "$0")/.." || exit 3

not_judged() {
  echo "apple-target: NOT JUDGED, $1" >&2
  exit 3
}

[ -n "$host" ] || not_judged "VELOQ_APPLE_HOST is unset"

# shellcheck disable=SC2086
ssh $ssh_opts "$host" true >/dev/null 2>&1 || not_judged "$host is unreachable"

# shellcheck disable=SC2086
rsync -a --delete --exclude target --exclude .git -e "ssh $ssh_opts" \
  modules/veloqrs/rust/ "$host:$remote/" >/dev/null 2>&1 ||
  not_judged "the engine tree could not be sent to $host"

# shellcheck disable=SC2086
if ssh $ssh_opts "$host" "export PATH=\"\$HOME/.cargo/bin:/opt/homebrew/bin:\$PATH\"
  cd $remote && cargo check -p veloqrs --target $target"; then
  echo "apple-target: passed for $target"
else
  status=$?
  [ "$status" -eq 255 ] && not_judged "the connection to $host dropped during the check"
  echo "apple-target: FAILED for $target" >&2
  exit 1
fi
