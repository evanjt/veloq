#!/usr/bin/env sh
# Builds the three probe APKs into ./out with the SDK's own tools, no Gradle.
#
#     measure/share-grant-probe/build.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
sdk=${ANDROID_HOME:-$HOME/Android/Sdk}
tools=$sdk/build-tools/${BUILD_TOOLS:-36.0.0}
jar=$sdk/platforms/${PLATFORM:-android-36}/android.jar
export JAVA_HOME=${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk}
PATH=$JAVA_HOME/bin:$PATH
out=$here/out
rm -rf "$out"; mkdir -p "$out"
keytool -genkeypair -keystore "$out/probe.keystore" -storepass android -keypass android \
  -alias probe -keyalg RSA -validity 3650 -dname 'CN=probe' >/dev/null 2>&1

build() { # name, source dir, manifest
  work=$out/$1; mkdir -p "$work/classes"
  javac -source 8 -target 8 -nowarn -bootclasspath "$jar" -d "$work/classes" \
    $(find "$2/src" -name '*.java') 2>/dev/null
  "$tools/d8" --lib "$jar" --min-api 24 --output "$work" $(find "$work/classes" -name '*.class')
  "$tools/aapt2" link -I "$jar" --manifest "$3" -o "$work/base.apk"
  (cd "$work" && zip -q base.apk classes.dex)
  "$tools/zipalign" -f 4 "$work/base.apk" "$out/$1.apk"
  "$tools/apksigner" sign --ks "$out/probe.keystore" --ks-pass pass:android "$out/$1.apk"
  echo "built $out/$1.apk"
}
build sender "$here/sender" "$here/sender/AndroidManifest.xml"
build bystander "$here/reader" "$here/reader/AndroidManifest.bystander.xml"
build target "$here/reader" "$here/reader/AndroidManifest.target.xml"
