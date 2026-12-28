import ExpoModulesCore
import Foundation

/// Sets `NSURLIsExcludedFromBackupKey` on a path.
///
/// The attribute lives on the file system node, so a directory carries it for
/// everything beneath, and a directory made afresh starts without it. The
/// caller sets it each launch for that reason. A missing path is created here
/// as a directory: the tile store makes it on the first write, and an
/// attribute set before that write is the only way the first tile is covered.
/// A path that exists is marked as it stands, so a regular file is marked
/// rather than refused. `excludeExistingFromBackup` is the call for a file,
/// and never creates anything.
/// The answer is the attribute read back, not whether the write threw: a write
/// that succeeds on a node that then reads as included is the failure the
/// caller wants to hear about.
public final class VeloqBackupExclusionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqBackupExclusion")

    Function("excludeFromBackup") { (path: String) throws -> Bool in
      let url = URL(fileURLWithPath: path)
      if !FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      }
      return try Self.exclude(url)
    }

    // A file listed a moment ago can be gone by now, and a directory made in
    // its place would sit under its name, so a missing path is nil here.
    Function("excludeExistingFromBackup") { (path: String) throws -> Bool? in
      let url = URL(fileURLWithPath: path)
      guard FileManager.default.fileExists(atPath: url.path) else { return nil }
      return try Self.exclude(url)
    }
  }

  private static func exclude(_ path: URL) throws -> Bool {
    var url = path
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    values.fileProtection = .completeUntilFirstUserAuthentication
    try url.setResourceValues(values)
    let read = try url.resourceValues(forKeys: [.isExcludedFromBackupKey])
    return read.isExcludedFromBackup ?? false
  }
}
