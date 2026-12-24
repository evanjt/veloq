package com.veloq.applock

/**
 * When the cover over the app shows. It goes up only as the app leaves, so the system's picture
 * and the first frame on return show nothing, and never by itself while the app is in front. On
 * return it holds until JavaScript gives its verdict, or drops at once when the recorder is in
 * front, since a cover there would stand between the athlete and Pause. A recorder nobody has
 * reported counts as not in front. A screen's reason to hide raises it with the lock off too, and
 * that cover drops on return. The same rule is in `ios/LockCover.swift`.
 *
 * With the recorder in front, losing focus alone leaves the figures in view, and the cover goes up
 * only once the app is in the background.
 *
 * A locked verdict keeps it up only until JavaScript's own lock screen is drawn, which then stands
 * over the app with the way to unlock. Until JavaScript says it is drawn, the cover stays.
 */
class LockCover(lockOn: Boolean, locked: Boolean) {
  var lockOn: Boolean = lockOn
    private set

  var locked: Boolean = locked
    private set

  var shows: Boolean = false
    private set

  private var active = true
  private var verdictPending = false
  private var recorderInFront: Boolean? = null
  private var lockScreenShown = false
  private val reasons = mutableSetOf<String>()

  private val secureReasons = mutableSetOf<String>()

  val reasonHeld: Boolean
    get() = reasons.isNotEmpty()

  /** A screen is drawing a secret that no capture may take, on any API level. */
  val secureHeld: Boolean
    get() = secureReasons.isNotEmpty()

  private val lockCovers: Boolean
    get() = lockOn && recorderInFront != true

  /** The app is about to lose focus and may be leaving: resign active, or the user's leave hint. */
  fun resignedActive() {
    active = false
    if (lockCovers || reasonHeld) shows = true
  }

  fun enteredBackground() {
    active = false
    if (lockOn || reasonHeld) shows = true
    if (lockOn) verdictPending = true
  }

  fun becameActive() {
    active = true
    settle()
  }

  /** JavaScript's verdict. One given while the app is away does not count for the next return. */
  fun verdict(locked: Boolean) {
    this.locked = locked
    if (active) verdictPending = false
    settle()
  }

  fun settings(on: Boolean) {
    lockOn = on
    if (!on) verdictPending = false
    settle()
  }

  fun recorder(inFront: Boolean) {
    recorderInFront = inFront
    settle()
  }

  /** JavaScript's lock screen is drawn, or gone. */
  fun lockScreen(shown: Boolean) {
    lockScreenShown = shown
    settle()
  }

  fun picture(reason: String, on: Boolean) {
    if (on) reasons.add(reason) else reasons.remove(reason)
    settle()
  }

  fun secure(reason: String, on: Boolean) {
    if (on) secureReasons.add(reason) else secureReasons.remove(reason)
  }

  /** In front, the cover only ever comes down. */
  private fun settle() {
    if (active && shows && !(lockCovers && (verdictPending || (locked && !lockScreenShown)))) {
      shows = false
    }
  }
}
