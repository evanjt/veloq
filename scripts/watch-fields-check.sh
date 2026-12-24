#!/bin/sh
# Judges the watch code with the Connect IQ SDK: compiles the Garmin lift data field's release build
# for fenix7pro, then runs its unit tests there. The SDK and the signing key are on some machines
# only, so without them the check passes and says the watch code was not judged, unless --require
# is given, which fails instead. A release build that does not compile, or a failed test, fails the
# check. The release build is compiled because a test build has the test helpers and a release
# build does not.
#
# Usage: scripts/watch-fields-check.sh [--require]
set -u
here=$(cd "$(dirname "$0")" && pwd)
field="$here/../watch/garmin/field.sh"

require=
[ "${1:-}" = --require ] && require=yes

sdk=$(cat "$HOME/.Garmin/ConnectIQ/current-sdk.cfg" 2>/dev/null || true)
key=${GARMIN_DEVELOPER_KEY:-$HOME/.Garmin/developer_key.der}
if [ -z "$sdk" ] || [ ! -x "${sdk%/}/bin/monkeyc" ] || [ ! -f "$key" ]; then
  echo "watch-fields: no Connect IQ SDK or signing key on this machine, so the watch code was not judged"
  [ -z "$require" ]
  exit $?
fi

status=0
if ! bash "$field" release fenix7pro; then
  echo "watch-fields: the lift field's release build for fenix7pro does not compile"
  status=1
fi
if ! bash "$field" test fenix7pro; then
  echo "watch-fields: the lift field's tests failed"
  status=1
fi
exit "$status"
