import Foundation

/// When the cover over the app shows. It goes up only as the app leaves, so the system's picture
/// and the first frame on return show nothing, and never by itself while the app is in front. On
/// return it holds until JavaScript gives its verdict, or drops at once when the recorder is in
/// front, since a cover there would stand between the athlete and Pause. With the recorder in
/// front, resigning active (pulling down Control Centre mid-activity) leaves the figures in view,
/// and the cover goes up only once the app enters the background. A recorder nobody has reported
/// counts as not in front. A screen's reason to hide raises it with the lock off too, and that
/// cover drops on return. A locked verdict keeps it up only until JavaScript's own lock screen is
/// drawn, which then stands over the app with the way to unlock; until JavaScript says it is
/// drawn, the cover stays. The same rule is in `android/.../LockCover.kt`.
struct LockCover {
  private(set) var lockOn: Bool
  private(set) var locked: Bool
  private(set) var shows = false

  private var active = true
  private var verdictPending = false
  private var recorderInFront: Bool?
  private var lockScreenShown = false
  private var reasons = Set<String>()

  init(lockOn: Bool, locked: Bool) {
    self.lockOn = lockOn
    self.locked = locked
  }

  var reasonHeld: Bool { !reasons.isEmpty }

  private var lockCovers: Bool { lockOn && recorderInFront != true }

  /// The app is about to lose focus, and may be leaving.
  mutating func resignedActive() {
    active = false
    if lockCovers || reasonHeld { shows = true }
  }

  mutating func enteredBackground() {
    active = false
    if lockOn || reasonHeld { shows = true }
    if lockOn { verdictPending = true }
  }

  mutating func becameActive() {
    active = true
    settle()
  }

  /// JavaScript's verdict. One given while the app is away does not count for the next return.
  mutating func verdict(locked: Bool) {
    self.locked = locked
    if active { verdictPending = false }
    settle()
  }

  mutating func settings(on: Bool) {
    lockOn = on
    if !on { verdictPending = false }
    settle()
  }

  mutating func recorder(inFront: Bool) {
    recorderInFront = inFront
    settle()
  }

  /// JavaScript's lock screen is drawn, or gone.
  mutating func lockScreen(shown: Bool) {
    lockScreenShown = shown
    settle()
  }

  mutating func picture(reason: String, on: Bool) {
    if on { reasons.insert(reason) } else { reasons.remove(reason) }
    settle()
  }

  /// In front, the cover only ever comes down.
  private mutating func settle() {
    if active && shows && !(lockCovers && (verdictPending || (locked && !lockScreenShown))) {
      shows = false
    }
  }
}
