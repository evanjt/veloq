#!/usr/bin/env bash
# Measure the background Garmin check for a week, on an emulator of its own.
#
#   scripts/measure-garmin-background.sh start [--again]
#   scripts/measure-garmin-background.sh status
#   scripts/measure-garmin-background.sh report
#   scripts/measure-garmin-background.sh stop
#
# The check may leave the experimental switch only after a week's measurement
# of how often it runs, what Garmin refuses and what it costs. A job lasts four
# hours and the shared emulator is reinstalled on every device pass, so the
# week runs on its own image, started here, with a collector that outlives the
# job and the worktree it was started from.
#
# `start` makes the image from the shared one's system image, boots it through
# the boot script (a dedicated, writable instance on its own port pair),
# installs a debug build of HEAD, signs in with the Garmin key alone, turns on ride alerts and the
# experimental switch, leaves the app and never opens it again, then starts the
# collector. It refuses while a run is alive. A `start` that failed part way is
# run again and takes up where it stopped.
#
# The key is read from GARMIN_API_KEY, else from `.env` beside the worktrees,
# and is typed with tracing off, through the device's stdin, so it is on no
# command line of this host. The key sheet is read once, with its field empty,
# for where to tap. No screenshot, UI dump or Maestro run is made once the key
# is typed.
#
# The two switches are written as database rows with the app not running. An
# app that syncs never reaches the idle state a screen read waits for, and
# opening it to flip a switch would run a pull the check's figures must not
# carry. The row is the one the switch writes, and the worker reads it as it
# reads the app's own write.
#
# WorkManager refuses to run a periodic job before its period has come, so the
# first two checks of `start` are runs forced by hand: its own record of the
# next due time is set, and the scheduler starts the app's process with no
# screen. The first has the plain network, the second runs in forced deep idle.
# If forced deep idle leaves the job no network or no window, the week runs in
# the state a pocketed phone is in (unplugged, screen off, idle left to the
# system, stepped once to deep) and the report says which state it ran under.
# Forced runs are listed apart and are out of the gaps and the daily counts.
#
# The collector samples once a day into the state directory, starting the
# emulator again, and writing it down, if the host's memory pressure killed it.
# After day 7 it turns the check off through the same setting and resets the
# battery statistics. After day 8 it writes `report.md` and stops the emulator
# it started, and only that one.
#
# State is `$GARMIN_BG_DIR`, default `garmin-background-run` beside the
# worktrees, so it outlives any worktree. The collector runs from a copy of
# this script and its report library kept in `bin/` there, because the
# worktree it was started from is removed when its job ends.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
tree=$(cd "$here/.." && pwd)
case "$here" in
*/garmin-background-run/*) tree=$(cd "$here/../.." && pwd) ;;
esac
root=$(cd "$tree/.." && pwd)
state=${GARMIN_BG_DIR:-$root/garmin-background-run}
avd=${GARMIN_BG_AVD:-veloq_garmin_bg}
base_avd=${GARMIN_BG_BASE_AVD:-Pixel_5_API_35}
self=$here/$(basename "$0")
day_s=${GARMIN_BG_DAY_SECONDS:-86400}
days_on=7
avd_home=${ANDROID_AVD_HOME:-$HOME/.android/avd}
build_name=garmin-bg-build
probe_ms=0

# The build under test is the one a workstation drives, named by the shared
# helper. The collector's copy of this script has no helper beside it, so the
# id is recorded in run.env at start and read back from there.
pkg=$(sed -n 's/^package=//p' "$state/run.env" 2>/dev/null | tail -n 1 || true)
if [ -z "$pkg" ] && [ -f "$here/lib/maestro-app-id.sh" ]; then
  . "$here/lib/maestro-app-id.sh"
  pkg=$(veloq_maestro_app_id "$here")
fi

report_lib=$here/lib/garmin-background-report.mjs
[ -f "$report_lib" ] || report_lib=$here/garmin-background-report.mjs

say() { printf 'measure-garmin-background: %s\n' "$*"; }
die() {
  printf 'measure-garmin-background: %s\n' "$*" >&2
  exit 1
}

# ---------------------------------------------------------------- state files

env_get() { [ -f "$state/run.env" ] && sed -n "s/^$1=//p" "$state/run.env" | tail -n 1 || true; }

env_set() {
  mkdir -p "$state"
  tmp="$state/run.env.$$"
  { [ -f "$state/run.env" ] && grep -v "^$1=" "$state/run.env" || true; } >"$tmp"
  printf '%s=%s\n' "$1" "$2" >>"$tmp"
  mv "$tmp" "$state/run.env"
}

now_ms() { echo $(($(date +%s) * 1000)); }

step_done() { [ -f "$state/steps/$1" ]; }
step_mark() {
  mkdir -p "$state/steps"
  date -u +%Y-%m-%dT%H:%M:%SZ >"$state/steps/$1"
}

pid_alive_for() {
  # A pid is ours only while its command line still names what we started.
  [ -n "${1:-}" ] && [ -r "/proc/$1/cmdline" ] && tr '\0' ' ' <"/proc/$1/cmdline" | grep -q -- "$2"
}

serial=""
load_serial() { serial=$(env_get serial); }
adbs() { adb -s "$serial" "$@"; }
shell() { adbs shell "$@" | tr -d '\r'; }

# ------------------------------------------------------------------- emulator

make_image() {
  [ -f "$avd_home/$avd.ini" ] && return 0
  src=$avd_home/$base_avd.avd/config.ini
  [ -f "$src" ] || die "the base image $base_avd has no config at $src"
  mkdir -p "$avd_home/$avd.avd"
  # The system image is the shared one's. Its own data, and less memory beside
  # the shared emulator and a build.
  sed -e "s/^avd.id = .*/avd.id = $avd/" -e "s/^avd.name = .*/avd.name = $avd/" \
    -e 's/^hw.ramSize = .*/hw.ramSize = 2048/' \
    -e 's/^disk.dataPartition.size = .*/disk.dataPartition.size = 8589934592/' "$src" \
    >"$avd_home/$avd.avd/config.ini"
  target=$(sed -n 's/^target=//p' "$avd_home/$base_avd.ini" | head -n 1)
  printf 'avd.ini.encoding=UTF-8\npath=%s\npath.rel=avd/%s.avd\ntarget=%s\n' \
    "$avd_home/$avd.avd" "$avd" "${target:-android-35}" >"$avd_home/$avd.ini"
  say "made image $avd from the system image of $base_avd"
}

emulator_up() {
  [ -n "$serial" ] && adb devices 2>/dev/null | awk -v s="$serial" '$1 == s && $2 == "device" { f = 1 } END { exit !f }' &&
    [ "$(adbs emu avd name 2>/dev/null | head -n 1 | tr -d '\r')" = "$avd" ]
}

boot_emulator() {
  load_serial
  if emulator_up; then
    say "emulator $serial is running $avd"
    return 0
  fi
  # The boot script owns the launch: its dedicated mode puts this image on a
  # free port pair beside the shared emulator and never touches that one.
  new=$(VELOQ_EMULATOR_DEDICATED=1 "$here/boot-emulator.sh" "$avd") || die "the emulator for $avd did not boot"
  env_set serial "$new"
  # Read, never signalled: the pid is for the status line, and the emulator is
  # stopped through its own serial.
  env_set emulator_pid "$(pgrep -f -- "-avd $avd( |\$)" | head -n 1 || true)"
  load_serial
  say "$serial is running $avd, pid $(env_get emulator_pid)"
  adbs shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  adbs shell wm dismiss-keyguard >/dev/null 2>&1 || true
}

# One unit of work on the emulator, under the device lock of its serial, so no
# other session's install or measurement lands in the middle of it. A caller
# already inside the lock runs it as it is: a second take would block the child
# on its own parent. The collector is started outside, because a child of the
# locked part would hold the lock for the whole week.
locked() {
  load_serial
  if [ -n "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
    "$self" "$@"
    return
  fi
  ANDROID_SERIAL=$serial "$here/with-device-lock.sh" "$self" "$@"
}

# ---------------------------------------------------------------------- build

build_and_install() {
  load_serial
  abi=$(shell getprop ro.product.cpu.abi)
  export VELOQ_BUILD_ABI=$abi
  export LANG=en_AU.UTF-8
  cd "$tree"
  if ! "$here/detached-build.sh" status "$build_name" >/dev/null 2>&1; then
    "$here/detached-build.sh" start "$build_name" -- sh -c \
      'node scripts/check-native-tree.mjs --installation >/dev/null 2>&1 || npm run setup:native; npm run android:debug'
  fi
  while :; do
    set +e
    "$here/detached-build.sh" wait "$build_name" 240
    code=$?
    set -e
    [ "$code" -eq 3 ] || break
  done
  [ "$code" -eq 0 ] || die "the debug build failed, see the log under $build_name"
  head=$(git -C "$tree" rev-parse --short=10 HEAD)
  # The installer refuses a build whose inputs are not the tree's, and this
  # tooling is among them once it is added after the build. Only the build's
  # own commit decides: one made from HEAD is the build to measure.
  out=$state/install.log
  if ! ANDROID_SERIAL=$serial "$here/install-apk.sh" debug >"$out" 2>&1; then
    built=$(sed -n 's/^build-record: the APK is stamped \([0-9a-f]*\).*/\1/p' "$out" | head -n 1)
    [ -n "$built" ] && [ "$built" = "$head" ] || die "the install was refused for a build not made from HEAD, see $out"
    ANDROID_SERIAL=$serial "$here/install-apk.sh" debug --stale >"$out" 2>&1 || die "the install failed, see $out"
  fi
  stamp=$(sed -n 's/^build-record: the APK is stamped \(.*\), the tree is .*/\1/p' "$out" | tail -n 1)
  env_set build_stamp "${stamp:-HEAD $head}, HEAD $head"
  say "installed the debug build, stamp ${stamp:-unknown}"
}

# ------------------------------------------------------------------- UI helper
#
# Only for screens with no secret on them. The key's sheet is driven by key
# events alone.

ui_xml=/sdcard/garmin-bg-ui.xml
ui_find() {
  # A dump that fails ("could not get idle state") leaves the last file in
  # place and exits 0, so the file is removed first and its absence is the
  # failure.
  adbs shell "rm -f $ui_xml; uiautomator dump --compressed $ui_xml" >/dev/null 2>&1 || true
  adbs shell "[ -s $ui_xml ]" || return 1
  adbs exec-out cat "$ui_xml" | python3 -I -c '
import re, sys
import xml.etree.ElementTree as ET
want = sys.argv[1]
try:
    tree = ET.fromstring(sys.stdin.read())
except ET.ParseError:
    sys.exit(1)
for node in tree.iter("node"):
    if node.get("resource-id") == want:
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
        if m:
            x1, y1, x2, y2 = map(int, m.groups())
            print((x1 + x2) // 2, (y1 + y2) // 2)
            sys.exit(0)
sys.exit(1)
' "$1"
}

# Wait for a node, scrolling down a few times when it is below the fold.
ui_wait() {
  id=$1
  tries=${2:-12}
  while [ "$tries" -gt 0 ]; do
    if xy=$(ui_find "$id"); then
      echo "$xy"
      return 0
    fi
    tries=$((tries - 1))
    sleep 2
  done
  return 1
}

ui_tap() {
  xy=$(ui_wait "$1" "${2:-12}") || die "the screen shows no $1"
  # shellcheck disable=SC2086
  adbs shell input tap $xy
  sleep 1
}

ui_scroll_tap() {
  n=0
  while [ "$n" -lt 6 ]; do
    if xy=$(ui_find "$1"); then
      # shellcheck disable=SC2086
      adbs shell input tap $xy
      sleep 1
      return 0
    fi
    adbs shell input swipe 540 1700 540 700 300
    n=$((n + 1))
    sleep 1
  done
  die "the screen shows no $1"
}

open_link() {
  adbs shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  adbs shell am start -a android.intent.action.VIEW -d "$1" "$pkg" >/dev/null
  sleep 4
}

leave_app() {
  adbs shell input keyevent KEYCODE_HOME >/dev/null
  sleep 2
  # A background process is killed without stopping the package, so the
  # scheduled job stays. A force-stop would cancel it.
  adbs shell am kill "$pkg" >/dev/null 2>&1 || true
  sleep 2
}

# ------------------------------------------------------------------- database

db_copy=$state/.db
pull_db() {
  rm -rf "$db_copy"
  mkdir -p "$db_copy"
  for f in routes.db routes.db-wal routes.db-shm; do
    adbs exec-out run-as "$pkg" cat "files/$f" >"$db_copy/$f" 2>/dev/null || true
    [ -s "$db_copy/$f" ] || rm -f "$db_copy/$f"
  done
  [ -s "$db_copy/routes.db" ]
}

sql() {
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 -readonly -separator "$(printf '\t')" "$db_copy/routes.db" "$1" 2>/dev/null
  else
    python3 -I -c '
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
for row in con.execute(sys.argv[2]):
    print("\t".join("" if v is None else str(v) for v in row))
' "$db_copy/routes.db" "$1"
  fi
}

CHECK_COLUMNS="started_at,took_ms,trigger,outcome,requests,token,refusal_status,refusal_request,retry_after_secs,hold_until,rides_listed,rides_new,rides_posted,fastest_post_secs,slowest_post_secs"

write_checks() {
  {
    printf '%s\n' "$CHECK_COLUMNS" | tr ',' '\t'
    pull_db && sql "SELECT $CHECK_COLUMNS FROM garmin_checks ORDER BY started_at" || true
  } >"$1"
}

setting_row() {
  pull_db && sql "SELECT value FROM settings WHERE key = '$1'" | head -n 1 || true
}

# Change settings rows with the app not running. The app's screens cannot be
# read while it syncs, since a busy screen never reaches the idle state the
# dump waits for, and opening it to flip a switch would run a pull that the
# check's own figures must not carry. The rows are the ones the switches
# write, and the next start of the app or the worker reads them as it would
# read the app's own write.
db_edit() {
  edit_sqlite files routes.db "$1" "${2:-kill}"
}

# Edit one of the app's databases, `DIR/NAME` under its data directory, while
# the app is not running: stopped by a kill, which keeps its scheduled jobs, or
# by a force-stop when `$4` says so, which a first setup may use.
edit_sqlite() {
  dir=$1
  name=$2
  stop_app=${4:-kill}
  adbs shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  sleep 1
  if [ "$stop_app" = force ]; then
    adbs shell am force-stop "$pkg" >/dev/null 2>&1 || true
  else
    adbs shell am kill "$pkg" >/dev/null 2>&1 || true
  fi
  n=0
  while [ -n "$(adbs shell pidof "$pkg" 2>/dev/null | tr -d '\r')" ]; do
    n=$((n + 1))
    [ "$n" -le 20 ] || die "$pkg is still running, so its database is not edited"
    sleep 1
  done
  edit_dir=$state/.edit
  rm -rf "$edit_dir"
  mkdir -p "$edit_dir"
  for f in "$name" "$name-wal" "$name-shm"; do
    adbs exec-out run-as "$pkg" cat "$dir/$f" >"$edit_dir/$f" 2>/dev/null || true
    [ -s "$edit_dir/$f" ] || rm -f "$edit_dir/$f"
  done
  [ -s "$edit_dir/$name" ] || die "$dir/$name cannot be read with run-as, so this is not a debug build"
  # Fold the log in, so one file carries the database.
  sqlite3 "$edit_dir/$name" "PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null
  sqlite3 "$edit_dir/$name" "$3" || die "the change could not be made: $3"
  rm -f "$edit_dir/$name-wal" "$edit_dir/$name-shm"
  adbs push "$edit_dir/$name" /data/local/tmp/garmin-bg-edit.db >/dev/null
  adbs shell "run-as $pkg sh -c 'cp /data/local/tmp/garmin-bg-edit.db $dir/$name && rm -f $dir/$name-wal $dir/$name-shm'"
  adbs shell rm -f /data/local/tmp/garmin-bg-edit.db
  rm -rf "$edit_dir"
}

# ---------------------------------------------------------------- idle state

apply_idle() {
  adbs shell dumpsys battery unplug >/dev/null
  case "$(env_get idle_state)" in
  forced*)
    adbs shell dumpsys deviceidle force-idle >/dev/null
    ;;
  pocket*)
    adbs shell dumpsys deviceidle unforce >/dev/null 2>&1 || true
    adbs shell input keyevent KEYCODE_SLEEP >/dev/null
    n=0
    while [ "$n" -lt 8 ]; do
      adbs shell dumpsys deviceidle | tr -d '\r' | grep -Eq 'mState=IDLE( |$)' && break
      adbs shell dumpsys deviceidle step deep >/dev/null 2>&1 || true
      n=$((n + 1))
    done
    ;;
  esac
}

# WorkManager's own record of the check: the job id the scheduler knows it by.
# The scheduler lists every job of the app under one namespace, so the work
# database is what names which one is the check.
wm_copy=$state/.wm
pull_work_db() {
  rm -rf "$wm_copy"
  mkdir -p "$wm_copy"
  for f in androidx.work.workdb androidx.work.workdb-wal androidx.work.workdb-shm; do
    adbs exec-out run-as "$pkg" cat "no_backup/$f" >"$wm_copy/$f" 2>/dev/null || true
    [ -s "$wm_copy/$f" ] || rm -f "$wm_copy/$f"
  done
  [ -s "$wm_copy/androidx.work.workdb" ]
}

WORK_QUERY="SELECT s.system_id, w.state, w.last_enqueue_time, w.schedule_requested_at, w.run_attempt_count, w.period_count FROM SystemIdInfo s JOIN WorkSpec w ON w.id = s.work_spec_id WHERE w.worker_class_name = 'com.veloq.GarminCheckWorker'"

job_id() {
  pull_work_db || return 0
  sqlite3 "$wm_copy/androidx.work.workdb" "$WORK_QUERY" 2>/dev/null | head -n 1 | cut -d'|' -f1
}

# Run the periodic job once, now, as the scheduler would with the app closed.
# WorkManager refuses a periodic run before its period has come, and its own
# record of when the next run is due is the one thing that decides it, so that
# record is told the run is due. The app is not opened: the scheduler starts
# its process and the worker runs in it. True when it left a background row
# after the run began.
force_run() {
  id=$(job_id)
  [ -n "$id" ] || return 1
  before=$(now_ms)
  probe_ms=$before
  env_set forced_ms "$(env_get forced_ms)${before},"
  edit_sqlite no_backup androidx.work.workdb "UPDATE WorkSpec SET next_schedule_time_override = $((before - 1000)), next_schedule_time_override_generation = generation WHERE worker_class_name = 'com.veloq.GarminCheckWorker';"
  adbs shell cmd jobscheduler run -f -n androidx.work.systemjobscheduler "$pkg" "$id" >/dev/null 2>&1 || return 1
  n=0
  while [ "$n" -lt 18 ]; do
    sleep 10
    n=$((n + 1))
    if pull_db && [ -n "$(sql "SELECT started_at FROM garmin_checks WHERE trigger = 'background' AND started_at >= $before LIMIT 1")" ]; then
      return 0
    fi
  done
  return 1
}

# ---------------------------------------------------------------------- sample

take_sample() {
  day=$1
  phase=$2
  dir=$state/samples/day-$day
  rm -rf "$dir"
  mkdir -p "$dir"
  write_checks "$dir/checks.tsv"
  adbs shell dumpsys jobscheduler "$pkg" 2>/dev/null | tr -d '\r' >"$dir/jobscheduler.txt" || true
  pull_work_db && sqlite3 -header "$wm_copy/androidx.work.workdb" "$WORK_QUERY" >"$dir/work.txt" 2>/dev/null || true
  rm -rf "$wm_copy"
  adbs shell dumpsys deviceidle 2>/dev/null | tr -d '\r' |
    grep -E 'mState=|mLightState=|mForceIdle=|mScreenOn=|mCharging=|mNetworkConnected=|mDeepEnabled=' >"$dir/deviceidle.txt" || true
  adbs shell dumpsys batterystats "$pkg" 2>/dev/null | tr -d '\r' >"$dir/batterystats.txt" || true
  owner=$(uid_owner)
  node "$report_lib" --batterystats "$dir/batterystats.txt" "$owner" >"$dir/uid.env" || true
  printf 'day=%s\ntaken_ms=%s\nphase=%s\n' "$day" "$(now_ms)" "$phase" >"$dir/meta.env"
  rm -rf "$db_copy"
}

# The label batterystats uses for the app's uid, such as u0a137.
uid_owner() {
  uid=$(adbs shell dumpsys package "$pkg" 2>/dev/null | tr -d '\r' | sed -n 's/.*userId=\([0-9][0-9]*\).*/\1/p' | head -n 1)
  [ -z "$uid" ] || echo "u0a$((uid - 10000))"
}

# ------------------------------------------------------------------ the steps

sign_in() {
  step_done signed_in && return 0
  load_serial
  adbs shell pm grant "$pkg" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
  adbs shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adbs shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  adbs shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  ui_wait login-screen 40 >/dev/null || die "the login screen did not appear"
  ui_tap login-garmin-start-button
  sleep 3
  # The one read of the sheet, with its field still empty, for where to tap.
  field=$(ui_wait garmin-sheet-input 10) || die "the key sheet did not open"
  connect=$(ui_find garmin-sheet-connect) || die "the key sheet has no Connect button"
  # From here to the end of the sign-in nothing reads the screen. The field is
  # focused by a tap, the key is typed, the keyboard is put away, which would
  # otherwise cover the button, and Connect is tapped.
  # shellcheck disable=SC2086
  adbs shell input tap $field
  sleep 2
  type_key
  adbs shell input keyevent KEYCODE_BACK
  sleep 2
  # shellcheck disable=SC2086
  adbs shell input tap $connect
  n=0
  until adbs shell run-as "$pkg" ls shared_prefs 2>/dev/null | grep -q SecureStore &&
    [ "$(adbs shell run-as "$pkg" grep -c garmin_personal_key shared_prefs/SecureStore.xml 2>/dev/null | tr -d '\r')" -ge 1 ]; do
    n=$((n + 1))
    [ "$n" -le 36 ] || die "the Garmin sign-in did not finish, the key may be refused"
    sleep 5
  done
  step_mark signed_in
  say "signed in with the Garmin key"
}

# Reads the key from the environment or the `.env`, and types it through the
# device's stdin so it is on no host command line. Tracing is off.
type_key() {
  (
    set +x
    key=${GARMIN_API_KEY:-}
    if [ -z "$key" ] && [ -f "$root/.env" ]; then
      key=$(sed -n 's/^GARMIN_API_KEY=//p' "$root/.env" | head -n 1 | tr -d '"'"'"'\r')
    fi
    [ -n "$key" ] || {
      echo "measure-garmin-background: no GARMIN_API_KEY in the environment or $root/.env" >&2
      exit 1
    }
    case $key in
    *[!A-Za-z0-9._+/=-]*)
      echo "measure-garmin-background: the key holds a character the device cannot be typed it" >&2
      exit 1
      ;;
    esac
    # A debug build reloads its JavaScript when R is pressed twice in a row, so
    # the key is typed in pieces that never hold two R keys together, a second
    # apart. Without it a key with "rr" in it drops the sheet at that letter.
    printf '%s\n' "$key" | awk '{
      out = ""
      for (i = 1; i <= length($0); i++) {
        c = substr($0, i, 1)
        out = out c
        if (c ~ /[rR]/ && substr($0, i + 1, 1) ~ /[rR]/) { print out; out = "" }
      }
      if (out != "") print out
    }' | adbs shell 'while IFS= read -r k; do input text "$k"; sleep 1; done'
  )
}

alerts_on() {
  pull_db && sql "SELECT value FROM settings WHERE key = 'veloq-notification-preferences'" | grep -q '"enabled":true'
}

check_on() {
  pull_db && sql "SELECT value FROM settings WHERE key = 'veloq-experimental'" | grep -q '"garminBackgroundCheck":true'
}

configure() {
  step_done configured && return 0
  load_serial
  # Both rows are written as the switches write them: ride alerts on, and the
  # experimental choice for the check. An alerts row the sign-in has not
  # written yet is made with every kind on, which is what an absent kind is.
  alerts="INSERT INTO settings (key, value) VALUES ('veloq-notification-preferences',
      '{\"enabled\":true,\"privacyAccepted\":false,\"pendingUnregister\":false,\"pendingUnregisterAthleteId\":null,\"categories\":{}}')
    ON CONFLICT (key) DO UPDATE SET value = json_set(value, '\$.enabled', json('true')), updated_at = strftime('%s', 'now');"
  check="INSERT INTO settings (key, value) VALUES ('veloq-experimental', '{\"features\":{\"garminBackgroundCheck\":true}}')
    ON CONFLICT (key) DO UPDATE SET value = json_set(CASE WHEN json_valid(value) THEN value ELSE '{}' END,
      '\$.features.garminBackgroundCheck', json('true')), updated_at = strftime('%s', 'now');"
  db_edit "$alerts $check" force
  alerts_on || die "ride alerts did not turn on"
  check_on || die "the experimental switch did not take"
  # The app starts once, so the schedule is made as the app leaves the screen,
  # which is the only place it is made.
  adbs shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 30
  leave_app
  n=0
  until [ -n "$(job_id)" ]; do
    n=$((n + 1))
    [ "$n" -le 12 ] || die "no periodic job was scheduled when the app left the screen"
    sleep 5
  done
  step_mark configured
  say "ride alerts and the experimental switch are on, the periodic job is scheduled"
}

settle_idle() {
  load_serial
  leave_app
  # Start from a plain phone: plugged in, awake, idle not forced.
  adbs shell dumpsys deviceidle unforce >/dev/null 2>&1 || true
  adbs shell dumpsys battery reset >/dev/null 2>&1 || true
  adbs shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
  sleep 5
  # Before any idle state, so the check's own network is plain.
  if force_run; then
    say "a forced run before idle wrote a background record"
  else
    say "a forced run before idle wrote no record in 3 minutes"
  fi
  env_set idle_state "forced deep idle"
  apply_idle
  held=$(adbs shell dumpsys jobscheduler "$pkg" 2>/dev/null | grep -E '^ *Unsatisfied constraints:' | grep -ciE 'DEVICE_NOT_DOZING|CONNECTIVITY' || true)
  if force_run; then
    outcome=$(pull_db && sql "SELECT outcome FROM garmin_checks WHERE trigger = 'background' AND started_at >= $probe_ms ORDER BY started_at LIMIT 1")
  else
    outcome=none
  fi
  say "under forced deep idle: the app's job lists its network or dozing constraint as unmet $held time(s), a forced run ended $outcome"
  case "$outcome" in
  checked | held | refused) [ "$held" -eq 0 ] || outcome=withheld ;;
  esac
  case "$outcome" in
  checked | held | refused)
    env_set idle_state "forced deep idle"
    ;;
  *)
    # A forced run reaches no network, or the scheduler withholds the job
    # while the device is held in deep idle, so the job would never run. The
    # week runs as a pocketed phone does instead.
    env_set idle_state "pocket (unplugged, screen off, idle left to the system, stepped to deep)"
    apply_idle
    say "forced deep idle grants the periodic job no window, so the week runs in the pocket state"
    ;;
  esac
}

arm() {
  load_serial
  adbs shell dumpsys batterystats --reset >/dev/null
  start=$(now_ms)
  env_set start_ms "$start"
  env_set due_ms "$((start + (days_on + 1) * day_s * 1000))"
  take_sample 0 on
  step_mark armed
}

spawn_collector() {
  mkdir -p "$state/bin"
  for f in measure-garmin-background.sh with-device-lock.sh device-lock-path.sh device-lock-handset.sh boot-emulator.sh; do
    cp "$here/$f" "$state/bin/$f.new"
    chmod +x "$state/bin/$f.new"
    mv "$state/bin/$f.new" "$state/bin/$f"
  done
  cp "$report_lib" "$state/bin/garmin-background-report.mjs"
  mkdir -p "$state/bin/lib"
  cp "$here/lib/detached-unit.sh" "$state/bin/lib/detached-unit.sh"
  . "$here/lib/detached-unit.sh"
  # A unit of its own, so a kill of the emulator's scope leaves the collector
  # alive to start it again.
  veloq_detach "veloq-garmin-bg-collector-$(printf '%s' "$state" | cksum | cut -d' ' -f1)" \
    "$state/collector.log" env GARMIN_BG_DIR="$state" "$state/bin/measure-garmin-background.sh" _collector
  env_set collector_pid "$VELOQ_DETACH_PID"
  env_set collector_mode "$VELOQ_DETACH_MODE"
  # A collector in the caller's own cgroup dies with the caller's job scope.
  if [ "$VELOQ_DETACH_MODE" = unit ] && [ -n "$VELOQ_DETACH_PID" ] &&
    [ "$(veloq_cgroup_of "$VELOQ_DETACH_PID")" = "$(veloq_cgroup_of $$)" ]; then
    die "the collector runs in this shell's cgroup and would die with it"
  fi
}

# ---------------------------------------------------------------- the collector

# The host is shared and its memory runs short: the kernel has killed an
# emulator under a build. The same image is started again, its idle state set
# again, and the restart is written down, because a restart is a break in the
# measurement the report must show.
heartbeat() { printf '%s\n' "$(now_ms)" >"$state/heartbeat"; }

revive() {
  load_serial
  heartbeat
  emulator_up && return 0
  say "emulator $serial is gone, starting $avd again"
  printf '%s\t%s\n' "$(now_ms)" "$serial" >>"$state/restarts.tsv"
  boot_emulator
  locked _idle
}

sleep_until_ms() {
  while [ "$(now_ms)" -lt "$1" ]; do
    left=$((($1 - $(now_ms)) / 1000))
    [ "$left" -gt 300 ] && left=300
    heartbeat
    sleep "$((left > 0 ? left : 1))"
    revive || say "could not revive the emulator, trying again at the next wake"
  done
}

flip() {
  load_serial
  # The schedule is left in place: the worker reads the row, answers "off" and
  # cancels its own job, with no request and no app opened.
  db_edit "UPDATE settings SET value = json_set(value, '\$.features.garminBackgroundCheck', json('false')), updated_at = strftime('%s', 'now') WHERE key = 'veloq-experimental';"
  check_on && die "the check is still on after the flip"
  apply_idle
  sleep 20
  adbs shell dumpsys batterystats --reset >/dev/null
  env_set flip_ms "$(now_ms)"
}

collect() {
  load_serial
  start=$(env_get start_ms)
  [ -n "$start" ] || die "no run is recorded in $state"
  k=1
  while [ "$k" -le $((days_on + 1)) ]; do
    sleep_until_ms "$((start + k * day_s * 1000))"
    revive || say "could not revive the emulator for day $k"
    if [ "$k" -le "$days_on" ]; then
      locked _sample "$k" on
      [ "$k" -ne "$days_on" ] || locked _flip
    else
      locked _sample "$k" off
    fi
    say "sampled day $k"
    k=$((k + 1))
  done
  env_set ended_ms "$(now_ms)"
  node "$report_lib" "$state" >"$state/report.md"
  stop_emulator
  say "the run is over, report in $state/report.md"
}

stop_emulator() {
  load_serial
  # Only the emulator this run started, named by its serial and checked by its
  # image, never one found by name.
  if [ -n "$serial" ] && [ "$(adbs emu avd name 2>/dev/null | head -n 1 | tr -d '\r')" = "$avd" ]; then
    adbs emu kill >/dev/null 2>&1 || true
    say "stopped $serial"
  fi
}

# ------------------------------------------------------------------- commands

cmd_start() {
  again=0
  [ "${1:-}" != --again ] || again=1
  for tool in adb emulator node python3 setsid pgrep; do
    command -v "$tool" >/dev/null 2>&1 || die "no $tool on PATH"
  done
  if step_done armed; then
    if pid_alive_for "$(env_get collector_pid)" _collector || pid_alive_for "$(env_get emulator_pid)" "$avd"; then
      die "a run is alive: $(cmd_status 2>&1 | head -n 3 | tr '\n' ' ')stop it first"
    fi
    [ "$again" -eq 1 ] || die "a run is recorded in $state and is over or dead: start --again archives it and starts another"
    mv "$state" "$state.$(date -u +%Y%m%dT%H%M%SZ)"
  fi
  mkdir -p "$state"
  [ -n "$pkg" ] || die "no application id: run from a checkout with scripts/lib/maestro-app-id.sh"
  env_set package "$pkg"
  make_image
  boot_emulator
  locked _start_rest
  spawn_collector
  say "started at $(date -u -d "@$(($(env_get start_ms) / 1000))" +%Y-%m-%dT%H:%M:%SZ), serial $serial, state $state"
  say "the report is due at $(date -u -d "@$(($(env_get due_ms) / 1000))" +%Y-%m-%dT%H:%M:%SZ)"
}

start_rest() {
  load_serial
  step_done installed || {
    build_and_install
    step_mark installed
  }
  sign_in
  configure
  step_done idle || {
    settle_idle
    step_mark idle
  }
  arm
}

cmd_status() {
  [ -f "$state/run.env" ] || die "no run is recorded in $state"
  load_serial
  start=$(env_get start_ms)
  [ -n "$start" ] || die "a start began in $state and did not reach the end"
  ok=0
  printf 'started      %s\n' "$(date -u -d "@$((start / 1000))" +%Y-%m-%dT%H:%M:%SZ)"
  printf 'serial       %s\n' "$serial"
  printf 'idle state   %s\n' "$(env_get idle_state)"
  printf 'build        %s\n' "$(env_get build_stamp)"
  printf 'due          %s\n' "$(date -u -d "@$(($(env_get due_ms) / 1000))" +%Y-%m-%dT%H:%M:%SZ)"
  ended=$(env_get ended_ms)
  epid=$(env_get emulator_pid)
  cpid=$(env_get collector_pid)
  if [ -n "$ended" ]; then
    printf 'ended        %s\n' "$(date -u -d "@$((ended / 1000))" +%Y-%m-%dT%H:%M:%SZ)"
  else
    if emulator_up; then
      printf 'emulator pid %s (alive)\n' "$epid"
    else
      printf 'emulator pid %s (NOT RUNNING)\n' "$epid"
      ok=1
    fi
    if pid_alive_for "$cpid" _collector; then
      printf 'collector    %s (alive)\n' "$cpid"
    else
      printf 'collector    %s (NOT RUNNING)\n' "$cpid"
      ok=1
    fi
  fi
  latest=$(ls -d "$state"/samples/day-* 2>/dev/null | sort -t- -k2 -n | tail -n 1)
  records=0
  if [ -n "$latest" ] && [ -f "$latest/checks.tsv" ]; then
    records=$(awk -F'\t' 'NR == 1 { for (i = 1; i <= NF; i++) if ($i == "trigger") t = i; next } $t == "background"' "$latest/checks.tsv" | wc -l)
  fi
  beat=$(cat "$state/heartbeat" 2>/dev/null || true)
  if [ -n "$beat" ]; then
    printf 'collector last woke %s\n' "$(date -u -d "@$((beat / 1000))" +%Y-%m-%dT%H:%M:%SZ)"
  else
    printf 'collector has not woken yet\n'
  fi
  printf 'background check records in the newest sample: %s\n' "$records"
  [ "$records" -ge 1 ] || ok=1
  node "$report_lib" "$state" 2>/dev/null | grep -E 'No sample for day' || true
  return "$ok"
}

cmd_report() {
  [ -f "$state/run.env" ] || die "no run is recorded in $state"
  node "$report_lib" "$state"
}

cmd_stop() {
  [ -f "$state/run.env" ] || die "no run is recorded in $state"
  cpid=$(env_get collector_pid)
  if pid_alive_for "$cpid" _collector; then
    kill "$cpid" 2>/dev/null || true
    say "stopped the collector, pid $cpid"
  fi
  stop_emulator
  env_get ended_ms | grep -q . || env_set ended_ms "$(now_ms)"
}

case "${1:-}" in
start) cmd_start "${2:-}" ;;
status) cmd_status ;;
report) cmd_report ;;
stop) cmd_stop ;;
_collector) collect ;;
_sample) load_serial; take_sample "$2" "${3:-on}" ;;
_flip) flip ;;
_idle) load_serial; adbs shell dumpsys battery unplug >/dev/null 2>&1 || true; apply_idle ;;
_start_rest) start_rest ;;
_settle) load_serial; settle_idle ;;
*)
  sed -n '2,13p' "$0" >&2
  exit 2
  ;;
esac
