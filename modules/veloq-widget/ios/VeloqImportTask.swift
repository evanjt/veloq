import BackgroundTasks
import ExpoModulesCore
import UIKit
import UserNotifications

/// Carries a running import through the app leaving the front.
///
/// iOS suspends the app and the import thread waits at its next engine call
/// until the app returns. A processing task is the window the system grants
/// for longer work, so the app asks for one when it goes to the background
/// with a pick being copied or scanned, or a job running. When it is granted, the engine wakes for the window,
/// the job goes on, and the outcome is posted as a local notification. A run
/// the system never grants is taken up at the next launch.
///
/// Nothing is decided here: the engine's `veloq_import_progress` says whether
/// the job runs and how far it is, and this file only schedules, polls and
/// posts.
public final class VeloqImportSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // A handler has to be registered before launch finishes, or the system
    // terminates the app when it delivers the task.
    VeloqImportTask.register()
    return false
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    VeloqImportTask.scheduleIfRunning()
  }
}

enum VeloqImportTask {
  /// The identifier `BGTaskSchedulerPermittedIdentifiers` lists in the Info.plist
  /// as `$(PRODUCT_BUNDLE_IDENTIFIER).import`.
  static let identifier = (Bundle.main.bundleIdentifier ?? "com.veloq.app") + ".import"

  private static let textsKey = "veloq.import.noticeTexts"
  private static let preparingLock = NSLock()
  private static var preparingHeld = false
  private static let outcomeNotificationId = "veloq.import.outcome"
  private static let pollSeconds: TimeInterval = 1
  private static let quietDeadlineMs: UInt32 = 5_000
  private static let expiredQuietDeadlineMs: UInt32 = 1_000

  /// Keep the texts the outcome is posted with. They are the athlete's
  /// language as JavaScript resolved it, and nothing here can resolve it again.
  static func keep(_ texts: [String: String]) {
    UserDefaults.standard.set(texts, forKey: textsKey)
  }

  private static func texts() -> [String: String]? {
    UserDefaults.standard.dictionary(forKey: textsKey) as? [String: String]
  }

  /// Held from before a pick's copy until its scan has ended, so the task is
  /// asked for between the copy, the scan and the preview, when nothing reads
  /// as running.
  static func setPreparing(_ held: Bool) {
    preparingLock.lock()
    preparingHeld = held
    preparingLock.unlock()
  }

  private static var isPreparing: Bool {
    preparingLock.lock()
    defer { preparingLock.unlock() }
    return preparingHeld
  }

  /// Whether a copy, a scan or a job is under way, from the engine's `read`.
  private static func busy(_ read: [String: Any]?) -> Bool {
    let phase = read?["phase"] as? String
    return phase == "running" || phase == "scanning" || isPreparing
      || VeloqImportStage.shared.isActive
  }

  static func register() {
    BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { task in
      guard let processing = task as? BGProcessingTask else {
        task.setTaskCompleted(success: false)
        return
      }
      run(processing)
    }
  }

  /// Request the task when a copy, a scan or a job runs and its texts are
  /// kept. The read is a database read, so it is made off the main thread.
  static func scheduleIfRunning() {
    guard texts() != nil else { return }
    DispatchQueue.global(qos: .utility).async {
      guard busy(progress()) else { return }
      schedule()
    }
  }

  private static func schedule() {
    let request = BGProcessingTaskRequest(identifier: identifier)
    request.requiresNetworkConnectivity = false
    request.requiresExternalPower = false
    do {
      try BGTaskScheduler.shared.submit(request)
    } catch {
      NSLog("[import] the background task could not be requested: \(error)")
    }
  }

  /// The engine's reading of the job, or nil when it gave none.
  private static func progress() -> [String: Any]? {
    guard let raw = veloq_import_progress() else { return nil }
    defer { veloq_push_string_free(raw) }
    return try? JSONSerialization.jsonObject(with: Data(String(cString: raw).utf8))
      as? [String: Any]
  }

  private static func run(_ task: BGProcessingTask) {
    let finish = ImportOneShot()
    // Taken before the expiry handler can run, so whoever claims the finish
    // gives back a hold that exists, once.
    guard veloq_engine_resume_for_wake() else {
      task.setTaskCompleted(success: false)
      return
    }
    task.expirationHandler = {
      // Out of time: stop the engine writing before the system suspends the
      // app, ask for another window and say the run was cut short.
      if finish.claim() {
        VeloqWidgetRefreshTask.quietEngineIfInBackground(
          deadlineMs: expiredQuietDeadlineMs, stopNow: true)
        schedule()
        task.setTaskCompleted(success: false)
      }
    }

    DispatchQueue.global(qos: .utility).async {
      var last = progress()
      while busy(last) {
        Thread.sleep(forTimeInterval: pollSeconds)
        if finish.isClaimed { return }
        last = progress()
      }
      guard finish.claim() else { return }
      let phase = last?["phase"] as? String
      if phase == "done" || phase == "stopped", let last { postOutcome(last, done: phase == "done") }
      if !busy(last) { UserDefaults.standard.removeObject(forKey: textsKey) }
      VeloqWidgetRefreshTask.quietEngineIfInBackground(deadlineMs: quietDeadlineMs)
      task.setTaskCompleted(success: true)
    }
  }

  private static func postOutcome(_ read: [String: Any], done: Bool) {
    guard let texts = texts() else { return }
    let content = UNMutableNotificationContent()
    content.title = (done ? texts["done"] : texts["stopped"]) ?? ""
    content.body = counts(texts["counts"] ?? "", read)
    let request = UNNotificationRequest(
      identifier: outcomeNotificationId, content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request) { error in
      if let error { NSLog("[import] the outcome could not be posted: \(error)") }
    }
  }

  private static func counts(_ template: String, _ read: [String: Any]) -> String {
    template
      .replacingOccurrences(of: "{stored}", with: String((read["stored"] as? Int) ?? 0))
      .replacingOccurrences(of: "{seen}", with: String((read["seen"] as? Int) ?? 0))
  }
}

/// Whichever of the worker and the expiry handler claims it first acts: the
/// system treats a second completion as a programming error.
private final class ImportOneShot {
  private let lock = NSLock()
  private var claimed = false

  var isClaimed: Bool {
    lock.lock()
    defer { lock.unlock() }
    return claimed
  }

  func claim() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if claimed { return false }
    claimed = true
    return true
  }
}
