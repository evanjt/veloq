#!/usr/bin/env bash
# Reports what an app process sees as its temporary directory on one device:
# TMPDIR as libc reads it, and whether the platform fallback is writable.
# Usage: scripts/measure-app-temp-dir.sh <adb serial>
set -euo pipefail

serial=${1:?adb serial}
ANDROID_SERIAL=$serial
export ANDROID_SERIAL

# One thing at a time against one handset: the install and the launch kill whatever another
# session is measuring on it.
if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then
  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"
fi

sdk=${ANDROID_BUILD_SDK:-$HOME/Android/Sdk}
tools=$(ls -d "$sdk"/build-tools/* | sort -V | tail -n 1)
platform=$(ls -d "$sdk"/platforms/android-* | sort -V | tail -n 1)/android.jar
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/src/probe/tmpdir" "$work/classes" "$work/dex"
cat > "$work/AndroidManifest.xml" <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="probe.tmpdir">
  <uses-sdk android:minSdkVersion="28" android:targetSdkVersion="35"/>
  <application android:label="tmpdir probe">
    <activity android:name=".Probe" android:exported="true"/>
  </application>
</manifest>
XML
cat > "$work/src/probe/tmpdir/Probe.java" <<'JAVA'
package probe.tmpdir;

import android.app.Activity;
import android.os.Bundle;
import android.system.Os;
import android.util.Log;
import java.io.File;

public class Probe extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Log.i("TmpdirProbe", "sdk=" + android.os.Build.VERSION.SDK_INT);
        Log.i("TmpdirProbe", "TMPDIR=" + Os.getenv("TMPDIR"));
        Log.i("TmpdirProbe", "java.io.tmpdir=" + System.getProperty("java.io.tmpdir"));
        Log.i("TmpdirProbe", "fallback=" + create(new File("/data/local/tmp")));
        Log.i("TmpdirProbe", "cache=" + create(getCacheDir()));
        Log.i("TmpdirProbe", "done");
        finish();
    }

    private static String create(File dir) {
        try {
            File file = File.createTempFile("probe", ".tmp", dir);
            file.delete();
            return "writable " + dir;
        } catch (Exception e) {
            return "refused " + dir + ": " + e.getMessage();
        }
    }
}
JAVA

javac -source 11 -target 11 -Xlint:-options -cp "$platform" -d "$work/classes" "$work/src/probe/tmpdir/Probe.java"
"$tools/d8" --lib "$platform" --min-api 28 --output "$work/dex" "$work"/classes/probe/tmpdir/*.class
"$tools/aapt2" link -o "$work/probe.unsigned.apk" -I "$platform" --manifest "$work/AndroidManifest.xml"
(cd "$work/dex" && zip -q "$work/probe.unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$work/probe.unsigned.apk" "$work/probe.apk"
keytool -genkeypair -keystore "$work/key.jks" -storepass android -keypass android -alias probe \
  -dname CN=probe -keyalg RSA -validity 1 2>/dev/null
"$tools/apksigner" sign --ks "$work/key.jks" --ks-pass pass:android "$work/probe.apk"

adb -s "$serial" install -r "$work/probe.apk" >/dev/null
adb -s "$serial" logcat -c
adb -s "$serial" shell am start -W -n probe.tmpdir/.Probe >/dev/null
for _ in $(seq 1 20); do
  adb -s "$serial" logcat -d -s TmpdirProbe:I | grep -q 'done' && break
  sleep 1
done
adb -s "$serial" logcat -d -s TmpdirProbe:I | sed -n 's/.*TmpdirProbe: //p'
adb -s "$serial" shell ls -ldZ /data/local/tmp
adb -s "$serial" uninstall probe.tmpdir >/dev/null
