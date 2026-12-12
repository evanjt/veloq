import ExpoModulesCore
import UIKit

/// Offers a username and password to the system's save-password prompt,
/// through a form holding the credential.
public final class VeloqPasswordSaveModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqPasswordSave")

    // "saved" once the athlete confirms the form, "cancelled" when they
    // dismiss it, and "refused" when no view controller can present it.
    AsyncFunction("savePasswordCredential") { (username: String, password: String, promise: Promise) in
      DispatchQueue.main.async {
        guard let presenter = Self.topViewController() else {
          promise.resolve("refused")
          return
        }
        let form = SavePasswordForm(username: username, password: password) { result in
          promise.resolve(result)
        }
        presenter.present(form, animated: true)
      }
    }
  }

  private static func topViewController() -> UIViewController? {
    let scene = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    var top = scene?.keyWindow?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}
