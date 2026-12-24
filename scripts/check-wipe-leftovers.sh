#!/bin/sh
# Pull what the debug build still holds after Delete library, and judge it against
# scripts/wipe-leftover-allowlist.json. Run it after the seeded athlete has been wiped and the
# app stopped. The seeding is done by the caller, which names the markers it planted.
#
# Usage: VELOQ_WIPE_MARKERS="name
# 51.5007" scripts/check-wipe-leftovers.sh [package]
# ANDROID_SERIAL: the emulator, as `scripts/boot-emulator.sh` prints it.
#
# `run-as` reads private storage only, so the shared Documents/Veloq folder and the app's
# external files folder are read with plain `adb`. A release build refuses `run-as`, so this is a
# debug build check.
export LANG=en_AU.UTF-8
set -eu

cd "$(dirname "$0")/.."

# One thing at a time against one handset: the install and the launch kill whatever another
# session is measuring on it.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$PWD/scripts/with-device-lock.sh" "$PWD/scripts/check-wipe-leftovers.sh" "$@"
fi
pkg=${1:-$(APP_VARIANT=dev node scripts/lib/app-identity.js appId)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mirror=$work/mirror
mkdir -p "$mirror"

adb shell run-as "$pkg" true >/dev/null 2>&1 || {
  echo "check-wipe-leftovers: run-as is refused for $pkg, so this is not a debug build" >&2
  exit 2
}

# Private storage: every file under the app's data directory.
adb shell run-as "$pkg" find . -type f | tr -d '\r' | sed 's|^\./||' | while IFS= read -r f; do
  mkdir -p "$mirror/$(dirname "$f")"
  adb exec-out run-as "$pkg" cat "$f" >"$mirror/$f"
done

# Shared storage the app writes to: the backup folder and the external files folder.
for dir in /sdcard/Documents/Veloq "/sdcard/Android/data/$pkg/files"; do
  adb shell "[ -d '$dir' ] && find '$dir' -type f" 2>/dev/null | tr -d '\r' | while IFS= read -r f; do
    rel="shared${f#/sdcard}"
    mkdir -p "$mirror/$(dirname "$rel")"
    adb pull "$f" "$mirror/$rel" >/dev/null
  done
done

# Settings table rows and preference keys.
keys=$work/keys.txt
: >"$keys"
if [ -f "$mirror/files/routes.db" ]; then
  python3 -I - "$mirror/files/routes.db" >>"$keys" <<'PY'
import sqlite3, sys
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
for (key,) in con.execute("SELECT key FROM settings"):
    print(key)
PY
fi
# A saved recording is kept by decision, and the confirm names it, so its rows leave the pulled
# copy before the marker search: a marker anywhere else in the database still fails the run.
if [ -f "$mirror/files/routes.db" ]; then
  python3 -I - "$mirror/files/routes.db" <<'PY'
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
con.execute("PRAGMA secure_delete = ON")
con.execute("DELETE FROM recordings")
con.commit()
con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
con.execute("VACUUM")
con.close()
PY
fi
# The key-value store: the keys of its one table, under a prefix of their own.
for store in "$mirror"/databases/RKStorage; do
  [ -f "$store" ] || continue
  python3 -I - "$store" >>"$keys" <<'PY'
import sqlite3, sys
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
for (key,) in con.execute("SELECT key FROM catalystLocalStorage"):
    print("RKStorage:" + key)
PY
done
for prefs in "$mirror"/shared_prefs/*.xml; do
  [ -f "$prefs" ] || continue
  sed -n 's/.*<[a-z]* name="\([^"]*\)".*/\1/p' "$prefs" | sed "s|^|$(basename "$prefs" .xml):|" >>"$keys"
done

node scripts/check-wipe-leftovers.mjs --mirror "$mirror" --keys "$keys"
