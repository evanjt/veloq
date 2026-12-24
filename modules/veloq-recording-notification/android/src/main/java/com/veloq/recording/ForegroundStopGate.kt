package com.veloq.recording

/**
 * Decides when a foreground service may be stopped, given the starts asked for that have not yet
 * reached the foreground.
 *
 * A service started with `startForegroundService` must call `startForeground` before it is stopped.
 * A stop asked for before that, by `stopService`, ends a service that never got there, and Android
 * takes the process down. So a stop that arrives while a start is pending is held, and the service
 * stops itself straight after it reaches the foreground. One gate belongs to one service and is
 * shared by every caller of it.
 *
 * A start asked for after a held stop cancels it: the last request wins.
 *
 * Every method is synchronised: starts and stops arrive on the JavaScript thread, and the
 * foreground answer on the main thread.
 */
class ForegroundStopGate {
  private var pendingStarts = 0
  private var stopHeld = false

  /** A start is about to be asked for. Call it before `startForegroundService`. */
  @Synchronized
  fun startAsked() {
    pendingStarts++
    // A start asked for after a held stop is the later request, so it cancels that stop.
    stopHeld = false
  }

  /**
   * The start asked for failed before Android took it. True when a held stop is now due, so the
   * caller stops the service.
   */
  @Synchronized
  fun startRefused(): Boolean = settle()

  /**
   * The service reached `startForeground`, or was refused it. True when a held stop is due and the
   * service must stop itself now.
   */
  @Synchronized
  fun foregroundReached(): Boolean = settle()

  /**
   * A stop was asked for. True when `stopService` may be called now. False when a start is still
   * pending, and the service stops itself once it reaches the foreground.
   */
  @Synchronized
  fun stopAsked(): Boolean {
    if (pendingStarts > 0) {
      stopHeld = true
      return false
    }
    return true
  }

  // Each start that settles retires one pending start. A held stop is due once none are left.
  private fun settle(): Boolean {
    if (pendingStarts > 0) pendingStarts--
    if (pendingStarts > 0 || !stopHeld) return false
    stopHeld = false
    return true
  }
}
