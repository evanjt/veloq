import Foundation
import Security

/// The credential the app wrote, read out of the shared keychain group.
///
/// The extension is a different bundle id, so it sees the item only through
/// the App Group both targets declare, which iOS also counts as a keychain
/// access group, and only
/// from the first unlock after boot, which is what
/// `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` buys. Before that first unlock every
/// read comes back empty and the extension posts what the server wrote, which
/// is the deliberate fallback for that one state.
///
/// Which of the two secrets to use is not decided here: both are handed to
/// the crate, which picks the way `AuthStore` picks.
struct VeloqCredentials {
  let accessToken: String?
  let apiKey: String?
  let athleteId: String

  /// The Garmin Personal key the athlete pasted, when there is one. Kept
  /// apart from the intervals.icu credential: a push has no use for it unless
  /// intervals.icu will not serve the ride, and its absence is not a reason to
  /// refuse the push.
  static func garminKey() -> String? {
    VeloqKeychain.string(for: "garmin_personal_key")
  }

  /// The key this install's activity pushes are sealed under, 64 hex
  /// characters, when the app has written one. It is kept through sign-out.
  static func pushKey() -> String? {
    VeloqKeychain.string(for: "veloq_push_key")
  }

  /// What the keychain says about the sign-in.
  enum Reading {
    case signedIn(VeloqCredentials)
    /// No athlete id is stored, or no secret beside it: the app signed out.
    case signedOut
    /// The keychain refused to answer, as it does before the first unlock
    /// after boot. Nothing is known about the sign-in.
    case unreadable
  }

  /// The sign-in the keychain holds, told apart from a keychain that would not
  /// answer. Only a definite "not found" for the athlete id is signed out; any
  /// other status leaves the sign-in unknown.
  static func reading() -> Reading {
    reading(
      athleteId: VeloqKeychain.lookup("intervals_athlete_id"),
      accessToken: VeloqKeychain.lookup("intervals_access_token"),
      apiKey: VeloqKeychain.lookup("intervals_api_key"))
  }

  static func reading(
    athleteId: VeloqKeychain.Lookup,
    accessToken: VeloqKeychain.Lookup,
    apiKey: VeloqKeychain.Lookup
  ) -> Reading {
    switch athleteId {
    case .unreadable: return .unreadable
    case .notFound: return .signedOut
    case .found(let athlete):
      if case .unreadable = accessToken { return .unreadable }
      if case .unreadable = apiKey { return .unreadable }
      let token = accessToken.value
      let key = apiKey.value
      if token == nil && key == nil { return .signedOut }
      return .signedIn(VeloqCredentials(accessToken: token, apiKey: key, athleteId: athlete))
    }
  }

  /// Nil when there is no athlete or no secret, or when the keychain would
  /// not answer: there is nothing to sync as.
  static func read() -> VeloqCredentials? {
    if case .signedIn(let credentials) = reading() { return credentials }
    return nil
  }
}

/// One keychain item, queried exactly the way `expo-secure-store` writes it.
///
/// The service carries the suffix the library appends for whether the item
/// needs authentication, and the three are tried in the order its own `get`
/// tries them, so an item written by an older version of the library still
/// reads. The account and the generic attribute are the key as raw bytes, not
/// as a string: that is what `SecureStoreModule.query` stores
/// (`node_modules/expo-secure-store/ios/SecureStoreModule.swift`), and a query
/// built with an `NSString` there matches nothing.
enum VeloqKeychain {
  /// The App Group id, which is also the access group: an App Group
  /// identifier is accepted as one without the team prefix, so no team id is
  /// pinned here or in `src/shared/app/credentialKeychain.ts`.
  static let accessGroup = "group.com.veloq.app"

  private static let services = ["app:no-auth", "app:auth", "app"]

  /// One key's answer: a value, a definite absence, or a keychain that
  /// would not answer (`errSecInteractionNotAllowed` before first unlock).
  enum Lookup: Equatable {
    case found(String)
    case notFound
    case unreadable

    var value: String? {
      if case .found(let value) = self { return value }
      return nil
    }
  }

  static func string(for key: String) -> String? {
    lookup(key).value
  }

  static func lookup(_ key: String) -> Lookup {
    let encoded = Data(key.utf8)
    var unreadable = false
    for service in services {
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrGeneric as String: encoded,
        kSecAttrAccount as String: encoded,
        kSecAttrAccessGroup as String: accessGroup,
        kSecMatchLimit as String: kSecMatchLimitOne,
        kSecReturnData as String: kCFBooleanTrue as Any,
      ]
      var item: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &item)
      if status != errSecSuccess {
        if status != errSecItemNotFound { unreadable = true }
        continue
      }
      guard let data = item as? Data, let value = String(data: data, encoding: .utf8)
      else { continue }
      let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty { return .found(trimmed) }
    }
    return unreadable ? .unreadable : .notFound
  }
}
