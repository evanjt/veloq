#!/bin/sh
# Cold starts of a release build carrying measure/i734/prewarm-probe.patch, on a rooted
# emulator: `run.sh SERIAL PKG ROUNDS OUT.tsv`. Each row is one start, in ms from process start.
# Arms: ART compile mode (verify as sideloaded, speed-profile, speed), native prewarm off or
# on, page cache warm or dropped. The library is the demo's, saved once and restored per start.
# The probe is the patch plus PrewarmProbeProvider.kt.txt, copied to
# modules/veloqrs/android/src/main/java/com/veloq/PrewarmProbeProvider.kt for the build only.
set -u
S=$1 P=$2 N=$3 OUT=$4
a() { adb -s "$S" "$@"; }
F=/data/data/$P/files
KEEP=/data/local/tmp/i734-lib
a shell "test -d $KEEP" || { a shell am force-stop "$P"; a shell "mkdir -p $KEEP && cp $F/routes.db $F/routes.db-wal $F/routes.db-shm $KEEP/"; }
OWNER=$(a shell stat -c %U "$F" | tr -d '\r')
printf 'mode\tprewarm\tcache\tround\tam_total\task\tengine_open\tstores\tsplash\tprewarm_start\tprewarm_end\n' > "$OUT"
for mode in verify speed-profile speed; do
  a shell cmd package compile -m "$mode" -f "$P" >/dev/null
  a shell dumpsys package dexopt | grep -A3 "\[$P\]" | grep status >&2
  for prewarm in off on; do
    for cache in warm cold; do
      i=0
      while [ "$i" -lt "$N" ]; do
        i=$((i + 1))
        a shell am force-stop "$P"
        a shell "rm -f $F/routes.db* $F/prewarm-probe; cp $KEEP/routes.db* $F/; chown $OWNER:$OWNER $F/routes.db*; restorecon $F/routes.db*"
        [ "$prewarm" = on ] && a shell "touch $F/prewarm-probe; chown $OWNER:$OWNER $F/prewarm-probe"
        [ "$cache" = cold ] && a shell "sync; echo 3 > /proc/sys/vm/drop_caches"
        sleep 1
        a logcat -c
        total=$(a shell am start -W -n "$P/.MainActivity" | sed -n 's/^TotalTime: \([0-9]*\).*/\1/p')
        sleep 6
        a logcat -d -v monotonic | awk -v m="$mode" -v w="$prewarm" -v c="$cache" -v r="$i" -v t="$total" '
          /veloqprobe: provider at/ { split($0, q, "+"); split(q[2], o, " "); t0 = $1 * 1000 - o[1] }
          /ReactNativeJS: \[probe\] engine-ask/ { ask = $1 * 1000 - t0 }
          /ReactNativeJS: \[probe\] engine-open/ { eo = $1 * 1000 - t0 }
          /ReactNativeJS: \[probe\] stores/ { st = $1 * 1000 - t0 }
          /ReactNativeJS: \[probe\] splash-released/ { sp = $1 * 1000 - t0 }
          /veloqprobe: prewarm start/ { ps = $1 * 1000 - t0 }
          /veloqprobe: prewarm end/ { pe = $1 * 1000 - t0 }
          END { printf "%s\t%s\t%s\t%s\t%s\t%.0f\t%.0f\t%.0f\t%.0f\t%.0f\t%.0f\n", m, w, c, r, t, ask, eo, st, sp, ps, pe }' >> "$OUT"
      done
    done
  done
done
