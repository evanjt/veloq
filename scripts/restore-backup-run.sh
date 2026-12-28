#!/bin/sh
# Back up a library with its activities to a local WebDAV server, clear the app's data and restore
# from that server on the same emulator, the way an athlete on a new phone does. The flows are
# .maestro/restore-backup-start.yaml, restore-backup-seal.yaml and restore-backup-restore.yaml;
# this script shares the rides in between the first two, holds the server and carries the recovery
# key from the second to the third.
#
# Usage: scripts/restore-backup-run.sh [package]
# ANDROID_SERIAL: the emulator, as `scripts/boot-emulator.sh` prints it. Unset, the AVD named by
#   VELOQ_SMOKE_AVD (Pixel_5_API_35 by default) is booted.
# VELOQ_RESTORE_RIDES: how many rides are shared in, 3 by default.
#
# The server is `rclone serve webdav` on the host's loopback, reached from the emulator through
# `adb reverse`, so no address of a network is written down. The debug build must already be
# installed on an emulator: a PIN is set for the run and cleared on any exit, since the recovery key
# shows only behind a screen lock. A phone is refused. The exit is 0 when the restore stored every ride.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."
pkg=${1:-$(APP_VARIANT=dev node scripts/lib/app-identity.js appId)}
rides=${VELOQ_RESTORE_RIDES:-3}

command -v rclone >/dev/null 2>&1 || {
  echo "restore-backup-run: rclone is needed for the WebDAV server and is not installed" >&2
  exit 1
}

if [ -z "${ANDROID_SERIAL:-}" ]; then
  ANDROID_SERIAL=$(scripts/boot-emulator.sh "${VELOQ_SMOKE_AVD:-Pixel_5_API_35}") || {
    echo "restore-backup-run: no emulator could be booted" >&2
    exit 1
  }
  export ANDROID_SERIAL
fi

# One thing at a time against one handset: the install and the launch kill whatever another
# session is measuring on it.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$PWD/scripts/with-device-lock.sh" "$PWD/scripts/restore-backup-run.sh" "$@"
fi

work=$(mktemp -d)
server=
port=
cleanup() {
  [ -n "$server" ] && kill "$server" 2>/dev/null || true
  [ -n "$port" ] && adb reverse --remove "tcp:$port" >/dev/null 2>&1 || true
  veloq_pin_clear
  rm -rf "$work"
}
. scripts/lib/device-pin.sh
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

veloq_pin_set "$ANDROID_SERIAL"

port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
user=veloq
pass=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
mkdir "$work/dav"
rclone serve webdav "$work/dav" --addr "127.0.0.1:$port" --user "$user" --pass "$pass" \
  >"$work/rclone.log" 2>&1 &
server=$!
adb reverse "tcp:$port" "tcp:$port" >/dev/null
url="http://127.0.0.1:$port"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  curl -s -o /dev/null -u "$user:$pass" "$url/" && break
  sleep 1
done

# One ride in a GPX file, offered through the media store and sent with the share intent the app's
# manifest accepts. Each ride starts on its own day, so none is the same activity as another.
share_ride() {
  n=$1
  file=veloq-restore-ride-$n.gpx
  day=$(printf '2026-03-%02d' "$((n + 1))")
  {
    printf '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="restore-backup-run" xmlns="http://www.topografix.com/GPX/1/1">\n'
    printf '<trk><name>Restore ride %s</name><trkseg>\n' "$n"
    awk -v day="$day" 'BEGIN { for (i = 0; i < 60; i++) printf "<trkpt lat=\"%.6f\" lon=\"%.6f\"><ele>%d</ele><time>%sT08:%02d:%02dZ</time></trkpt>\n", 47.2915 + i * 0.0003, 8.5417 + i * 0.0002, 400 + i % 7, day, int(i / 6), (i % 6) * 10 }'
    printf '</trkseg></trk>\n</gpx>\n'
  } >"$work/$file"
  adb push "$work/$file" "/sdcard/Download/$file" >/dev/null
  adb shell "am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/$file" >/dev/null
  id=
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    id=$(adb shell "content query --uri content://media/external/file --projection _id:_display_name --where \"_display_name='$file'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -n 1)
    [ -n "$id" ] && break
    sleep 1
  done
  [ -n "$id" ] || {
    echo "restore-backup-run: the media store never listed $file" >&2
    exit 1
  }
  # The read grant covers the intent's data, and an EXTRA_STREAM sent from the shell carries none.
  adb shell am start -W -n "$pkg/.MainActivity" -a android.intent.action.SEND \
    -d "content://media/external/file/$id" -t application/gpx+xml \
    --eu android.intent.extra.STREAM "content://media/external/file/$id" --grant-read-uri-permission >/dev/null
  sleep 8
}

mkdir -p screenshots
flow() {
  name=$1
  shift
  scripts/with-maestro.sh test --debug-output "$work/debug-$name" -e "APP_ID=$pkg" -e "PIN=$VELOQ_PIN" "$@" \
    ".maestro/$name.yaml" >"$work/$name.log" 2>&1 || {
    cat "$work/$name.log" >&2
    echo "restore-backup-run: $name failed" >&2
    exit 1
  }
}

flow restore-backup-start

n=1
while [ "$n" -le "$rides" ]; do
  share_ride "$n"
  n=$((n + 1))
done

flow restore-backup-seal -e "WEBDAV_URL=$url" -e "WEBDAV_USER=$user" -e "WEBDAV_PASS=$pass"
# Maestro logs the line that prints the key as well as the key, so only the key's own shape is read.
# Its last group can be short.
key=$(grep -rhE 'recovery key ' "$work/debug-restore-backup-seal" "$work/restore-backup-seal.log" | tr -d '\r' |
  sed -nE 's/.*recovery key ([0-9A-Z]{4}( [0-9A-Z]{4})+( [0-9A-Z]{1,3})?).*/\1/p' | tail -n 1)
[ -n "$key" ] || {
  echo "restore-backup-run: the seal flow logged no recovery key" >&2
  exit 1
}
[ -n "$(ls "$work/dav")" ] || {
  echo "restore-backup-run: the server holds no backup after the seal flow" >&2
  exit 1
}

# A new phone: the app's data goes, the server and the key stay.
adb shell am force-stop "$pkg"
adb shell pm clear "$pkg" >/dev/null
adb shell rm -f /sdcard/Download/veloq-restore-ride-*.gpx

flow restore-backup-restore -e "WEBDAV_URL=$url" -e "WEBDAV_USER=$user" -e "WEBDAV_PASS=$pass" \
  -e "RECOVERY_KEY=$key" -e "RIDES=$rides"
echo "restore-backup-run: $rides rides came back from the sealed backup"
