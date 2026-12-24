import Foundation
import XCTest

@testable import VeloqWidget

/// Scenario: an athlete picks a folder in Files whose copy outlasts the system's background time,
/// and leaves the app while it runs.
///
/// Expected behaviour: the copy asks for one background task, given an expiry handler; the task is
/// ended exactly once, whether the copy ends first or the system's expiry does; an expiry after the
/// copy has ended ends nothing more; a copy the system grants no time for still runs to the end; and
/// a copy whose time expires still lands every file it was given.
final class ImportStageTests: XCTestCase {
  private var root: URL!

  override func setUpWithError() throws {
    let caches = try FileManager.default.url(
      for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    root = caches.appendingPathComponent("ImportStageTests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: root)
  }

  /// A picked file outside the temporary directory, so the copy streams it rather than moving it.
  private func makePicked(bytes: Int) throws -> URL {
    let url = root.appendingPathComponent("picked-\(UUID().uuidString).bin")
    try Data(repeating: 0x5A, count: bytes).write(to: url)
    return url
  }

  private func sources(_ picked: URL) -> [[String: Any]] {
    [["uri": picked.absoluteString, "name": "folder/\(picked.lastPathComponent)"]]
  }

  private var staging: URL {
    root.appendingPathComponent("staging", isDirectory: true)
  }

  private func stagedBytes(of picked: URL) throws -> Int {
    let copied = staging.appendingPathComponent("folder/\(picked.lastPathComponent)")
    return try Data(contentsOf: copied).count
  }

  func testTheTaskIsEndedOnceWhenTheCopyEnds() throws {
    let background = FakeBackground()
    let stage = VeloqImportStage(background: background.time)
    let picked = try makePicked(bytes: 1 << 20)

    try stage.copy(sources(picked), into: staging.absoluteString)

    XCTAssertEqual(background.begunCount, 1)
    XCTAssertEqual(background.endedIds.count, 1)
    XCTAssertFalse(stage.isActive)
    XCTAssertEqual(try stagedBytes(of: picked), 1 << 20)
  }

  func testAnExpiryDuringTheCopyEndsTheTaskOnceAndTheCopyFinishes() throws {
    let background = FakeBackground()
    let stage = VeloqImportStage(background: background.time)
    let picked = try makePicked(bytes: 8 << 20)
    let finished = expectation(description: "the copy returned")
    var outcome: Result<Void, Error>?
    let staged = staging.absoluteString
    DispatchQueue.global(qos: .userInitiated).async {
      outcome = Result { try stage.copy(self.sources(picked), into: staged) }
      finished.fulfill()
    }

    waitUntil { background.begunCount > 0 }
    background.expire()
    wait(for: [finished], timeout: 60)

    XCTAssertNoThrow(try outcome?.get())
    XCTAssertEqual(background.endedIds.count, 1)
    XCTAssertEqual(try stagedBytes(of: picked), 8 << 20)
  }

  func testAnExpiryAfterTheCopyEndsNothingMore() throws {
    let background = FakeBackground()
    let stage = VeloqImportStage(background: background.time)
    let picked = try makePicked(bytes: 1 << 10)

    try stage.copy(sources(picked), into: staging.absoluteString)
    background.expire()

    XCTAssertEqual(background.endedIds.count, 1)
  }

  func testACopyTheSystemGrantsNoTimeForStillRuns() throws {
    let background = FakeBackground(granted: false)
    let stage = VeloqImportStage(background: background.time)
    let picked = try makePicked(bytes: 1 << 20)

    try stage.copy(sources(picked), into: staging.absoluteString)

    XCTAssertEqual(background.begunCount, 1)
    XCTAssertEqual(background.endedIds, [])
    XCTAssertEqual(try stagedBytes(of: picked), 1 << 20)
  }

  /// Polls until the condition holds or five seconds pass, so a test never hangs on a missed event.
  private func waitUntil(_ condition: () -> Bool) {
    let deadline = Date().addingTimeInterval(5)
    while !condition(), Date() < deadline {
      Thread.sleep(forTimeInterval: 0.005)
    }
  }
}

/// The system's background time, standing in for `UIApplication`. It records each task begun and
/// ended, and keeps the expiry handler it was given so a test can fire it as the system would.
private final class FakeBackground {
  private let lock = NSLock()
  private let granted: Bool
  private var begun: [String] = []
  private var ended: [Int] = []
  private var expiry: (() -> Void)?

  init(granted: Bool = true) {
    self.granted = granted
  }

  var time: BackgroundTime {
    BackgroundTime(
      begin: { name, expired in self.begin(name, expired) },
      end: { id in self.end(id) })
  }

  var begunCount: Int {
    locked { begun.count }
  }

  var endedIds: [Int] {
    locked { ended }
  }

  /// The system ending the time the task was granted.
  func expire() {
    let fire = locked { expiry }
    fire?()
  }

  private func begin(_ name: String, _ expired: @escaping () -> Void) -> Int? {
    locked { () -> Int? in
      begun.append(name)
      expiry = expired
      return granted ? 42 : nil
    }
  }

  private func end(_ id: Int) {
    locked { ended.append(id) }
  }

  private func locked<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }
}
