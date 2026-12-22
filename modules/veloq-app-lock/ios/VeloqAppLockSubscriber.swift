import ExpoModulesCore
import UIKit

/// Starts the app lock's cover at launch, before JavaScript runs, so the first time the app leaves
/// is already covered.
public final class VeloqAppLockSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    AppLockCover.shared.start()
    return true
  }
}
