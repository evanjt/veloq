import ExpoModulesCore
import Foundation

/// The backup folder the athlete picked, held by a bookmark from one launch to
/// the next, and its files.
public final class VeloqBackupFolderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqBackupFolder")

    // Every call that takes the bookmark answers with `bookmark` set
    // only when the system reported it stale, and the caller keeps that one.
    // A coordinated copy or listing in a cloud folder waits until the files
    // download, so those three run off the JavaScript thread.
    Function("bookmarkFolder") { (uri: String) throws -> String in
      guard let url = URL(string: uri), url.isFileURL else {
        throw Self.unavailable("not a file URL")
      }
      return try makeFolderBookmark(url).base64EncodedString()
    }

    // Opens a bookmarked folder for the rest of the process, as the picker's own grant does,
    // so a walk of its tree on the JavaScript side can read it. Answers the folder's URL.
    Function("openBookmarkedFolder") { (bookmark: String) throws -> [String: Any] in
      guard let data = Data(base64Encoded: bookmark) else {
        throw Self.unavailable("the bookmark is not base64")
      }
      do {
        let (url, refreshed) = try holdBookmarkedFolder(data)
        var answer = Self.answer(refreshed)
        answer["uri"] = url.absoluteString
        return answer
      } catch let error as FolderUnavailable {
        throw Self.unavailable(error.detail)
      }
    }

    AsyncFunction("writeToBookmarkedFolder") {
      (bookmark: String, from: String, name: String, replace: Bool) throws -> [String: Any] in
      let (_, refreshed) = try Self.inFolder(bookmark) {
        try copyIntoFolder($0, from: from, name: name, replace: replace)
      }
      return Self.answer(refreshed)
    }

    // Whether the folder is in iCloud Drive, read inside the same scoped access the other calls take.
    AsyncFunction("isFolderUbiquitous") { (bookmark: String) throws -> [String: Any] in
      let (ubiquitous, refreshed) = try Self.inFolder(bookmark) { folderIsUbiquitous($0) }
      var answer = Self.answer(refreshed)
      answer["ubiquitous"] = ubiquitous
      return answer
    }

    // Whether the folder is on the phone's own storage rather than in iCloud Drive or another provider.
    AsyncFunction("isFolderOnPhone") { (bookmark: String) throws -> [String: Any] in
      let (onPhone, refreshed) = try Self.inFolder(bookmark) { folderIsOnPhone($0) }
      var answer = Self.answer(refreshed)
      answer["onPhone"] = onPhone
      return answer
    }

    AsyncFunction("listBookmarkedFolder") { (bookmark: String) throws -> [String: Any] in
      let (files, refreshed) = try Self.inFolder(bookmark) { try listFolder($0) }
      var answer = Self.answer(refreshed)
      answer["files"] = files.map { ["name": $0.name, "size": $0.size] as [String: Any] }
      return answer
    }

    AsyncFunction("deleteFromBookmarkedFolder") {
      (bookmark: String, name: String) throws -> [String: Any] in
      let (_, refreshed) = try Self.inFolder(bookmark) { try deleteFromFolder($0, name: name) }
      return Self.answer(refreshed)
    }

    AsyncFunction("readFromBookmarkedFolder") {
      (bookmark: String, name: String, to: String) throws -> [String: Any] in
      let (_, refreshed) = try Self.inFolder(bookmark) {
        try copyOutOfFolder($0, name: name, to: to)
      }
      return Self.answer(refreshed)
    }
  }

  private static func inFolder<T>(_ bookmark: String, _ body: (URL) throws -> T) throws -> (
    T, Data?
  ) {
    guard let data = Data(base64Encoded: bookmark) else {
      throw unavailable("the bookmark is not base64")
    }
    do {
      return try withBookmarkedFolder(data, body)
    } catch let error as FolderUnavailable {
      throw unavailable(error.detail)
    }
  }

  private static func answer(_ refreshed: Data?) -> [String: Any] {
    guard let refreshed else { return [:] }
    return ["bookmark": refreshed.base64EncodedString()]
  }

  /// The JavaScript side reads this code as "choose the folder again".
  private static func unavailable(_ detail: String) -> Exception {
    Exception(name: "FolderUnavailable", description: detail, code: "ERR_FOLDER_UNAVAILABLE")
  }
}
