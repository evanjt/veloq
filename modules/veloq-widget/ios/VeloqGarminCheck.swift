import CryptoKit
import Foundation
import Security
import UserNotifications

/// The background Garmin check, run by the widget-refresh task before it
/// composes the snapshot, so a ride the check stores is on the widget it then
/// draws.
///
/// A Garmin-only library has no webhook to wake it. The engine decides
/// everything: whether the check is wanted (ride alerts on and the check
/// chosen; otherwise it answers `off` and sends nothing), what is new, and
/// which entries are owed. This file opens the engine, hands it the key and
/// the token kept from the last check, keeps the token it answers, and posts
/// each owed entry before confirming it, so a post the process does not live
/// to make stays owed. Neither the key nor the token is ever logged.
enum VeloqGarminCheck {
  /// Inside the system's half minute for an app refresh, with the widget's own
  /// pull still to run after it.
  private static let deadlineMs: UInt32 = 10_000

  /// How long a post waits for the notification centre before it is not confirmed.
  private static let postWait: DispatchTimeInterval = .seconds(3)

  static func run(databasePath: String) {
    guard let key = VeloqCredentials.garminKey() else {
      VeloqGarminToken.clear()
      return
    }
    guard databasePath.withCString({ veloq_engine_open($0) }) else { return }
    key.withCString { veloq_push_hold_garmin_key($0) }
    let kept = VeloqGarminToken.read(for: key)
    let answer: String? = withOptionalCString(kept) { token in
      guard let raw = veloq_garmin_check(token, deadlineMs) else { return nil }
      defer { veloq_push_string_free(raw) }
      return String(cString: raw)
    }
    guard
      let answer,
      let object = try? JSONSerialization.jsonObject(with: Data(answer.utf8)) as? [String: Any]
    else {
      NSLog("[garmin] the background check gave no answer")
      return
    }
    if let token = object["token"] as? String, !token.isEmpty {
      VeloqGarminToken.write(token, for: key)
    }
    var posted = 0
    for entry in (object["owed"] as? [[String: Any]]) ?? [] {
      guard
        let id = entry["key"] as? String, !id.isEmpty,
        let title = entry["title"] as? String, !title.isEmpty
      else { continue }
      let body = entry["body"] as? String ?? ""
      guard
        post(
          id: id, title: title, body: body,
          libraryId: entry["libraryId"] as? String)
      else { continue }
      id.withCString { k in
        title.withCString { t in body.withCString { b in veloq_garmin_confirm_posted(k, t, b) } }
      }
      posted += 1
    }
    if let notice = object["notice"] as? [String: Any],
      let id = notice["key"] as? String, !id.isEmpty,
      let title = notice["title"] as? String, !title.isEmpty
    {
      let body = notice["body"] as? String ?? ""
      if postNotice(
        title: title, body: body, libraryId: notice["libraryId"] as? String)
      {
        id.withCString { k in
          title.withCString { t in body.withCString { b in veloq_garmin_confirm_posted(k, t, b) } }
        }
        posted += 1
      }
    }
    NSLog("[garmin] background check: \(object["outcome"] as? String ?? "?"), \(posted) posted")
  }

  /// The entry the app posts for the same ride: the same identifier, so a second
  /// post replaces the first, and the same route, so a tap opens the ride.
  private static func post(id: String, title: String, body: String, libraryId: String?) -> Bool {
    var info: [String: Any] = ["route": "/activity/\(id)", "activityId": id]
    if let libraryId, !libraryId.isEmpty { info["libraryId"] = libraryId }
    return add(identifier: "activity-\(id)", title: title, body: body, userInfo: info)
  }

  /// The refusal notice: its tap opens the Garmin connector.
  private static func postNotice(title: String, body: String, libraryId: String?) -> Bool {
    var info: [String: Any] = ["route": "/garmin-connector"]
    if let libraryId, !libraryId.isEmpty { info["libraryId"] = libraryId }
    return add(identifier: "garmin-key-refused", title: title, body: body, userInfo: info)
  }

  private static func add(identifier: String, title: String, body: String, userInfo: [String: Any])
    -> Bool
  {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    content.userInfo = userInfo
    let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
    let done = DispatchSemaphore(value: 0)
    var added = false
    UNUserNotificationCenter.current().add(request) { error in
      if let error { NSLog("[garmin] an entry could not be posted: \(error)") }
      added = error == nil
      done.signal()
    }
    return done.wait(timeout: .now() + postWait) == .success && added
  }

  private static func withOptionalCString<R>(
    _ value: String?, _ body: (UnsafePointer<CChar>?) -> R
  ) -> R {
    guard let value else { return body(nil) }
    return value.withCString { body($0) }
  }
}

/// The Garmin token one check keeps for the next, in this app's keychain, with
/// the digest of the key it was exchanged for. A token kept for another key
/// belongs to whichever Garmin account that key opened, so it is never handed
/// back.
enum VeloqGarminToken {
  private static let service = "veloq-garmin-check"
  private static let account = "token"

  static func read(for key: String) -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecMatchLimit as String: kSecMatchLimitOne,
      kSecReturnData as String: kCFBooleanTrue as Any,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data,
      let kept = try? JSONSerialization.jsonObject(with: data) as? [String: String],
      kept["forKey"] == fingerprint(key)
    else { return nil }
    return kept["token"]
  }

  static func write(_ token: String, for key: String) {
    guard
      let data = try? JSONSerialization.data(withJSONObject: [
        "token": token, "forKey": fingerprint(key),
      ])
    else { return }
    clear()
    let item: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecValueData as String: data,
    ]
    let status = SecItemAdd(item as CFDictionary, nil)
    if status != errSecSuccess { NSLog("[garmin] the token could not be kept: \(status)") }
  }

  static func clear() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    SecItemDelete(query as CFDictionary)
  }

  private static func fingerprint(_ key: String) -> String {
    SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
  }
}
