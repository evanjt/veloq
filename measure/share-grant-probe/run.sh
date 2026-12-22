#!/usr/bin/env sh
# Runs the probe on the device ANDROID_SERIAL names and prints what each step saw.
#
#     ANDROID_SERIAL=<serial> scripts/device-lock-shell.sh measure/share-grant-probe/run.sh
#
# The sender shares cache/exports/probe-key.txt to the chooser. The bystander is never picked.
# The run reads the grant table and has the bystander open the address: before a target is
# picked, after one is, after the sender's process is killed, and after the file is rewritten
# under the same name. It then repeats the share with the explicit grants left out.
set -u
here=$(cd "$(dirname "$0")" && pwd)
P=com.example.shareprobe
URI=content://$P.sender.files/exports/probe-key.txt

say() { printf '\n== %s\n' "$*"; }
probe_log() { adb logcat -d -s SHAREPROBE:I | grep SHAREPROBE | sed 's/^.*SHAREPROBE: //'; }
ask() { timeout 20 adb shell am start -W -a $P.READ -n "$P.$1/$P.reader.Read" --es uri "$URI" >/dev/null 2>&1; sleep 1; }
grants() {
  adb shell dumpsys activity permissions | grep -B3 -A6 "$P.sender.files" || echo "(no grant on $P.sender.files)"
}
focus() { adb shell dumpsys window | grep -E 'mCurrentFocus' ; }
pick_target() {
  xy=
  for attempt in 1 2 3 4; do
    adb shell uiautomator dump /sdcard/probe-ui.xml >/dev/null 2>&1
    adb shell cat /sdcard/probe-ui.xml > "$here/out/ui.xml"; adb shell rm -f /sdcard/probe-ui.xml
    xy=$(grep -o 'text="Probetarget"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' "$here/out/ui.xml" | head -1 |
      sed 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]"/\1 \2 \3 \4/' |
      awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
    [ -z "$xy" ] || break
    size=$(adb shell wm size | sed -n 's/.*: \([0-9]*\)x\([0-9]*\).*/\1 \2/p' | tail -1)
    adb shell input swipe $(echo $size | awk '{print int($1/2), int($2*0.8), int($1/2), int($2*0.3)}') 300; sleep 2
  done
  echo "labels on screen: $(grep -o 'text="[^"]*"' "$here/out/ui.xml" | sort -u | tr '\n' ' ')"
  if [ -z "$xy" ]; then echo "target not on screen"; return 1; fi
  adb shell input tap $xy; sleep 3
}
share() { # extra am arguments
  adb logcat -c
  timeout 20 adb shell am start -W -f 0x10008000 -n $P.sender/.Main "$@" >/dev/null; sleep 4
}

say "device"
echo "sdk $(adb shell getprop ro.build.version.sdk), release $(adb shell getprop ro.build.version.release), $(adb shell getprop ro.build.fingerprint)"
for a in sender bystander target; do adb uninstall $P.$a >/dev/null 2>&1; adb install -r "$here/out/$a.apk" >/dev/null && echo "installed $a"; done

say "share with the explicit grants, nothing picked yet"
share
probe_log; focus
say "grant table"; grants
say "bystander and target open the address, neither picked"
adb logcat -c; ask bystander; ask target; probe_log

say "pick the target in the chooser"
adb logcat -c; pick_target; probe_log
adb shell input keyevent KEYCODE_HOME; sleep 1

say "kill the sender's process, bystander opens the address"
adb shell am kill $P.sender; adb logcat -c; ask bystander; probe_log
say "sender rewrites the file under the same name and shares nothing, bystander opens it"
adb logcat -c; timeout 20 adb shell am start -W -f 0x10008000 -n $P.sender/.Main --ez start false --es body second >/dev/null; sleep 2; ask bystander; probe_log
say "force-stop the sender, bystander opens the address"
adb shell am force-stop $P.sender; adb logcat -c; ask bystander; probe_log
say "grant table at the end"; grants

say "control: reinstall the readers, share without the explicit grants"
for a in bystander target; do adb uninstall $P.$a >/dev/null 2>&1; adb install -r "$here/out/$a.apk" >/dev/null; done
share --ez grant false --es body third
probe_log; focus
say "grant table"; grants
say "bystander opens the address, then the target is picked"
adb logcat -c; ask bystander; pick_target; probe_log
say "grant table after the pick"; grants
adb shell input keyevent KEYCODE_HOME

for a in sender bystander target; do adb uninstall $P.$a >/dev/null 2>&1; done
rm -f "$here/out/ui.xml"
say "probe apps removed"
