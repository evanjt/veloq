#!/usr/bin/env sh
# Run the debug regenerate-notification flow on one handset:
#
#   ANDROID_SERIAL=<serial> ACTIVITY_ID=<demo id> NOTIFICATION_TEXT='<engine body>' \
#     scripts/debug-regenerate-notification.sh
#
# NOTIFICATION_TEXT is the body the engine gives that activity, matched as a regex, so
# a body with regex characters needs escaping. Notifications must be allowed for the
# app on the handset, which the flow cannot grant.

set -eu

here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."

: "${ACTIVITY_ID:?ACTIVITY_ID names a demo activity}"
: "${NOTIFICATION_TEXT:?NOTIFICATION_TEXT is the body the engine gives for that activity}"

. "$here/lib/maestro-app-id.sh"
app_id=$(veloq_maestro_app_id "$here") || exit 1

exec "$here/with-maestro.sh" test .maestro/debug-regenerate-notification.yaml \
  -e "APP_ID=$app_id" \
  -e "ACTIVITY_ID=$ACTIVITY_ID" \
  -e "NOTIFICATION_TEXT=$NOTIFICATION_TEXT" \
  --no-ansi
