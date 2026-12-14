import Foundation
import Security

/// The platform key in the keychain: the 32-byte key that opens a sealed backup
/// on a new phone without a typed secret, held as its hex text.
///
/// The item is synchronizable, so iCloud Keychain carries it to the athlete's
/// other devices and to a restored phone, and it is readable after the first
/// unlock, which a background backup run needs. It is never `ThisDeviceOnly`,
/// which would stop it leaving the device. A lookup and a delete match items
/// whether or not they synchronize, so a delete removes every synced copy.
enum PlatformKeychain {
  static let service = "fit.veloq.platform-key"

  /// What a call to the keychain answered that is not a success or a missing item.
  struct Failure: Error {
    let status: OSStatus
  }

  static func query(_ keyId: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: keyId,
      kSecAttrSynchronizable as String: kSecAttrSynchronizableAny,
    ]
  }

  static func read(_ keyId: String) throws -> String? {
    var request = query(keyId)
    request[kSecReturnData as String] = true
    request[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = found as? Data else { throw Failure(status: status) }
    return String(data: data, encoding: .utf8)
  }

  /// Replaces an entry of that id, so a second write leaves one item.
  static func write(_ keyId: String, _ valueHex: String) -> Bool {
    _ = delete(keyId)
    var item = query(keyId)
    item[kSecAttrSynchronizable as String] = kCFBooleanTrue
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    item[kSecValueData as String] = Data(valueHex.utf8)
    return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
  }

  @discardableResult
  static func delete(_ keyId: String) -> Bool {
    let status = SecItemDelete(query(keyId) as CFDictionary)
    return status == errSecSuccess || status == errSecItemNotFound
  }
}
