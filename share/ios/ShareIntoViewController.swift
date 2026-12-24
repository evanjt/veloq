import UIKit
import Social
import UniformTypeIdentifiers

/// The folder under the App Group root that holds the copies. The app reads
/// the same name to know a copy is its own to delete.
private let sharedIntoFolder = "shared-into"

/// The start of the text payload that carries the count of files that could not be copied.
/// The app reads the same prefix.
private let failedSharePrefix = "veloq-share-failed:"

/// What became of one shared item: copied, no file at all (a link), or a file that could not be copied.
private enum CopyOutcome {
  case copied(SharePayload)
  case noFile
  case failed
}

/// The share extension: copies every shared file into the App Group and opens
/// the app, which reads the files from there and decides what each one is.
///
/// Nothing is decoded here. An extension runs under a tight memory cap, so each
/// file is copied from the system's own file representation and never read
/// into memory, which keeps a large zip of rides within it.
///
/// The App Group root holds the library and the widget snapshot, so each file
/// goes into a folder of its own under `shared-into`, named for that copy
/// alone. A shared file can then never replace a file the app keeps there, nor
/// two shared files of one name each other. The app deletes the folder once it
/// has taken the file.
class ShareIntoViewController: SLComposeServiceViewController {
  private var hostAppScheme: String {
    guard let scheme = Bundle.main.object(forInfoDictionaryKey: "MainTargetUrlScheme") as? String
    else {
      fatalError("The share extension's Info.plist names no app scheme")
    }
    return scheme
  }

  private var appGroupId: String {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "AppGroupId") as? String else {
      fatalError("The share extension's Info.plist names no app group")
    }
    return group
  }

  override func didSelectPost() {
    handleShare()
  }

  override func viewWillAppear(_ animated: Bool) {
    handleShare()
    super.viewWillAppear(animated)
  }

  private var handled = false

  private func handleShare() {
    guard !handled else { return }
    handled = true
    let items = extensionContext?.inputItems as? [NSExtensionItem] ?? []
    let providers = items.flatMap { $0.attachments ?? [] }
    let group = appGroupId
    Task {
      var payloads: [SharePayload] = []
      var failed = 0
      for provider in providers {
        switch await copySharedFile(provider, appGroupId: group) {
        case .copied(let payload): payloads.append(payload)
        case .failed: failed += 1
        case .noFile: break
        }
      }
      if payloads.isEmpty {
        // A share of links alone is no failure. A share whose copies failed ends with a word.
        if failed > 0 { await refuse(failed: failed) } else { finish() }
        return
      }
      // The count of the files lost rides beside the copies, and the app names it.
      if failed > 0 { payloads.append(failedCountPayload(failed)) }
      guard saveToUserDefaults(payloads) else {
        await refuse(failed: failed + payloads.count)
        return
      }
      openParentApp()
    }
  }

  private func finish() {
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }

  /// Tell the athlete nothing was copied, then end the share as cancelled.
  @MainActor
  private func refuse(failed: Int) async {
    let alert = UIAlertController(
      title: "Not shared",
      message: failed == 1
        ? "Veloq could not copy the file. Check there is free space and try again."
        : "Veloq could not copy the files. Check there is free space and try again.",
      preferredStyle: .alert)
    await withCheckedContinuation { continuation in
      alert.addAction(
        UIAlertAction(title: "OK", style: .default) { _ in continuation.resume() })
      present(alert, animated: true)
    }
    extensionContext?.cancelRequest(
      withError: NSError(domain: "ShareInto", code: 1, userInfo: nil))
  }

  /// A text payload the app reads as the count of files that could not be copied.
  private func failedCountPayload(_ count: Int) -> SharePayload {
    SharePayload(
      type: .text,
      value: "\(failedSharePrefix)\(count)",
      mimeType: "text/plain",
      metadata: ShareMetadata(originalName: "", size: nil))
  }

  /// False when the group's defaults or the encoding failed, so nothing was stored.
  private func saveToUserDefaults(_ payloads: [SharePayload]) -> Bool {
    guard let defaults = UserDefaults(suiteName: appGroupId) else { return false }
    // A share the app has not taken yet keeps its place: the new payloads follow it.
    let waiting =
      defaults.data(forKey: SHARE_INTO_DEFAULTS_KEY)
      .flatMap { try? JSONDecoder().decode([SharePayload].self, from: $0) } ?? []
    guard let encoded = try? JSONEncoder().encode(waiting + payloads) else { return false }
    defaults.set(encoded, forKey: SHARE_INTO_DEFAULTS_KEY)
    return true
  }

  /// Open the app on its share link, which the app reads as files waiting in
  /// the App Group. An extension has no `UIApplication.shared`, so the link is
  /// opened through the application found on the responder chain.
  @MainActor
  private func openParentApp() {
    if let url = URL(string: "\(hostAppScheme)://expo-sharing") {
      var responder: UIResponder? = self
      while let current = responder {
        if let application = current as? UIApplication {
          application.open(url, options: [:], completionHandler: nil)
          break
        }
        responder = current.next
      }
    }
    extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
  }
}

/// The type the provider's file is read as: the first it registers that is
/// data, so a GPX registered as XML is copied as the file it is, not as text.
/// A link is data too, and is not a file.
private func sharedDataType(of provider: NSItemProvider) -> String? {
  provider.registeredTypeIdentifiers.first { identifier in
    guard let type = UTType(identifier) else { return false }
    return type.conforms(to: .data) && !type.conforms(to: .url)
  }
}

/// Copy one shared file into its own folder in the App Group. `noFile` when the
/// provider carries no file, such as a link or a line of text, and `failed` when
/// it carries one that could not be copied, a missing App Group included.
private func copySharedFile(_ provider: NSItemProvider, appGroupId: String) async
  -> CopyOutcome
{
  guard let identifier = sharedDataType(of: provider) else { return .noFile }
  guard
    let container = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: appGroupId)
  else { return .failed }
  let folder =
    container
    .appendingPathComponent(sharedIntoFolder, isDirectory: true)
    .appendingPathComponent(UUID().uuidString, isDirectory: true)
  let suggested = provider.suggestedName

  return await withCheckedContinuation { continuation in
    // The system's copy exists only until this handler returns, so the copy
    // into the App Group is made inside it.
    _ = provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, _ in
      guard let url else {
        continuation.resume(returning: .failed)
        return
      }
      let name = keptFileName(suggested: suggested, source: url)
      let destination = folder.appendingPathComponent(name, isDirectory: false)
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: url, to: destination)
      } catch {
        try? FileManager.default.removeItem(at: folder)
        continuation.resume(returning: .failed)
        return
      }
      let size =
        (try? FileManager.default.attributesOfItem(atPath: destination.path)[.size]) as? Int
      let mimeType =
        UTType(filenameExtension: destination.pathExtension)?.preferredMIMEType
        ?? "application/octet-stream"
      continuation.resume(
        returning: .copied(
          SharePayload(
            type: .file,
            value: destination.absoluteString,
            mimeType: mimeType,
            metadata: ShareMetadata(originalName: name, size: size))))
    }
  }
}

/// The name the file is kept under: the one the sharing app gave it, with the
/// extension of the system's copy when that name carries none.
private func keptFileName(suggested: String?, source: URL) -> String {
  let base = suggested?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  let name = base.isEmpty ? source.lastPathComponent : base
  let safe = name.replacingOccurrences(of: "/", with: "_").replacingOccurrences(
    of: ":", with: "_")
  let sourceExtension = source.pathExtension
  if sourceExtension.isEmpty || !(safe as NSString).pathExtension.isEmpty {
    return safe.isEmpty ? UUID().uuidString : safe
  }
  return "\(safe).\(sourceExtension)"
}
