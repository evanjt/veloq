import Foundation

/// One notification the tray holds, as the system reports it.
struct DeliveredEntry {
  let identifier: String
  let userInfo: [AnyHashable: Any]
}

/// What a `replace` answer clears from the tray before its plain entry is posted.
///
/// The engine marks the plain entry `"replace":true` when the tray holds a
/// highlight the ride's analysis no longer supports
/// (`modules/veloqrs/rust/veloqrs/src/push/runs.rs`, `Placement::Replace`). The
/// Android worker swaps the entry it holds. The iOS extension cannot withhold
/// the visible push it was handed, so it removes the ride's delivered entries
/// and posts the plain one.
enum TrayReplacement {
  /// Whether the engine's answer asks for the ride's entries to be cleared first.
  static func requested(by json: String) -> Bool {
    guard
      let data = json.data(using: .utf8),
      let fields = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { return false }
    return fields["replace"] as? Bool == true
  }

  /// The identifiers of the delivered entries whose payload names `activityId`,
  /// in the order given. An entry for another ride, or for no ride, is kept.
  static func identifiers(naming activityId: String, among delivered: [DeliveredEntry]) -> [String] {
    delivered.compactMap { entry in
      VeloqPushPayload.activityId(userInfo: entry.userInfo) == activityId ? entry.identifier : nil
    }
  }
}
