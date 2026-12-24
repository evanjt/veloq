import Foundation
import UIKit

/// The system's background time, as a copy asks for it. The closures are the
/// only route to `UIApplication`, so a test can stand in for the system and see
/// each task begun and ended. The system calls `expired` later, on its own
/// queue, and never from inside `begin`.
struct BackgroundTime {
  /// Begin a task that `expired` is told of when the system's time runs out,
  /// and answer its id, or nil when the system grants none.
  let begin: (_ name: String, _ expired: @escaping () -> Void) -> Int?
  /// End the task begun with this id.
  let end: (_ id: Int) -> Void

  static let system = BackgroundTime(
    begin: { name, expired in
      let task = UIApplication.shared.beginBackgroundTask(
        withName: name, expirationHandler: expired)
      return task == .invalid ? nil : task.rawValue
    },
    end: { id in
      UIApplication.shared.endBackgroundTask(UIBackgroundTaskIdentifier(rawValue: id))
    })
}

/// The copy of a pick into the app's staging directory, made here so it can
/// be counted and stopped.
///
/// A file from the document picker arrives in the app's own temporary
/// directory, and is moved, which costs nothing. A file under a picked folder
/// belongs to the athlete and is copied a block at a time. One copy runs at a
/// time. It counts the bytes against the pick's size and the files against
/// those found, which the import screen reads, and stops at its next block
/// once cancelled. The app asks for background time while it copies, so
/// leaving the app does not freeze a copy part way. When the system ends that
/// time first, the task is ended and the copy waits with the app, carrying on
/// if the app comes back.
final class VeloqImportStage {
  static let shared = VeloqImportStage()

  private static let taskName = "veloq-import-stage"

  enum Failure: Error {
    case cancelled
    case busy
    case outsideStaging(String)
    case unreadable(String)
  }

  private struct Source {
    let url: URL
    let name: String
    let size: Int64
  }

  private static let block = 256 * 1024

  private let background: BackgroundTime
  private let lock = NSLock()
  private var active = false
  private var cancelled = false
  private var openTask: Int?
  private var bytes: Int64 = 0
  private var totalBytes: Int64 = 0
  private var files = 0
  private var totalFiles = 0

  init(background: BackgroundTime = .system) {
    self.background = background
  }

  var isActive: Bool {
    lock.lock()
    defer { lock.unlock() }
    return active
  }

  /// The copy in hand, or nil when none runs.
  func progress() -> [String: Any]? {
    lock.lock()
    defer { lock.unlock() }
    guard active else { return nil }
    return [
      "bytes": Double(bytes),
      "totalBytes": Double(totalBytes),
      "files": files,
      "totalFiles": totalFiles,
    ]
  }

  /// Stop the running copy at its next block; `copy` then throws `cancelled`.
  func cancel() {
    lock.lock()
    cancelled = true
    lock.unlock()
  }

  private var isCancelled: Bool {
    lock.lock()
    defer { lock.unlock() }
    return cancelled
  }

  /// Ask for background time for the copy. The task is begun under the lock,
  /// so an expiry finds its id. The expiry ends the task and nothing else: the
  /// copy's thread is suspended with the app and carries on if the app returns.
  private func beginTask() {
    lock.lock()
    defer { lock.unlock() }
    openTask = background.begin(Self.taskName) { [weak self] in
      self?.endTask()
    }
  }

  /// End the task once, whichever of the copy's end and the system's expiry
  /// gets here first.
  private func endTask() {
    lock.lock()
    let id = openTask
    openTask = nil
    lock.unlock()
    if let id = id { background.end(id) }
  }

  private func add(bytes count: Int64) {
    lock.lock()
    bytes += count
    lock.unlock()
  }

  private func fileDone() {
    lock.lock()
    files += 1
    lock.unlock()
  }

  /// Copy each source, a dictionary of `uri`, `name` (its path under `dir`)
  /// and `size` (0 when unknown), into `dir`, a `file://` directory made here.
  /// Blocks until the copy ends.
  func copy(_ sources: [[String: Any]], into dir: String) throws {
    lock.lock()
    if active {
      lock.unlock()
      throw Failure.busy
    }
    active = true
    cancelled = false
    bytes = 0
    files = 0
    lock.unlock()

    beginTask()
    defer {
      endTask()
      lock.lock()
      active = false
      lock.unlock()
    }

    let picked = sources.compactMap { source -> Source? in
      guard let uri = source["uri"] as? String, let url = URL(string: uri),
        let name = source["name"] as? String
      else { return nil }
      let given = (source["size"] as? NSNumber)?.int64Value ?? 0
      return Source(url: url, name: name, size: given > 0 ? given : Self.size(of: url))
    }
    lock.lock()
    totalBytes = picked.reduce(0) { $0 + $1.size }
    totalFiles = picked.count
    lock.unlock()

    let manager = FileManager.default
    guard let rootUrl = URL(string: dir) else { throw Failure.outsideStaging(dir) }
    let root = rootUrl.standardizedFileURL
    try manager.createDirectory(at: root, withIntermediateDirectories: true)
    let temporary = URL(fileURLWithPath: NSTemporaryDirectory()).resolvingSymlinksInPath().path

    for source in picked {
      if isCancelled { throw Failure.cancelled }
      let target = root.appendingPathComponent(source.name).standardizedFileURL
      // A name is a path below the staging directory, never one that climbs out of it.
      guard !source.name.isEmpty, target.path.hasPrefix(root.path + "/") else {
        throw Failure.outsideStaging(source.name)
      }
      try manager.createDirectory(
        at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
      let from = source.url.resolvingSymlinksInPath()
      if from.path.hasPrefix(temporary.hasSuffix("/") ? temporary : temporary + "/") {
        // The picker's own copy is the app's to move.
        try manager.moveItem(at: from, to: target)
        add(bytes: source.size)
      } else {
        try copyBlocks(from: from, to: target)
      }
      fileDone()
    }
  }

  private func copyBlocks(from: URL, to: URL) throws {
    guard let input = InputStream(url: from) else { throw Failure.unreadable(from.path) }
    guard let output = OutputStream(url: to, append: false) else {
      throw Failure.unreadable(to.path)
    }
    input.open()
    output.open()
    defer {
      input.close()
      output.close()
    }
    var buffer = [UInt8](repeating: 0, count: Self.block)
    while true {
      if isCancelled { throw Failure.cancelled }
      let read = input.read(&buffer, maxLength: buffer.count)
      if read < 0 { throw input.streamError ?? Failure.unreadable(from.path) }
      if read == 0 { break }
      var written = 0
      while written < read {
        let wrote = buffer.withUnsafeBufferPointer {
          output.write($0.baseAddress! + written, maxLength: read - written)
        }
        if wrote <= 0 { throw output.streamError ?? Failure.unreadable(to.path) }
        written += wrote
      }
      add(bytes: Int64(read))
    }
  }

  /// The file's size, or 0 when it cannot be read.
  private static func size(of url: URL) -> Int64 {
    let values = try? url.resourceValues(forKeys: [.fileSizeKey])
    return Int64(values?.fileSize ?? 0)
  }
}
