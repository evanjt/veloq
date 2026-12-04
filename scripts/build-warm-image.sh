#!/bin/sh
# Build the warm layer of the build image from a clean checkout, and tag it by
# the native fingerprint of what it holds, which is the tag
# `scripts/in-build-container.sh` looks for.
#
#   scripts/build-warm-image.sh [--base IMAGE] [--keep N]
#
# Run it from a clean checkout of main with its submodules, such as the land
# gate's tree after a landing. It refuses a tree with edits, because the tag
# would then name something the image does not hold. IMAGE is the layer to build
# on: the published dependency layer, or the toolchain layer built from
# scripts/build-image/toolchain.Dockerfile; unset, the toolchain layer for this
# tree's pins. The newest N warm tags are kept (two by default) and each older
# one is removed unless a container still uses it, which Docker refuses.
set -eu
cd "$(git rev-parse --show-toplevel)"

base=
keep=2
while [ "$#" -gt 0 ]; do
  case $1 in
    --base) base=${2:?--base takes an image}; shift 2 ;;
    --keep) keep=${2:?--keep takes a count}; shift 2 ;;
    *) echo "usage: $0 [--base IMAGE] [--keep N]" >&2; exit 2 ;;
  esac
done

if [ -n "$(git status --porcelain --untracked-files=no)" ] ||
  [ -n "$(git submodule foreach --quiet --recursive 'git status --porcelain --untracked-files=no')" ]; then
  echo "build-warm-image: the tree has edits, so a tag would name what the image does not hold" >&2
  exit 1
fi

fingerprint=$(node scripts/native-build-cache.js fingerprint)
tag=veloq-build:warm-$fingerprint

if [ -z "$base" ]; then
  pins=$(node -e "const l=require('./scripts/lib/build-container.js');process.stdout.write(l.toolchainTag(process.cwd(), l.TOOLCHAIN_PINS))")
  base=veloq-build:toolchain-$pins
  if ! docker image inspect "$base" >/dev/null 2>&1; then
    docker build -f scripts/build-image/toolchain.Dockerfile \
      --build-arg "NODE_MAJOR=$(cat .nvmrc)" -t "$base" .
  fi
fi

if docker image inspect "$tag" >/dev/null 2>&1; then
  echo "build-warm-image: $tag is already built"
else
  docker build -f scripts/build-image/warm.Dockerfile --build-arg "BASE=$base" -t "$tag" .
fi

docker image ls veloq-build --format '{{.CreatedAt}}|{{.Repository}}:{{.Tag}}' |
  grep '|veloq-build:warm-' | sort -r | cut -d'|' -f2 | tail -n "+$((keep + 1))" |
  while IFS= read -r old; do
    [ "$old" = "$tag" ] || docker image rm "$old" >/dev/null 2>&1 || true
  done
echo "build-warm-image: $tag"
