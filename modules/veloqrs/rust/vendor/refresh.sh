#!/bin/sh
# Replaces vendor/lzma-rust2 and vendor/sevenz-rust2 with the named upstream releases, then
# applies every file in patches/ in name order: hash.patch routes SHA-256 through veloq-link
# and drops the examples, benches, tests and dev-dependencies the build does not use,
# reader-checksum.patch lets a 7z block go on after a checksum failure the caller has seen, and
# notes.patch marks each changed source. Each download is checked against upstream.sha256 first.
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
    want=$(awk -v f="$1-$2.crate" '$2 == f { print $1 }' "$here/upstream.sha256")
    [ -n "$want" ] || { echo "$1-$2.crate has no recorded SHA-256 in upstream.sha256" >&2; exit 1; }
    got=$(sha256sum "$work/$1.crate" | awk '{ print $1 }')
    [ "$got" = "$want" ] || { echo "$1-$2.crate is $got, upstream.sha256 records $want" >&2; exit 1; }
    tar -xzf "$work/$1.crate" -C "$work"
    mkdir "$work/tree/$1"
    cp -r "$work/$1-$2/Cargo.toml" "$work/$1-$2/src" "$work/$1-$2/LICENSE" "$work/tree/$1/"
}
fetch lzma-rust2 "$lzma"
fetch sevenz-rust2 "$sevenz"

# The BCJ2 encoder embeds this fixture from the crate's tests directory.
mkdir -p "$work/tree/lzma-rust2/tests/fixtures"
cp "$work/lzma-rust2-$lzma/tests/fixtures/bcj2-position.txt" "$work/tree/lzma-rust2/tests/fixtures/"

for patch_file in "$here"/patches/*.patch; do
    (cd "$work/tree" && patch -p1 --no-backup-if-mismatch <"$patch_file")
done

rm -rf "$here/lzma-rust2" "$here/sevenz-rust2"
cp -r "$work/tree/lzma-rust2" "$work/tree/sevenz-rust2" "$here/"
