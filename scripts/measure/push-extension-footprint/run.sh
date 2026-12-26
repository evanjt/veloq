#!/usr/bin/env bash
# The physical footprint of the push extension's work, stage by stage, on a
# simulator, against a settled library.
#
#   VELOQ_API_KEY=... VELOQ_ATHLETE_ID=... \
#     scripts/measure/push-extension-footprint/run.sh <routes.db> <activity id>...
#
# Runs on a Mac with Xcode and the Rust iOS simulator target, from a copy of
# the tree with `stage-marks.patch` applied (the script applies it when it is
# not). `<routes.db>` is a library the engine of this tree settled, such as the
# one `modules/veloqrs/rust/veloqrs/examples/push_library_fixture.rs` builds,
# checkpointed into one file. Each activity id is one push the library has not
# seen, fetched from the network with the credential in the environment.
#
# The extension's own Swift is compiled unchanged into a host app beside the
# engine's static library, because `simctl push` never invokes a service
# extension. Each push runs in a fresh process against a fresh copy of the
# library. The patched engine calls the host at the end of each stage, and the
# host prints the footprint there and the peak since the stage before, sampled
# every half millisecond.
#
# The host is a plain simulator process, not an extension, and a simulator
# enforces no limit: the figures are what the work costs, to set against the
# limit a device enforces.
#
# The patch also announces a ride of any age, so the ladder and the sentence
# run for a ride older than the two days a push is news for.
#
# REPEATS is how many times each id is pushed (default 2). KEEP_SIMULATOR=1
# keeps the simulator. It makes a simulator of its own and uses no other.

set -euo pipefail

: "${VELOQ_API_KEY:?set VELOQ_API_KEY to an intervals.icu API key}"
: "${VELOQ_ATHLETE_ID:?set VELOQ_ATHLETE_ID to the athlete that key belongs to}"
[[ $# -ge 2 ]] || { sed -n '5,6p' "$0" >&2; exit 2; }

LIBRARY=$1
shift
REPEATS=${REPEATS:-2}

HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../../.." && pwd)
SOURCES="$ROOT/push/ios/VeloqPushExtension"
BUNDLE=com.example.pushfootprint
TEAM=ABCDE12345
GROUP=group.com.veloq.app
WORK="$ROOT/.measure"
mkdir -p "$WORK"

if ! grep -q veloq_measure_mark "$ROOT/modules/veloqrs/rust/veloqrs/src/push/mod.rs"; then
  (cd "$ROOT" && patch -p1 --forward <"$HERE/stage-marks.patch")
fi

echo "building the engine for the simulator"
node "$ROOT/modules/veloqrs/scripts/build-rust.js" ios --slice iphonesimulator:arm64 --out "$WORK/rust"

read -r DEVICE_TYPE RUNTIME < <(xcrun simctl list runtimes available -j | /usr/bin/python3 -c 'import json, sys
runtimes = [r for r in json.load(sys.stdin)["runtimes"] if r["platform"] == "iOS"]
runtimes.sort(key=lambda r: [int(x) for x in r["version"].split(".")], reverse=True)
for r in runtimes:
    phones = [d["identifier"] for d in r.get("supportedDeviceTypes", []) if "iPhone" in d["identifier"]]
    pro = [d for d in phones if d.endswith("Pro")] or phones
    if len(phones) > 1:
        print(pro[-1], r["identifier"])
        break')
[[ -n ${RUNTIME:-} ]] || { echo "error: no iOS simulator runtime with a phone" >&2; exit 1; }
echo "device $DEVICE_TYPE on $RUNTIME"
UDID=$(xcrun simctl create "push-extension-footprint" "$DEVICE_TYPE" "$RUNTIME")
cleanup() {
  xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
  if [[ ${KEEP_SIMULATOR:-0} != 1 ]]; then xcrun simctl delete "$UDID" || true; fi
}
trap cleanup EXIT
echo "simulator $UDID"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b >/dev/null

cat >"$WORK/main.swift" <<'SWIFT'
import Foundation
import Security
import UserNotifications

let environment = ProcessInfo.processInfo.environment
let arguments = Array(CommandLine.arguments.dropFirst())
let keys = ["intervals_athlete_id", "intervals_api_key", "intervals_access_token"]
let appAccessGroup = environment["VELOQ_APP_ACCESS_GROUP"] ?? ""

// expo-secure-store's query, as the app writes its credential.
func query(_ key: String, service: String) -> [String: Any] {
  let encoded = Data(key.utf8)
  return [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrGeneric as String: encoded,
    kSecAttrAccount as String: encoded,
    kSecAttrAccessGroup as String: appAccessGroup,
  ]
}

func clear() {
  for key in keys {
    for service in ["app:no-auth", "app:auth", "app"] {
      SecItemDelete(query(key, service: service) as CFDictionary)
    }
  }
}

func write(_ key: String, _ value: String) {
  var q = query(key, service: "app:no-auth")
  q[kSecValueData as String] = Data(value.utf8)
  q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
  print("  write \(key): status \(SecItemAdd(q as CFDictionary, nil))")
}

// The process's physical footprint, the figure an extension's limit is judged on.
func footprint() -> UInt64 {
  var info = task_vm_info_data_t()
  var count = mach_msg_type_number_t(
    MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
  let status = withUnsafeMutablePointer(to: &info) {
    $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
      task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
    }
  }
  return status == KERN_SUCCESS ? info.phys_footprint : 0
}

// Samples the footprint on its own thread, keeping the peak since it was last taken.
final class FootprintSampler {
  private let lock = NSLock()
  private var running = true
  private var peak: UInt64 = 0
  private(set) var overall: UInt64 = 0

  init() {
    let thread = Thread { [self] in
      while true {
        let now = footprint()
        lock.lock()
        if now > peak { peak = now }
        if now > overall { overall = now }
        let go = running
        lock.unlock()
        if !go { return }
        usleep(500)
      }
    }
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  func take(_ now: UInt64) -> UInt64 {
    lock.lock()
    let value = max(peak, now)
    if value > overall { overall = value }
    peak = 0
    lock.unlock()
    return value
  }

  func stop() {
    lock.lock()
    running = false
    lock.unlock()
  }
}

func mib(_ bytes: UInt64) -> String {
  String(format: "%.2f", Double(bytes) / 1_048_576)
}

let processStart = footprint()
var sampler: FootprintSampler?
var started = DispatchTime.now()
let markLock = NSLock()

func mark(_ label: String) {
  let now = footprint()
  let peak = sampler?.take(now) ?? now
  let ms = Double(DispatchTime.now().uptimeNanoseconds - started.uptimeNanoseconds) / 1e6
  markLock.lock()
  print("  stage | \(label) | \(String(format: "%.0f", ms)) ms | at \(mib(now)) | peak since last \(mib(peak))")
  markLock.unlock()
}

// The patched engine calls this at the end of each stage.
@_cdecl("veloq_measure_mark")
public func veloqMeasureMark(_ label: UnsafePointer<CChar>?) {
  mark(label.map { String(cString: $0) } ?? "?")
}

switch arguments.first ?? "" {
case "seed":
  clear()
  write("intervals_athlete_id", environment["VELOQ_ATHLETE_ID"] ?? "")
  write("intervals_api_key", environment["VELOQ_API_KEY"] ?? "")
  let read = VeloqCredentials.read()
  print("  the extension's read: \(read == nil ? "nothing" : "a credential")")

case "push":
  guard
    arguments.count > 1,
    let data = arguments[1].data(using: .utf8),
    let userInfo = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
  else {
    print("  push needs a JSON payload")
    exit(1)
  }
  let alert = (userInfo["aps"] as? [String: Any])?["alert"] as? [String: Any]
  let content = UNMutableNotificationContent()
  content.title = alert?["title"] as? String ?? ""
  content.body = alert?["body"] as? String ?? ""
  content.userInfo = userInfo
  let request = UNNotificationRequest(identifier: "measure", content: content, trigger: nil)

  print("  stage | process start | 0 ms | at \(mib(processStart)) | peak since last \(mib(processStart))")
  sampler = FootprintSampler()
  started = DispatchTime.now()
  mark("before didReceive")
  let done = DispatchSemaphore(value: 0)
  var posted: UNNotificationContent?
  let service = NotificationService()
  service.didReceive(request) { answer in
    posted = answer
    done.signal()
  }
  if done.wait(timeout: .now() + 60) == .timedOut {
    service.serviceExtensionTimeWillExpire()
    _ = done.wait(timeout: .now() + 5)
    print("  timed out")
  }
  mark("posted")
  sampler?.stop()
  print("  posted title: \(posted?.title.isEmpty == false ? "a title" : "(nothing)")")
  print("  posted body: \((posted?.body ?? "").count) characters")
  print("  overall peak: \(mib(sampler?.overall ?? 0))")

default:
  print("  unknown mode")
  exit(2)
}
SWIFT

# The entitlements the extension ships, with the invented app id in front, as
# the XML plist and the DER twin Xcode writes for a simulator build.
/usr/bin/python3 - "$SOURCES/VeloqPushExtension.entitlements" "$TEAM.$BUNDLE" "$WORK" <<'PY'
import plistlib, sys

source, app_id, out = sys.argv[1:]
with open(source, "rb") as f:
    entitlements = plistlib.load(f)
entitlements["application-identifier"] = app_id
with open(f"{out}/entitlements.xml", "wb") as f:
    plistlib.dump(entitlements, f)

def length(n):
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b

def tlv(tag, body):
    return bytes([tag]) + length(len(body)) + body

def value(v):
    if isinstance(v, str):
        return tlv(0x0C, v.encode())
    if isinstance(v, list):
        return tlv(0x30, b"".join(value(x) for x in v))
    raise SystemExit(f"unsupported entitlement value {v!r}")

pairs = sorted(tlv(0x30, value(k) + value(v)) for k, v in entitlements.items())
body = b"\x02\x01\x01" + tlv(0xB0, b"".join(pairs))
with open(f"{out}/entitlements.der", "wb") as f:
    f.write(bytes([0x70]) + length(len(body)) + body)
PY

APP="$WORK/Footprint.app"
rm -rf "$APP"
mkdir -p "$APP"
cat >"$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$BUNDLE</string>
<key>CFBundleExecutable</key><string>Footprint</string>
<key>CFBundleName</key><string>Footprint</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>MinimumOSVersion</key><string>17.0</string>
</dict></plist>
PLIST

SDK_VERSION=$(xcrun --sdk iphonesimulator --show-sdk-version)
echo "compiling the extension's Swift into the host"
xcrun -sdk iphonesimulator swiftc -O -swift-version 5 -target "arm64-apple-ios$SDK_VERSION-simulator" \
  -module-name Footprint \
  -import-objc-header "$SOURCES/VeloqPushExtension-Bridging-Header.h" \
  -L "$WORK/rust" -lveloqrs_ffi \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker "$WORK/entitlements.xml" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __ents_der -Xlinker "$WORK/entitlements.der" \
  "$SOURCES"/*.swift "$WORK/main.swift" -o "$APP/Footprint"
codesign -f -s - "$APP" >/dev/null 2>&1
xcrun simctl install "$UDID" "$APP"

APP_ACCESS_GROUP=$(sed -n "s/^export const KEYCHAIN_ACCESS_GROUP = '\(.*\)';$/\1/p" \
  "$ROOT/src/shared/app/credentialKeychain.ts")
[[ -n $APP_ACCESS_GROUP ]] || { echo "error: no KEYCHAIN_ACCESS_GROUP in credentialKeychain.ts" >&2; exit 1; }

run() {
  SIMCTL_CHILD_VELOQ_API_KEY=$VELOQ_API_KEY SIMCTL_CHILD_VELOQ_ATHLETE_ID=$VELOQ_ATHLETE_ID \
    SIMCTL_CHILD_VELOQ_APP_ACCESS_GROUP=$APP_ACCESS_GROUP SIMCTL_CHILD_VELOQ_MEASURE_FORCE_NEWS=1 \
    xcrun simctl launch --console-pty --terminate-running-process "$UDID" "$BUNDLE" "$@" 2>&1 |
    tr -d '\r' | grep -v "^$BUNDLE:"
}

CONTAINER=$(xcrun simctl get_app_container "$UDID" "$BUNDLE" "$GROUP")
DB="$CONTAINER/routes.db"

# What the app would have stored before a push: the athlete as the library's
# intervals.icu source, the switch on, the root locale's templates and a widget
# context.
SEEDED="$WORK/library-seeded.db"
ENGINE="$ROOT/modules/veloqrs/rust/veloqrs"
RELEASE_KEY=$(sed -n 's/^pub const RELEASE_KEY: &str = "\(.*\)";$/\1/p' "$ENGINE/src/notifications/templates.rs")
RELEASE=$(sed -n 's/^version = "\(.*\)"$/\1/p' "$ENGINE/Cargo.toml" | head -1)
[[ -n $RELEASE_KEY && -n $RELEASE ]] || { echo "error: no release key or version in the engine" >&2; exit 1; }
cp "$LIBRARY" "$SEEDED"
/usr/bin/python3 - "$SEEDED" "$VELOQ_ATHLETE_ID" "$ROOT/src/i18n/notificationTemplates.ts" \
  "$ROOT/src/i18n/locales/en-GB.json" "$RELEASE_KEY" "$RELEASE" <<'PY'
import json, re, sqlite3, sys

db, athlete, keys_file, bundle_file, release_key, release = sys.argv[1:]
keys_source = open(keys_file).read()
keys = re.findall(r"'([\w.]+)'", keys_source.split("NOTIFICATION_TEMPLATE_KEYS = [", 1)[1].split("]", 1)[0])
bundle = json.load(open(bundle_file))

def resolve(key):
    value = bundle
    for part in key.split("."):
        value = value[part]
    return value

templates = {"locale": "en-GB", "templates": {k: resolve(k) for k in sorted(keys)}}
# The bundle names the release it was stored by, and one from another release is not read.
templates["templates"][release_key] = release
conn = sqlite3.connect(db)
for key, value in [
    ("__athlete_id", athlete),
    ("veloq-notification-preferences", json.dumps({"enabled": True})),
    ("__notification_templates", json.dumps(templates, separators=(",", ":"))),
    ("__widget_context", json.dumps({"locale": "en-GB"})),
]:
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )
conn.execute(
    "INSERT INTO library_sources (kind, scheme, account_ref, enabled, added_at)"
    " VALUES ('intervals', 'api_key', ?, 1, strftime('%s', 'now'))"
    " ON CONFLICT(kind) DO UPDATE SET account_ref = excluded.account_ref, enabled = 1",
    (athlete,),
)
conn.commit()
counts = [conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in ("activities", "sections", "route_groups")]
print(f"library: {counts[0]} activities, {counts[1]} sections, {counts[2]} routes, {len(keys)} templates")
PY

# What the push left for this ride: the sections it was attached to, the size
# of the route it joined, and the run row.
after_push() {
  /usr/bin/python3 - "$DB" "$1" <<'PY'
import sqlite3, sys

conn = sqlite3.connect(sys.argv[1])
ride = sys.argv[2]
def one(sql, *args):
    try:
        row = conn.execute(sql, args).fetchone()
        return row[0] if row else None
    except sqlite3.Error as e:
        return f"({e})"
points = one("SELECT CAST(distance_meters AS INTEGER) FROM activities WHERE id = ?", ride)
sections = one("SELECT COUNT(DISTINCT section_id) FROM section_activities WHERE activity_id = ?", ride)
laps = one("SELECT COUNT(*) FROM section_activities WHERE activity_id = ?", ride)
members = one(
    "SELECT COUNT(*) FROM activity_matches WHERE route_id ="
    " (SELECT route_id FROM activity_matches WHERE activity_id = ?)", ride)
print(f"  ride: {points} m, {sections} sections in {laps} laps, a route of {members} members")
for outcome, detail in conn.execute(
    "SELECT outcome, detail FROM push_runs ORDER BY id DESC LIMIT 1"):
    print(f"  run: {outcome} {detail or ''}")
PY
}

# The APNs payload for a message `buildPushMessages` writes.
payload() {
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --input-type=module - "$ROOT/oauth-proxy/src/pushMessages.ts" \
    ACTIVITY_UPLOADED "$1" "$VELOQ_ATHLETE_ID" <<'JS'
const [source, type, activity, athlete] = process.argv.slice(2);
const { buildPushMessages, pushDataFor } = await import(source);
const event = { type, athlete_id: athlete, activity: { id: activity } };
const [visible] = buildPushMessages("token", pushDataFor(event), { title: "Activity Recorded", body: "New activity received" }, "ios");
process.stdout.write(JSON.stringify({
  aps: { alert: { title: visible.title, body: visible.body }, "mutable-content": 1 },
  body: visible.data,
}));
JS
}

echo
echo "== seed the keychain"
run seed

n=0
for id in "$@"; do
  n=$((n + 1))
  for repeat in $(seq 1 "$REPEATS"); do
    echo
    echo "== push $n, repeat $repeat"
    rm -f "$DB" "$DB-wal" "$DB-shm" "$CONTAINER/widget-snapshot.json"
    cp "$SEEDED" "$DB"
    run push "$(payload "$id")"
    after_push "$id"
  done
done
