import Foundation

/// What one push says, out of the payload Expo sends.
///
/// The developer data rides in the top-level `body` key of the APNs payload,
/// which is where `expo-notifications` reads it from on this platform
/// (its `NotificationRecords.swift`), so the extension reads it from the same
/// place rather than inventing a second shape. A payload that names it at the
/// root is read too, since that is what `xcrun simctl push` hands over when a
/// fixture is written by hand.
struct VeloqPushPayload {
  /// The events worth fetching for. Every other type the worker sends is a
  /// wellness or fitness update with no activity behind it.
  private static let enrichable: Set<String> = ["ACTIVITY_UPLOADED", "ACTIVITY_ANALYZED"]

  let activityId: String
  let athleteId: String
  let eventType: String
  /// Whether the push came sealed under this install's push key, which the
  /// engine is told so that a plain one is refused once a sealed one opened.
  let sealed: Bool

  /// Nil when this push is not one to enrich, which the caller delivers
  /// unchanged. That is a wellness event, a payload with no activity id, or
  /// anything whose shape the extension does not recognise.
  init?(userInfo: [AnyHashable: Any], sealed: Bool = false) {
    let data = Self.payloadFields(userInfo)
    guard
      let eventType = data["event_type"] as? String,
      Self.enrichable.contains(eventType),
      let activityId = (data["activity_id"] as? String)?.trimmingCharacters(
        in: .whitespacesAndNewlines
      ),
      !activityId.isEmpty,
      let athleteId = (data["athlete_id"] as? String)?.trimmingCharacters(
        in: .whitespacesAndNewlines
      ),
      !athleteId.isEmpty
    else { return nil }
    self.activityId = activityId
    self.athleteId = athleteId
    self.eventType = eventType
    self.sealed = sealed
  }

  /// The sealed field as the engine's opener takes it, `{"v":1,"sealed":…}`,
  /// or nil for a plain push.
  static func sealedWire(userInfo: [AnyHashable: Any]) -> String? {
    let data = payloadFields(userInfo)
    guard let sealed = data["sealed"] as? String else { return nil }
    let version = (data["v"] as? NSNumber)?.intValue ?? Int(data["v"] as? String ?? "") ?? 0
    let wire: [String: Any] = ["v": version, "sealed": sealed]
    guard let json = try? JSONSerialization.data(withJSONObject: wire) else { return nil }
    return String(data: json, encoding: .utf8)
  }

  /// `userInfo` with the sealed field replaced by the fields it opened to, in
  /// the place the sealed one sat, so the entry delivered carries what a tap
  /// and the tray's replacement read. `opened` is the engine's JSON.
  static func userInfo(_ userInfo: [AnyHashable: Any], opening opened: String) -> [AnyHashable: Any]? {
    guard
      let data = opened.data(using: .utf8),
      let fields = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return nil }
    let readable = fields.filter { !($0.value is NSNull) }
    var written = userInfo
    if var body = userInfo["body"] as? [String: Any] {
      body.removeValue(forKey: "sealed")
      body.removeValue(forKey: "v")
      body.merge(readable) { _, opened in opened }
      written["body"] = body
    } else {
      written.removeValue(forKey: "sealed")
      written.removeValue(forKey: "v")
      for (key, value) in readable { written[key] = value }
    }
    return written
  }

  /// Whether this push is a link wake the page asked to show: the visible kind.
  /// A wake names no athlete and no activity, and a quiet wake has no alert, so
  /// it never reaches the extension. A wake with no kind is quiet.
  static func isVisibleLinkWake(userInfo: [AnyHashable: Any]) -> Bool {
    visibleLinkWakeId(userInfo: userInfo) != nil
  }

  /// The wake id of a visible link wake, which the engine answers a browser's
  /// name for, and nil for any other push.
  static func visibleLinkWakeId(userInfo: [AnyHashable: Any]) -> String? {
    let data = payloadFields(userInfo)
    guard
      data["event_type"] as? String == "LINK_WAKE",
      let wake = data["wake"] as? String,
      !wake.isEmpty,
      data["kind"] as? String == "visible"
    else { return nil }
    return wake
  }

  /// The activity a push names, from the same fields the initialiser reads, nil
  /// when it names none. Used to match the tray's entries against a ride.
  static func activityId(userInfo: [AnyHashable: Any]) -> String? {
    (payloadFields(userInfo)["activity_id"] as? String)?.trimmingCharacters(
      in: .whitespacesAndNewlines)
  }

  /// `userInfo` with the library key of the ride written beside the push's
  /// own fields, as `activityKey`, which the app's tap handler opens ahead of
  /// the push's id.
  static func userInfo(_ userInfo: [AnyHashable: Any], namingKey key: String) -> [AnyHashable: Any] {
    var named = userInfo
    if var body = userInfo["body"] as? [String: Any] {
      body["activityKey"] = key
      named["body"] = body
    } else {
      named["activityKey"] = key
    }
    return named
  }

  /// `userInfo` with every field that routes a tap to an activity removed, from
  /// the nested `body` and from the root, so a tap opens the app and not an
  /// activity this device does not hold.
  static func userInfo(withoutActivityRoute userInfo: [AnyHashable: Any]) -> [AnyHashable: Any] {
    let routing = ["activity_id", "activityId", "activityKey", "route"]
    var stripped = userInfo
    for key in routing { stripped.removeValue(forKey: key) }
    if var body = userInfo["body"] as? [String: Any] {
      for key in routing { body.removeValue(forKey: key) }
      stripped["body"] = body
    }
    return stripped
  }

  /// The payload's fields: the nested `body` when it has one, else the root.
  private static func payloadFields(_ userInfo: [AnyHashable: Any]) -> [String: Any] {
    (userInfo["body"] as? [String: Any]) ?? rootFields(userInfo)
  }

  private static func rootFields(_ userInfo: [AnyHashable: Any]) -> [String: Any] {
    var fields: [String: Any] = [:]
    for (key, value) in userInfo {
      if let key = key as? String { fields[key] = value }
    }
    return fields
  }
}
