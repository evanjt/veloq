import UserNotifications
import WidgetKit

/// The iOS half of the native push path.
///
/// APNs invokes this for every visible push carrying `mutable-content`, which
/// `oauth-proxy/src/pushMessages.ts` sets, and gives it about thirty seconds
/// to rewrite the notification before the system posts what the server sent.
/// That is the one wake iOS grants deterministically, a force-quit app
/// included, which is why the enrichment lives here rather than in the silent
/// data push the JavaScript task runs on: iOS throttles those and delivers
/// none after a force-quit.
///
/// The whole of the work is the crate's: open the database in the App Group
/// container, fetch and index the ride, ask for the sentence, and compose the
/// widget snapshot from the ride just stored. Every refusal on the way ends
/// the same, with the server's line rewritten to the recorded title from this
/// bundle's own catalogue, so it reads in the device's language rather than
/// the server's English. Only the engine's own refusal, notifications off or
/// another athlete, delivers what the server wrote unchanged. Every exit that
/// has a database path also records a failed run with its reason, where the
/// Developer Dashboard lists the runs. With no library in the container there
/// is nowhere to write, so no row then means the extension was not invoked or
/// there was no library.
final class NotificationService: UNNotificationServiceExtension {
  private var deliver: ((UNNotificationContent) -> Void)?
  private var original: UNNotificationContent?
  /// The enriched content once the engine has answered, held under `once`
  /// while the widget snapshot is written, so an expiry in that window posts it.
  private var enrichedContent: UNNotificationContent?
  private var activityId: String?
  private var isLinkWake = false
  private let once = NSLock()

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    deliver = contentHandler
    original = request.content

    // A visible link wake is not an activity and not a refusal: the server's
    // generic line is rewritten from this bundle's catalogue, in the device's
    // language, and nothing is recorded.
    if let wakeId = VeloqPushPayload.visibleLinkWakeId(userInfo: request.content.userInfo) {
      isLinkWake = true
      // Off the main thread, as the activity path is: opening the engine and
      // reading the link's name block. Any refusal on the way keeps the
      // general title.
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        self?.post(Self.linkWake(request.content, name: Self.linkName(wakeId: wakeId)))
      }
      return
    }

    // A sealed push is opened under this install's push key before anything
    // else reads it, and the opened fields are written into the entry that is
    // delivered, so a tap and the tray's replacement read them. One that does
    // not open keeps the server's fixed words: iOS will not let an extension
    // withhold a visible push, and nothing is fetched or routed for it.
    var incoming = request.content
    let sealedWire = VeloqPushPayload.sealedWire(userInfo: incoming.userInfo)
    if let sealedWire {
      guard
        let key = VeloqCredentials.pushKey(),
        let opened = VeloqPushEngine.openSealed(keyHex: key, wire: sealedWire),
        let userInfo = VeloqPushPayload.userInfo(incoming.userInfo, opening: opened),
        let rewritten = incoming.mutableCopy() as? UNMutableNotificationContent
      else {
        post(incoming)
        if let database = WidgetSnapshotFile.databasePath {
          VeloqPushEngine.recordRefusal(
            databasePath: database, activityId: nil, reason: "the sealed push did not open")
        }
        return
      }
      rewritten.userInfo = userInfo
      incoming = rewritten
      original = rewritten
    }

    let content: UNNotificationContent = incoming

    guard let push = VeloqPushPayload(userInfo: content.userInfo, sealed: sealedWire != nil) else {
      post(content)
      if let database = WidgetSnapshotFile.databasePath {
        let userInfo = content.userInfo
        let body = userInfo["body"] as? [String: Any]
        let reason = VeloqPushEngine.payloadReason(
          topLevelKeys: userInfo.keys.compactMap { $0 as? String },
          bodyKeys: body.map { Array($0.keys) }
        )
        VeloqPushEngine.recordRefusal(databasePath: database, activityId: nil, reason: reason)
      }
      return
    }

    activityId = push.activityId

    // Off the main thread, because every engine call blocks for its whole
    // duration and a fetch is a network round trip. The system calls
    // `serviceExtensionTimeWillExpire` on the main thread, and an extension
    // that blocked it would never hear the warning it exists to act on.
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      switch Self.enrich(content, with: push) {
      case .enriched(let enriched, let replacing):
        self?.hold(enriched)
        Self.refreshWidgets()
        if replacing {
          Self.clearTray(ofActivity: push.activityId) { self?.post(enriched) }
        } else {
          self?.post(enriched)
        }
      case .declined:
        self?.post(content)
      case .refused:
        self?.post(Self.unrouted(content))
      case .unanswered:
        self?.post(Self.fallback(content))
      case .signedOut:
        self?.post(Self.fallback(content, signedOut: true))
      }
    }
  }

  /// The last thirty seconds are up. Post the best content in hand: the
  /// enriched content when the engine answered and the widget write is what
  /// ran long, else the fallback over the server's line. Only the second is a
  /// failed run, recorded after, best effort, since the budget is spent.
  override func serviceExtensionTimeWillExpire() {
    once.lock()
    let answered = enrichedContent
    once.unlock()
    if isLinkWake {
      post(original.map { Self.linkWake($0, name: nil) } ?? UNMutableNotificationContent())
      return
    }
    post(answered ?? original.map { Self.fallback($0) } ?? UNMutableNotificationContent())
    if answered == nil, let database = WidgetSnapshotFile.databasePath {
      VeloqPushEngine.recordRefusal(
        databasePath: database, activityId: activityId, reason: "time ran out")
    }
  }

  private func hold(_ content: UNNotificationContent) {
    once.lock()
    enrichedContent = content
    once.unlock()
  }

  /// Answer APNs exactly once. Both the work and the expiry warning can
  /// arrive, and the system treats a second call as a programming error.
  private func post(_ content: UNNotificationContent) {
    once.lock()
    let handler = deliver
    deliver = nil
    once.unlock()
    handler?(content)
  }

  /// Remove the tray's entries for this ride, then call `done`, which posts the
  /// plain entry that replaces them. The entry being enriched is not delivered
  /// yet, so it is never among the entries read here.
  private static func clearTray(ofActivity activityId: String, then done: @escaping () -> Void) {
    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { notifications in
      let delivered = notifications.map {
        DeliveredEntry(identifier: $0.request.identifier, userInfo: $0.request.content.userInfo)
      }
      let identifiers = TrayReplacement.identifiers(naming: activityId, among: delivered)
      if !identifiers.isEmpty {
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
      }
      done()
    }
  }

  /// Rewrite the widget snapshot for the ride just stored, and have WidgetKit
  /// redraw from it. Without this the widgets show the form, fitness and latest
  /// ride from before this one until the app next opens. Called only once the
  /// engine has answered, since a refusal stored nothing. It runs before the
  /// post rather than after, because the system may suspend an extension as
  /// soon as it hands over its content, and the compose is a local read. A nil
  /// snapshot leaves the file the widgets have: an app that has never
  /// described the widget, or a sample library whose file is the app's to
  /// write.
  private static func refreshWidgets() {
    guard
      let snapshot = VeloqPushEngine.widgetSnapshot(),
      WidgetSnapshotFile.write(Data(snapshot.utf8))
    else { return }
    WidgetCenter.shared.reloadAllTimelines()
  }

  /// The server's line with the recorded title from this bundle's catalogue
  /// and no body, which is the engine's own fallback for a run that learned no
  /// ride name. The catalogue is generated at prebuild from the app's locale
  /// bundles, so the title needs neither the keychain nor the database.
  /// A signed-out device keeps no route either, so a tap opens the app and not
  /// an activity the library does not hold.
  static func fallback(
    _ content: UNNotificationContent, signedOut: Bool = false
  ) -> UNNotificationContent {
    guard let rewritten = content.mutableCopy() as? UNMutableNotificationContent else {
      return content
    }
    rewritten.title = String(localized: "Activity Recorded")
    rewritten.body = ""
    if signedOut {
      rewritten.userInfo = VeloqPushPayload.userInfo(withoutActivityRoute: rewritten.userInfo)
    }
    return rewritten
  }

  /// The server's words with no route, for a plain push refused once a sealed
  /// one has opened: a tap opens the app and not the activity it names.
  static func unrouted(_ content: UNNotificationContent) -> UNNotificationContent {
    guard let rewritten = content.mutableCopy() as? UNMutableNotificationContent else {
      return content
    }
    rewritten.userInfo = VeloqPushPayload.userInfo(withoutActivityRoute: rewritten.userInfo)
    return rewritten
  }

  /// The name of the linked browser a wake id belongs to, from the engine
  /// opened over the App Group database. Nil for every refusal on the way:
  /// no library, no credentials, an engine that would not open, an id no live
  /// link derives.
  private static func linkName(wakeId: String) -> String? {
    guard
      let database = WidgetSnapshotFile.databasePath,
      let credentials = VeloqCredentials.read(),
      VeloqPushEngine.prepare(databasePath: database, credentials: credentials).ready
    else { return nil }
    let name = VeloqPushEngine.wakeName(wakeId: wakeId)?.trimmingCharacters(
      in: .whitespacesAndNewlines)
    return name?.isEmpty == false ? name : nil
  }

  /// The server's generic line for a wake, rewritten from the catalogue: the
  /// title naming the browser when the engine named one, else the general one.
  private static func linkWake(
    _ content: UNNotificationContent, name: String?
  ) -> UNNotificationContent {
    guard let rewritten = content.mutableCopy() as? UNMutableNotificationContent else {
      return content
    }
    if let name {
      rewritten.title = String(localized: "Open Veloq to update {{name}}")
        .replacingOccurrences(of: "{{name}}", with: name)
    } else {
      rewritten.title = String(localized: "Open Veloq to update a linked browser")
    }
    rewritten.body = String(localized: "It has not been able to update for a day.")
    return rewritten
  }

  private enum Outcome {
    /// The sentence, or the stored title over the ride's name for a ride with
    /// nothing in it worth a sentence. `replacing` is the engine's `replace`:
    /// the tray's entries for the ride are cleared before this one is posted.
    case enriched(UNNotificationContent, replacing: Bool)
    /// The engine's own refusal: notifications switched off or an athlete who
    /// differs, and only those. A ride too old to be news is `enriched`, as a
    /// quiet entry. The server's line stands.
    case declined
    /// A plain push once this install has opened a sealed one: anyone holding
    /// the push token and the athlete id can send one. The server's line
    /// stands with no route, and nothing is fetched.
    case refused
    /// The engine could not answer: no library in the container yet, a
    /// keychain that would not answer, an engine that would not open, no
    /// answer at all or one that would not parse. The fallback replaces the
    /// server's line.
    case unanswered
    /// The app is signed out on this device: nothing is recorded, and the
    /// fallback is posted without the activity's route.
    case signedOut
  }

  /// The ride as Veloq knows it, or why there is none. Each refusal that has
  /// a database path is recorded with its reason.
  private static func enrich(
    _ content: UNNotificationContent,
    with push: VeloqPushPayload
  ) -> Outcome {
    guard let database = WidgetSnapshotFile.databasePath else { return .unanswered }
    func refuse(_ reason: String) -> Outcome {
      VeloqPushEngine.recordRefusal(
        databasePath: database, activityId: push.activityId, reason: reason)
      return .unanswered
    }

    let credentials: VeloqCredentials
    switch VeloqCredentials.reading() {
    case .signedIn(let found): credentials = found
    case .signedOut: return .signedOut
    case .unreadable: return refuse("the keychain answered nothing")
    }
    let prepared = VeloqPushEngine.prepare(databasePath: database, credentials: credentials)
    guard prepared.ready else {
      return refuse(prepared.refusal ?? "prepare refused")
    }
    guard VeloqPushEngine.admit(sealed: push.sealed) else {
      VeloqPushEngine.recordRefusal(
        databasePath: database, activityId: push.activityId,
        reason: "a plain push after a sealed one")
      return .refused
    }
    VeloqPushEngine.holdGarminKey(VeloqCredentials.garminKey())
    guard let answer = VeloqPushEngine.sentence(activityId: push.activityId, athleteId: push.athleteId, eventType: push.eventType)
    else { return refuse("the engine did not answer") }
    // The engine's own refusal, notifications off or another athlete, which it
    // records itself as a run.
    if VeloqSentence.skips(answer) { return .declined }
    guard
      let sentence = VeloqSentence(json: answer),
      let enriched = content.mutableCopy() as? UNMutableNotificationContent
    else { return refuse("the answer would not parse") }

    enriched.title = sentence.title
    enriched.body = sentence.body
    if let key = sentence.key {
      enriched.userInfo = VeloqPushPayload.userInfo(enriched.userInfo, namingKey: key)
    }
    if sentence.quiet {
      // The server's alert cannot be withheld, so it is rewritten: passive,
      // silent, and grouped so a bulk upload of old rides stacks as one.
      enriched.interruptionLevel = .passive
      enriched.sound = nil
      enriched.threadIdentifier = "veloq-older-activities"
    }
    return .enriched(enriched, replacing: TrayReplacement.requested(by: answer))
  }
}
