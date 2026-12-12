#!/bin/sh
# Typechecks src/shared/app/useDonation.ts against an unpacked react-native-iap and
# react-native-nitro-modules pair, without touching node_modules.
# Usage: typecheck.sh <unpacked-iap-dir> <unpacked-nitro-dir>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
out=$(mktemp -d)
cat > "$out/tsconfig.json" <<JSON
{
  "extends": "$root/tsconfig.json",
  "compilerOptions": {
    "noEmit": true,
    "composite": false,
    "incremental": false,
    "baseUrl": "$root",
    "typeRoots": ["$root/node_modules/@types"],
    "paths": {
      "@/*": ["src/*"],
      "react-native-iap": ["$1"],
      "react-native-nitro-modules": ["$2"],
      "*": ["node_modules/*"]
    }
  },
  "include": [],
  "files": ["$root/src/shared/app/useDonation.ts"]
}
JSON
"$root/node_modules/.bin/tsc" -p "$out/tsconfig.json" --listFiles > "$out/log" 2>&1 || true
echo "resolved iap from: $(grep -m1 "react-native-iap.*/index.d.ts" "$out/log" || echo NOT RESOLVED)"
grep -E "error TS" "$out/log" | grep -E "useDonation|react-native-iap|nitro" || echo "clean: no error in useDonation.ts or the pair"
echo "total errors: $(grep -c "error TS" "$out/log" || true); useDonation listed: $(grep -c "shared/app/useDonation.ts" "$out/log")"
grep "error TS" "$out/log" | head -3
rm -rf "$out"
