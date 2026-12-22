#!/bin/sh
# Build the probe for the simulator. Run on the Mac, in this directory.
set -e
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
rm -rf hklate.app && mkdir hklate.app
swiftc -O -sdk "$SDK" -target arm64-apple-ios17.0-simulator main.swift -o hklate.app/hklate \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker ent.plist \
  -framework HealthKit -framework CoreLocation
cp Info.plist hklate.app/Info.plist
codesign -f -s - hklate.app
