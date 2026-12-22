import ExpoModulesCore
import Foundation

/// The app lock's phone-local store: whether it is on, how long to stay away before it asks, and
/// whether Veloq is locked now. The app's defaults are read synchronously, before the library
/// opens and before JavaScript runs, and are not part of a Veloq backup. The time is the
/// continuous clock, which keeps counting while the phone sleeps and cannot be set.
public final class VeloqAppLockModule: Module {
  private static let onKey = "veloq.appLock.on"
  private static let askAfterKey = "veloq.appLock.askAfterMs"
  private static let lockedKey = "veloq.appLock.locked"

  public func definition() -> ModuleDefinition {
    Name("VeloqAppLock")

    Function("getSettings") { () -> [String: Any] in
      let defaults = UserDefaults.standard
      return [
        "on": defaults.bool(forKey: Self.onKey),
        "askAfterMs": defaults.double(forKey: Self.askAfterKey),
      ]
    }

    Function("setSettings") { (on: Bool, askAfterMs: Double) in
      let defaults = UserDefaults.standard
      defaults.set(on, forKey: Self.onKey)
      defaults.set(askAfterMs, forKey: Self.askAfterKey)
    }

    Function("monotonicMs") { () -> Double in
      Double(clock_gettime_nsec_np(CLOCK_MONOTONIC)) / 1_000_000
    }

    Function("setLocked") { (locked: Bool) in
      UserDefaults.standard.set(locked, forKey: Self.lockedKey)
    }
  }
}
