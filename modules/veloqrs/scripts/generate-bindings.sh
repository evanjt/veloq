#!/bin/bash
# Regenerate the committed UniFFI bindings from the host library.
# Exported signatures and doc comments both affect UniFFI checksums.
# A debug host build carries the same metadata as release and is far quicker.
# This is the one generator: CI and the merge gate run it through npm run ffi:generate.
set -euo pipefail

cd "$(dirname "$0")/.."
MODULE_DIR=$(pwd)
OUTPUT_DIR="$MODULE_DIR"
if [ "$#" -gt 0 ]; then
  if [ "$#" -ne 2 ] || [ "$1" != '--out-dir' ]; then
    echo 'Usage: generate-bindings.sh [--out-dir <module-output-directory>]' >&2
    exit 1
  fi
  mkdir -p "$2"
  OUTPUT_DIR=$(cd "$2" && pwd)
fi

# The generator npx resolves must be the one the lockfile records. A stale
# install can reject keys in uniffi.toml or emit bindings unlike the committed
# ones, and either way the old generated files stay in place, so refuse before
# building or writing anything. Paths are walked as node resolves them, without
# following the node_modules symlink a worktree shares with the main checkout.
node - "$MODULE_DIR" <<'NODE'
const fs = require('fs');
const path = require('path');
const name = 'uniffi-bindgen-react-native';
const nearest = (start, relative) => {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, relative))) return dir;
    if (dir === path.dirname(dir)) return null;
  }
};
const refuse = (reason) => {
  console.error(`${reason}. Run npm ci at the repository root before generating bindings.`);
  process.exit(1);
};
const installDir = nearest(process.argv[2], path.join('node_modules', name, 'package.json'));
if (!installDir) refuse(`${name} is not installed`);
const lockDir = nearest(process.argv[2], 'package-lock.json');
if (!lockDir) refuse('No package-lock.json records which generator to run');
const installed = JSON.parse(
  fs.readFileSync(path.join(installDir, 'node_modules', name, 'package.json'), 'utf8')
).version;
const key = path.relative(lockDir, path.join(installDir, 'node_modules', name)).split(path.sep).join('/');
const packages = JSON.parse(fs.readFileSync(path.join(lockDir, 'package-lock.json'), 'utf8')).packages || {};
const locked = packages[key] && packages[key].version;
if (!locked) refuse(`package-lock.json records no ${name} at ${key}`);
if (installed !== locked) refuse(`${name} ${installed} is installed but package-lock.json records ${locked}`);
NODE

# The C++ is formatted here with clang-format, as CI's verify-bindings job installs it,
# so a machine without it refuses before building anything rather than leaving
# unformatted bindings for the freshness check to find.
command -v clang-format >/dev/null || {
  echo 'generate-bindings: clang-format is not installed; it formats the C++ bindings' >&2
  exit 1
}

# One debug host library per Rust source on this machine, built here only when
# no tree has built it yet.
LIBRARY=$("$MODULE_DIR/scripts/host-library.sh")
cd rust
# --no-format leaves the generator's TypeScript and C++ unformatted, so each file
# is formatted once, below, rather than by the generator and again here.
npx uniffi-bindgen-react-native generate jsi bindings \
  "$LIBRARY" --library --no-format \
  --ts-dir "$OUTPUT_DIR/src/generated" --cpp-dir "$OUTPUT_DIR/cpp/generated"

cd "$MODULE_DIR"
# oxfmt, pinned in the root package.json, at the width the bindings are committed at.
npx oxfmt -c "$MODULE_DIR/scripts/oxfmt-bindings.json" \
  "$OUTPUT_DIR/src/generated/veloqrs.ts" "$OUTPUT_DIR/src/generated/veloqrs-ffi.ts"
clang-format -i --style=file --fallback-style=LLVM \
  "$OUTPUT_DIR/cpp/generated/veloqrs.cpp" "$OUTPUT_DIR/cpp/generated/veloqrs.hpp"
cd "$OUTPUT_DIR"
"$MODULE_DIR/scripts/fix-generated.sh"
