import Foundation

/// A bookmarked folder that cannot be used: the bookmark no longer resolves,
/// or it resolves to something that is not a folder the app can open. The
/// athlete has to choose the folder again, so the caller reports it as such.
struct FolderUnavailable: Error {
  let detail: String
}

/// A bookmark of a folder the document picker returned.
///
/// The picker's grant lasts only as long as the process, so a backup on a later
/// launch reaches the folder only through a bookmark made while that grant is
/// held. On iOS a bookmark made inside the grant carries it when resolved.
func makeFolderBookmark(_ folder: URL) throws -> Data {
  let accessed = folder.startAccessingSecurityScopedResource()
  defer { if accessed { folder.stopAccessingSecurityScopedResource() } }
  return try folder.bookmarkData(
    options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
}

/// Resolve a bookmark and open its folder for the length of `body`.
///
/// Returns what `body` returned and, when the system reports the bookmark
/// stale, a fresh one made while the folder is open, which the caller keeps in
/// place of the old. A folder that moved resolves to its new place.
func withBookmarkedFolder<T>(_ bookmark: Data, _ body: (URL) throws -> T) throws -> (T, Data?) {
  var stale = false
  let folder: URL
  do {
    folder = try URL(
      resolvingBookmarkData: bookmark, options: [], relativeTo: nil,
      bookmarkDataIsStale: &stale)
  } catch {
    throw FolderUnavailable(detail: error.localizedDescription)
  }
  let accessed = folder.startAccessingSecurityScopedResource()
  defer { if accessed { folder.stopAccessingSecurityScopedResource() } }

  var isDirectory: ObjCBool = false
  guard FileManager.default.fileExists(atPath: folder.path, isDirectory: &isDirectory),
    isDirectory.boolValue
  else {
    throw FolderUnavailable(detail: "the folder no longer exists")
  }
  // A folder outside the app's container opens only through its grant.
  guard accessed || FileManager.default.isReadableFile(atPath: folder.path) else {
    throw FolderUnavailable(detail: "the folder's access grant could not be taken")
  }

  let refreshed =
    stale
    ? try? folder.bookmarkData(
      options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
    : nil
  return (try body(folder), refreshed)
}

/// Resolve a bookmark and open its folder for the rest of the process, which is as long as the
/// picker's own grant lasts. Returns the folder and, when the system reports the bookmark stale, a
/// fresh one to keep in its place.
func holdBookmarkedFolder(_ bookmark: Data) throws -> (URL, Data?) {
  var stale = false
  let folder: URL
  do {
    folder = try URL(
      resolvingBookmarkData: bookmark, options: [], relativeTo: nil,
      bookmarkDataIsStale: &stale)
  } catch {
    throw FolderUnavailable(detail: error.localizedDescription)
  }
  let accessed = folder.startAccessingSecurityScopedResource()
  var isDirectory: ObjCBool = false
  guard FileManager.default.fileExists(atPath: folder.path, isDirectory: &isDirectory),
    isDirectory.boolValue
  else {
    if accessed { folder.stopAccessingSecurityScopedResource() }
    throw FolderUnavailable(detail: "the folder no longer exists")
  }
  guard accessed || FileManager.default.isReadableFile(atPath: folder.path) else {
    throw FolderUnavailable(detail: "the folder's access grant could not be taken")
  }
  let refreshed =
    stale
    ? try? folder.bookmarkData(
      options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
    : nil
  return (folder, refreshed)
}

/// Run `body` under a file coordinator, which a folder in a cloud drive needs
/// so the provider sees a whole file rather than one being written.
private func coordinated(_ url: URL, writing: Bool, _ body: (URL) throws -> Void) throws {
  let coordinator = NSFileCoordinator(filePresenter: nil)
  var coordinationError: NSError?
  var bodyError: Error?
  let run = { (target: URL) in
    do { try body(target) } catch { bodyError = error }
  }
  if writing {
    coordinator.coordinate(
      writingItemAt: url, options: .forReplacing, error: &coordinationError, byAccessor: run)
  } else {
    coordinator.coordinate(
      readingItemAt: url, options: [], error: &coordinationError, byAccessor: run)
  }
  if let error = coordinationError { throw error }
  if let error = bodyError { throw error }
}

/// Copy a file into the folder under `name`. An existing file of that name is
/// left alone and the copy fails, unless `replace` is set: a pack object is
/// rewritten under one name, so the copy is made under a hidden staged name and
/// swapped in once whole, and the earlier copy stays readable until then. A copy
/// that fails part way takes its own partial file with it.
func copyIntoFolder(_ folder: URL, from source: String, name: String, replace: Bool = false) throws {
  let target = folder.appendingPathComponent(name, isDirectory: false)
  try coordinated(target, writing: true) { url in
    let exists = FileManager.default.fileExists(atPath: url.path)
    if replace && exists {
      let staged = url.deletingLastPathComponent().appendingPathComponent(".\(name).part")
      try? FileManager.default.removeItem(at: staged)
      do {
        try FileManager.default.copyItem(at: URL(fileURLWithPath: source), to: staged)
        _ = try FileManager.default.replaceItemAt(url, withItemAt: staged)
      } catch {
        try? FileManager.default.removeItem(at: staged)
        throw error
      }
      return
    }
    do {
      try FileManager.default.copyItem(at: URL(fileURLWithPath: source), to: url)
    } catch {
      if (error as NSError).code != NSFileWriteFileExistsError {
        try? FileManager.default.removeItem(at: url)
      }
      throw error
    }
  }
}

/// Delete the file `name` from the folder. A file already gone is not an error.
func deleteFromFolder(_ folder: URL, name: String) throws {
  let target = folder.appendingPathComponent(name, isDirectory: false)
  try coordinated(target, writing: true) { url in
    if FileManager.default.fileExists(atPath: url.path) {
      try FileManager.default.removeItem(at: url)
    }
  }
}

/// The folder's regular files, by name and size in bytes.
func listFolder(_ folder: URL) throws -> [(name: String, size: Int)] {
  var files: [(name: String, size: Int)] = []
  try coordinated(folder, writing: false) { url in
    let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey]
    let children = try FileManager.default.contentsOfDirectory(
      at: url, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])
    for child in children {
      let values = try child.resourceValues(forKeys: Set(keys))
      guard values.isRegularFile == true else { continue }
      files.append((name: child.lastPathComponent, size: values.fileSize ?? 0))
    }
  }
  return files
}

/// Copy the file `name` out of the folder to `destination`, replacing what is there.
func copyOutOfFolder(_ folder: URL, name: String, to destination: String) throws {
  let source = folder.appendingPathComponent(name, isDirectory: false)
  let target = URL(fileURLWithPath: destination)
  try coordinated(source, writing: false) { url in
    if FileManager.default.fileExists(atPath: target.path) {
      try FileManager.default.removeItem(at: target)
    }
    try FileManager.default.copyItem(at: url, to: target)
  }
}

/// Whether the folder is kept in iCloud Drive, which holds only what the app is
/// allowed to put there. A folder the system cannot say about reads as not.
func folderIsUbiquitous(_ folder: URL) -> Bool {
  let values = try? folder.resourceValues(forKeys: [.isUbiquitousItemKey])
  return values?.isUbiquitousItem == true
}

/// Whether the folder is on the phone's own storage. The On My iPhone provider keeps its
/// folders in a shared app-group container, while iCloud Drive and every other provider
/// answer from elsewhere. A folder in iCloud Drive, or one the system cannot say about,
/// reads as not.
func folderIsOnPhone(_ folder: URL) -> Bool {
  if folderIsUbiquitous(folder) { return false }
  return folder.standardizedFileURL.path.contains("/Containers/Shared/AppGroup/")
}
