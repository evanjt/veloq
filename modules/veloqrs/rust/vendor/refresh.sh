#!/bin/sh
# Replaces vendor/lzma-rust2 and vendor/sevenz-rust2 with the named upstream releases, then
# applies patches/hash.patch, which routes SHA-256 through veloq-link and drops the
# examples, benches, tests and dev-dependencies the build does not use.
#
#   vendor/refresh.sh LZMA_VERSION SEVENZ_VERSION
set -eu
[ $# -eq 2 ] || { echo "usage: $0 LZMA_VERSION SEVENZ_VERSION" >&2; exit 2; }
lzma=$1
sevenz=$2
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/tree"

fetch() {
    curl -fsSL -o "$work/$1.crate" "https://static.crates.io/crates/$1/$1-$2.crate"
    tar -xzf "$work/$1.crate" -C "$work"
    mkdir "$work/tree/$1"
    cp -r "$work/$1-$2/Cargo.toml" "$work/$1-$2/src" "$work/$1-$2/LICENSE" "$work/tree/$1/"
}
fetch lzma-rust2 "$lzma"
fetch sevenz-rust2 "$sevenz"

# The BCJ2 encoder embeds this fixture from the crate's tests directory.
mkdir -p "$work/tree/lzma-rust2/tests/fixtures"
cp "$work/lzma-rust2-$lzma/tests/fixtures/bcj2-position.txt" "$work/tree/lzma-rust2/tests/fixtures/"

(cd "$work/tree" && patch -p1 --no-backup-if-mismatch <"$here/patches/hash.patch")

rm -rf "$here/lzma-rust2" "$here/sevenz-rust2"
cp -r "$work/tree/lzma-rust2" "$work/tree/sevenz-rust2" "$here/"
