#!/bin/sh
# Builds the probe APK with the SDK's own tools, so no Gradle daemon or build lock is taken.
set -eu
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
AAR="$(find "$HOME/.gradle/caches/modules-2" -name 'webkit-1.14.0.aar' | head -n 1)"
rm -rf out && mkdir -p out/lib out/classes out/dex
unzip -q -o "$AAR" classes.jar -d out/lib
LIBS="out/lib/classes.jar"
for name in "$@"; do LIBS="$LIBS:$name"; done
javac -nowarn -source 11 -target 11 -cp "$JAR:$LIBS" -d out/classes src/com/veloq/app/tileprobe/Probe.java
"$BT/d8" --min-api 28 --lib "$JAR" --output out/dex $(find out/classes -name '*.class') $(echo "$LIBS" | tr ':' ' ')
"$BT/aapt2" link -o out/base.apk --manifest AndroidManifest.xml -I "$JAR" -A assets
(cd out/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f 4 out/base.apk out/aligned.apk
"$BT/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android --out out/tileprobe.apk out/aligned.apk
echo out/tileprobe.apk
