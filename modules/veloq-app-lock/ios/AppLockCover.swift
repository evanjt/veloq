import UIKit

/// The app lock's cover on iPhone: one window above the window React Native puts alerts in
/// (`UIWindowLevelAlert + 1`), so it stays over sheets, full-window overlays and alerts alike. It is
/// shown from the application and scene notifications, which arrive with or without a scene life
/// cycle, and never becomes the key window, since alerts and presented controllers are placed on
/// the key window. [LockCover] decides when it shows. Everything here runs on the main thread.
final class AppLockCover {
  static let shared = AppLockCover()

  static let onKey = "veloq.appLock.on"
  static let askAfterKey = "veloq.appLock.askAfterMs"
  static let lockedKey = "veloq.appLock.locked"

  private var state: LockCover
  private var window: CoverWindow?
  private var observers: [NSObjectProtocol] = []

  private init() {
    let defaults = UserDefaults.standard
    state = LockCover(
      lockOn: defaults.bool(forKey: Self.onKey),
      locked: defaults.bool(forKey: Self.lockedKey)
    )
  }

  /// Starts listening, once, at launch.
  func start() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    let events: [(Notification.Name, (inout LockCover) -> Void)] = [
      (UIApplication.willResignActiveNotification, { $0.resignedActive() }),
      (UIScene.willDeactivateNotification, { $0.resignedActive() }),
      (UIApplication.didEnterBackgroundNotification, { $0.enteredBackground() }),
      (UIScene.didEnterBackgroundNotification, { $0.enteredBackground() }),
      (UIApplication.didBecomeActiveNotification, { $0.becameActive() }),
      (UIScene.didActivateNotification, { $0.becameActive() }),
    ]
    for (name, change) in events {
      observers.append(
        center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
          self?.apply(scene: note.object as? UIWindowScene, change)
        })
    }
  }

  /// Change the state from any thread and apply the result on the main thread.
  func update(_ change: @escaping (inout LockCover) -> Void) {
    DispatchQueue.main.async { [weak self] in self?.apply(scene: nil, change) }
  }

  private func apply(scene: UIWindowScene?, _ change: (inout LockCover) -> Void) {
    change(&state)
    if state.shows { show(in: scene) } else { window?.isHidden = true }
  }

  private func show(in scene: UIWindowScene?) {
    guard let scene = scene ?? window?.windowScene ?? Self.firstScene() else { return }
    let cover = window?.windowScene === scene ? window! : makeWindow(scene)
    guard cover.isHidden else { return }
    cover.isHidden = false
    if UIApplication.shared.applicationState == .active {
      UIAccessibility.post(notification: .screenChanged, argument: cover.rootViewController?.view)
    }
  }

  private func makeWindow(_ scene: UIWindowScene) -> CoverWindow {
    window?.isHidden = true
    let cover = CoverWindow(windowScene: scene)
    cover.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 2)
    cover.rootViewController = CoverViewController()
    cover.isHidden = true
    window = cover
    return cover
  }

  private static func firstScene() -> UIWindowScene? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
  }
}

/// A window that never takes key status, so nothing presented later is placed in it.
private final class CoverWindow: UIWindow {
  override var canBecomeKey: Bool { false }
}

/// The plain background of the app, modal to VoiceOver so nothing beneath is read out.
private final class CoverViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    view.accessibilityViewIsModal = true
  }
}
