import ExpoModulesCore
import Foundation

/// Keeps a sealed backup's platform key in the synced keychain.
public final class VeloqPlatformKeyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqPlatformKey")

    // No public call says whether iCloud Keychain is on, so the nearest check
    // is an iCloud account signed in on this device. No account, or no answer, makes
    // no platform wrap. Either way the recovery key opens the backup.
    AsyncFunction("platformKeyAvailable") { () -> Bool in
      FileManager.default.ubiquityIdentityToken != nil
    }

    AsyncFunction("readPlatformKey") { (keyId: String) throws -> String? in
      try PlatformKeychain.read(keyId)
    }

    AsyncFunction("writePlatformKey") { (keyId: String, valueHex: String) -> Bool in
      PlatformKeychain.write(keyId, valueHex)
    }

    AsyncFunction("deletePlatformKey") { (keyId: String) throws in
      if !PlatformKeychain.delete(keyId) {
        throw Exception(
          name: "PlatformKeyDelete", description: "the keychain refused the delete",
          code: "ERR_PLATFORM_KEY_DELETE")
      }
    }
  }
}
