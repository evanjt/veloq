#!/usr/bin/env sh
# Remove the Xcode DerivedData directories this checkout's iOS builds wrote.
#
#   scripts/lib/ios-build-cleanup.sh [<checkout root>]
#
# Every checkout's Xcode project has a DerivedData directory named by a hash of
# its workspace path, and the info.plist in it records which workspace owns it.
# Only directories whose workspace sits in <root>/ios are removed whole, so a
# checkout still building elsewhere keeps its own. A directory with no readable
# owner is left alone. Linux, which has no DerivedData, does nothing.
set -eu

[ "$(uname -s)" = Darwin ] || exit 0

root=$(cd "${1:-$(dirname "$0")/../..}" && pwd -P)
ios_dir=$root/ios

workspace_of() {
  plist=$1/info.plist
  [ -f "$plist" ] || return 0
  if command -v plutil >/dev/null 2>&1; then
    plutil -extract WorkspacePath raw -o - "$plist" 2>/dev/null && return 0
  fi
  sed -n '/<key>WorkspacePath<\/key>/{n;s/.*<string>\(.*\)<\/string>.*/\1/p;}' "$plist"
}

for derived in "$HOME"/Library/Developer/Xcode/DerivedData/VeloqDev-* \
  "$HOME"/Library/Developer/Xcode/DerivedData/Veloq-*; do
  [ -d "$derived" ] || continue
  workspace=$(workspace_of "$derived")
  [ -n "$workspace" ] || continue
  [ "$(dirname "$workspace")" = "$ios_dir" ] || continue
  rm -rf "$derived"
done
