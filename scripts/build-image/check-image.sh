#!/bin/sh
# Refuse an image that holds what a published image must not: a key, an .env,
# a corpus or a path from the machine that built it. The image holds public
# inputs only, so a copy of any of these means the build context was wrong.
#
#   scripts/build-image/check-image.sh IMAGE
set -eu
image=${1:?usage: check-image.sh IMAGE}
container=$(docker create "$image")
trap 'docker rm -f "$container" >/dev/null' EXIT
found=$(docker export "$container" | tar -t 2>/dev/null \
  | grep -E '(^|/)(\.env[^/]*|google-services\.json|[^/]*-firebase-adminsdk-[^/]*\.json|[^/]*\.(key|pem|p8|p12|jks|mobileprovision)|fullcorpus)(/|$)' \
  | grep -vE '^(usr|etc|opt/(rustup|cargo|android-sdk|gradle)|work/node_modules|work/modules/veloqrs/rust/target|home)/' || true)
if [ -n "$found" ]; then
  echo "check-image: $image holds files a published image must not:" >&2
  printf '%s\n' "$found" | head -n 20 >&2
  exit 1
fi
# /home/build is the image's own user, not a path from the builder.
if docker image inspect "$image" --format '{{json .Config.Env}} {{json .Config.Cmd}} {{json .Config.Labels}}' \
  | grep -oE '(/home/[a-z][^"/]*|/Users/[^"/]*)' | grep -vx '/home/build' | grep . >/dev/null; then
  echo "check-image: $image carries a home path from the machine that built it" >&2
  exit 1
fi
echo "check-image: $image holds public inputs only"
