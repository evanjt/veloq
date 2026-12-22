import ExpoModulesCore
import Foundation

/// The app lock's phone-local store: whether it is on, how long to stay away before it asks, and
/// whether Veloq is locked now. The app's defaults are read synchronously, before the library
/// opens and before JavaScript runs, and are not part of a Veloq backup. The time is the
/// continuous clock, which keeps counting while the phone sleeps and cannot be set. Each change
/// also reaches `AppLockCover`, which owns the cover over the app's picture.
public final class VeloqAppLockModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqAppLock")

    Function("getSettings") { () -> [String: Any] in
      let defaults = UserDefaults.standard
      return [
        "on": defaults.bool(forKey: AppLockCover.onKey),
        "askAfterMs": defaults.double(forKey: AppLockCover.askAfterKey),
      ]
    }

    Function("setSettings") { (on: Bool, askAfterMs: Double) in
      let defaults = UserDefaults.standard
      defaults.set(on, forKey: AppLockCover.onKey)
      defaults.set(askAfterMs, forKey: AppLockCover.askAfterKey)
      AppLockCover.shared.update { $0.settings(on: on) }
    }

    Function("monotonicMs") { () -> Double in
      Double(clock_gettime_nsec_np(CLOCK_MONOTONIC)) / 1_000_000
    }

    Function("setLocked") { (locked: Bool) in
      UserDefaults.standard.set(locked, forKey: AppLockCover.lockedKey)
      AppLockCover.shared.update { $0.verdict(locked: locked) }
    }

    Function("setRecorderInFront") { (inFront: Bool) in
      AppLockCover.shared.update { $0.recorder(inFront: inFront) }
    }

    Function("hidePicture") { (reason: String, on: Bool) in
      AppLockCover.shared.update { $0.picture(reason: reason, on: on) }
    }

    Function("setLockScreenShown") { (shown: Bool) in
      AppLockCover.shared.update { $0.lockScreen(shown: shown) }
    }

    // The cover leaves the athlete's own screenshots alone on iPhone.
    Function("screenshotsBlockedWhileOn") { () -> Bool in false }
  }
}
