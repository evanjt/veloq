import Foundation

// Runs the cover rule in `ios/LockCover.swift` through the app's life cycle events. Exits non-zero
// on the first expectation that does not hold. Build and run on a Mac:
//   swiftc ios/LockCover.swift ios-check/main.swift -o /tmp/lock-cover-check && /tmp/lock-cover-check

func expect(_ condition: Bool, _ message: String) {
  if !condition {
    FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
    exit(1)
  }
}

// Resigning active, for the task switcher or Control Centre, raises the cover before the system's
// picture is taken.
var cover = LockCover(lockOn: true, locked: false)
cover.resignedActive()
expect(cover.shows, "resign active with the lock on raises the cover")

// Active again without a background in between: the lock cannot have changed, so it drops.
cover.becameActive()
expect(!cover.shows, "active while open drops the cover")

// Active while locked keeps it.
cover = LockCover(lockOn: true, locked: true)
cover.resignedActive()
cover.becameActive()
expect(cover.shows, "active while locked keeps the cover")
cover.verdict(locked: false)
expect(!cover.shows, "unlocking drops the cover")

// After a background the cover holds on return until JavaScript gives its verdict.
cover = LockCover(lockOn: true, locked: false)
cover.resignedActive()
cover.enteredBackground()
cover.becameActive()
expect(cover.shows, "active after a background holds the cover until the verdict")
cover.verdict(locked: true)
expect(cover.shows, "a locked verdict keeps the cover")
cover.verdict(locked: false)
expect(!cover.shows, "an open verdict drops the cover")

// A verdict that lands while the app is away does not count for the next return.
cover = LockCover(lockOn: true, locked: false)
cover.enteredBackground()
cover.verdict(locked: false)
cover.becameActive()
expect(cover.shows, "a verdict given while away does not drop the cover on return")

// With the recorder in front, resigning active (Control Centre mid-activity) leaves the figures
// in view, and the cover goes up only once the app enters the background.
cover = LockCover(lockOn: true, locked: true)
cover.recorder(inFront: true)
cover.resignedActive()
expect(!cover.shows, "resign active with the recorder in front raises nothing")
cover.enteredBackground()
expect(cover.shows, "entered background with the recorder in front raises the cover")
cover.becameActive()
expect(!cover.shows, "the recorder in front drops the cover on return even when locked")

// Nothing has said where the athlete is: cover.
cover = LockCover(lockOn: true, locked: false)
cover.resignedActive()
expect(cover.shows, "an unknown recorder counts as not in front")

// The lock off and no reason held: nothing, ever.
cover = LockCover(lockOn: false, locked: false)
cover.resignedActive()
cover.enteredBackground()
expect(!cover.shows, "the lock off raises nothing")

// A reason held raises the cover with the lock off, and it drops on return.
cover = LockCover(lockOn: false, locked: false)
cover.picture(reason: "secret", on: true)
cover.resignedActive()
expect(cover.shows, "a reason held raises the cover on resign active")
cover.enteredBackground()
cover.becameActive()
expect(!cover.shows, "a reason held with the lock off drops on return")
cover.picture(reason: "secret", on: false)
cover.resignedActive()
expect(!cover.shows, "a released reason raises nothing")

// Turning the lock off drops a cover held for the verdict.
cover = LockCover(lockOn: true, locked: false)
cover.enteredBackground()
cover.becameActive()
cover.settings(on: false)
expect(!cover.shows, "turning the lock off drops the cover")

// The cover never goes up on its own while the app is in front.
cover = LockCover(lockOn: true, locked: true)
cover.verdict(locked: true)
cover.settings(on: true)
expect(!cover.shows, "the cover never rises while in front")

// A locked return gives way once JavaScript's lock screen is drawn, which carries the unlock.
cover = LockCover(lockOn: true, locked: false)
cover.enteredBackground()
cover.becameActive()
cover.verdict(locked: true)
expect(cover.shows, "a locked verdict holds the cover until the lock screen is drawn")
cover.lockScreen(shown: true)
expect(!cover.shows, "the drawn lock screen takes over from the cover")

// A lock screen still drawn from before leaving lets the locked return through at the verdict.
cover = LockCover(lockOn: true, locked: true)
cover.lockScreen(shown: true)
cover.enteredBackground()
cover.becameActive()
expect(cover.shows, "the cover holds on return until the verdict")
cover.verdict(locked: true)
expect(!cover.shows, "the verdict hands over to the drawn lock screen")

// A lock screen that is gone leaves a locked cover up.
cover = LockCover(lockOn: true, locked: true)
cover.lockScreen(shown: true)
cover.lockScreen(shown: false)
cover.resignedActive()
cover.becameActive()
expect(cover.shows, "with no lock screen drawn the locked cover stays")

print("lock cover check passed")
