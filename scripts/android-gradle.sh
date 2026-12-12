#!/usr/bin/env sh
# The one way to reach Gradle for Android. It pins JAVA_HOME to the JDK the
# toolchain check passed, prepares and syncs the native tree, checks it, and runs
# Gradle in android/ with the arguments given. The caller takes the build lock.
#
#   scripts/android-gradle.sh [--before COMMAND] GRADLE_ARGS...
#
# COMMAND runs through sh after the tree check and before Gradle, for a step that
# must see the prepared tree (the JavaScript bundle, the build record snapshot).
set -eu

cd "$(dirname "$0")/.."

before=
if [ "${1:-}" = --before ]; then
  [ "$#" -ge 2 ] || {
    echo "usage: scripts/android-gradle.sh [--before COMMAND] GRADLE_ARGS..." >&2
    exit 2
  }
  before=$2
  shift 2
fi

node scripts/prepare-native.mjs --platform android
JAVA_HOME=$(node scripts/check-toolchain.mjs --platform android --print-java-home)
export JAVA_HOME
node scripts/sync-android-widgets.mjs
node scripts/check-native-tree.mjs
if [ -n "$before" ]; then
  sh -ec "$before"
fi
cd android
exec ./gradlew "$@"
