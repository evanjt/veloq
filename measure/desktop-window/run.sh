#!/bin/sh
# Compares the Connect page in a browser, in the browser's own app window and in a native window
# around the system webview with a window that draws the same three screens itself. Builds all of
# it under WORK, prints the sizes, then times each start. Linux with Xvfb, chromium, WebKitGTK 4.1
# and Qt 6: WORK=/tmp/desktop-window ROUNDS=5 measure/desktop-window/run.sh
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
work="${WORK:-/tmp/desktop-window}"
mkdir -p "$work/qt"
cd "$here/../.."
node scripts/package-connect-page.mjs --dir "$work/page"
npx tsx "$here/answers.ts" "$work/answers.json"
export CARGO_TARGET_DIR="$work/target"
cargo build --quiet --release --manifest-path "$here/shell/Cargo.toml"
cargo build --quiet --release --manifest-path "$here/native/Cargo.toml"
(cd "$work/qt" && qmake6 "$here/qt/qt.pro" >/dev/null && make --quiet && strip qt-probe)
wc -c "$work/target/release/shell-probe" "$work/target/release/native-probe" "$work/qt/qt-probe"
python3 "$here/run.py" "$work" "${ROUNDS:-5}"
