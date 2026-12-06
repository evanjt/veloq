#!/bin/sh
# Warms /work for one commit: the installed dependencies, the generated Android
# project, a built Rust `target/` for the host and the Android targets, and
# Gradle's caches. It is the one script that fills both published and local
# warm layers (warm.Dockerfile), so a layer holds what a build of that commit
# leaves, and a later build of a nearby commit finds all of it.
#
#   warm-tree deps|rust|android
#
# Each stage is its own image layer, so a build cancelled part-way keeps the
# stages it finished and the next build resumes at the one that did not.
set -eu
umask 000
cd /work

stage=${1:?usage: warm-tree deps|rust|android}

case $stage in
deps)

# The image has no .git, so the repository's own prepare hooks have nothing to
# install; the postinstall repairs of node_modules are what a build reads.
npm ci --no-audit --no-fund --ignore-scripts
npm run postinstall
  ;;
rust)
# The host build the Rust tests use, then the Android libraries Gradle packages.
(cd modules/veloqrs/rust && cargo fetch --locked && cargo test --no-run -p veloqrs --all-features)
  ;;
android)
export APP_VARIANT=dev VELOQRS_RUST_PROFILE=release-dev

# The Android project reads google-services.json, which is per developer and
# never in the context. The image builds with a placeholder for the dev
# application id and removes it after, so the layer holds no such file; a job
# supplies its own with the tree it copies in.
app_id=$(node scripts/lib/app-identity.js appId)
cat > google-services.json <<JSON
{"project_info":{"project_number":"000000000000","project_id":"placeholder"},"client":[{"client_info":{"mobilesdk_app_id":"1:000000000000:android:0000000000000000","android_client_info":{"package_name":"$app_id"}},"api_key":[{"current_key":"placeholder"}]}],"configuration_version":"1"}
JSON
# Generated as a device build generates it, with the record of the
# configuration it came from, or every build from the layer regenerates the
# project and starts Gradle over.
node scripts/prepare-native.mjs --platform android
node scripts/sync-android-widgets.mjs
# One ABI a build, as a device build compiles: the Rust builder gives each ABI
# of a several-ABI build a target directory of its own, which a one-ABI build
# never reads.
for abi in arm64-v8a x86_64; do
  (cd android && ./gradlew --no-daemon assembleDebug -PreactNativeArchitectures=$abi --build-cache)
done
# The daemon is not left behind in the layer.
(cd android && ./gradlew --stop) || true
rm -f google-services.json android/app/google-services.json
  ;;
*)
  echo "warm-tree: unknown stage $stage" >&2
  exit 2
  ;;
esac
