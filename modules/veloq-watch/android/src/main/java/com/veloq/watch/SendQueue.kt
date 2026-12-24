package com.veloq.watch

// How long a queue holds its next message after a send it gave up on, for the answer that may
// still come. A lost answer cannot hold the queue past it.
internal const val LATE_ANSWER_QUIET_MS = 5_000L

/**
 * The two lanes a queue keeps. A message in the lift lane always goes before one in the sync lane,
 * and the sync lane starts nothing while the queue's owner says it may not.
 */
internal enum class Lane { LIFT, SYNC }

/**
 * Sends one message at a time, in the order they were asked for within each [Lane], the lift lane
 * first.
 *
 * Garmin Connect answers each send in its own time, and a second send started before the first is
 * answered can fail in transfer. So the next message goes only once the one before it is answered,
 * by its result or by the caller's timeout.
 *
 * The library keeps one listener for each app and its answer names the device and the app but no
 * message, so an answer that comes after a timeout reaches whichever send was asked for last, and
 * would settle it. So after a send is given up on, by a timeout or by [clear], the queue holds its
 * next message until that send's own answer arrives and is dropped, or [LATE_ANSWER_QUIET_MS]
 * passes. Each send carries a token, and an answer for a send that has already ended settles
 * nothing.
 *
 * [syncMayStart] is read each time the queue would start a sync message, and [resume] is called
 * when its answer may have changed. Not thread safe: the link calls it from the main thread only.
 */
internal class SendQueue<M>(
  private val onUnsent: (message: M, result: String, detail: String) -> Unit = { _, _, _ -> },
  private val later: (delayMs: Long, task: () -> Unit) -> () -> Unit = { _, _ -> {} },
  private val syncMayStart: () -> Boolean = { true },
  private val transmit: (token: Long, message: M) -> Unit,
) {
  private class Pending<M>(val message: M, val done: (String) -> Unit)

  private val waiting = ArrayDeque<Pending<M>>()
  private val syncWaiting = ArrayDeque<Pending<M>>()
  private var current: Pending<M>? = null
  private var token = 0L

  // The token of a send given up on whose answer may still come, and the end of the wait for it.
  private var heldFor: Long? = null
  private var cancelHold: (() -> Unit)? = null

  fun send(message: M, lane: Lane = Lane.LIFT, done: (String) -> Unit) {
    if (lane == Lane.SYNC) {
      syncWaiting.addLast(Pending(message, done))
      next()
      return
    }
    waiting.addLast(Pending(message, done))
    next()
  }

  /**
   * True when this answer ended the send. A late answer, a timeout after an answer, returns false.
   * A [timedOut] answer is the caller giving up, so the library's answer may still come, and the
   * queue holds its next message for it. An answer for the send being held for releases the hold.
   */
  fun answer(token: Long, result: String, detail: String = "", timedOut: Boolean = false): Boolean {
    val ended = current
    if (ended == null || token != this.token) {
      if (token == heldFor) release()
      return false
    }
    current = null
    if (timedOut) hold(token)
    end(ended, result, detail)
    next()
    return true
  }

  /** Start the next message if one may go now, as after the sync lane opens. */
  fun resume() = next()

  /** True when nothing is in flight or waiting. */
  val idle: Boolean
    get() = current == null && waiting.isEmpty() && syncWaiting.isEmpty()

  /**
   * Ends the send in flight with [result], whose answer can no longer come, and keeps the waiting
   * messages. The queue holds the next one for [LATE_ANSWER_QUIET_MS] from now, since a late answer
   * can still reach its listener.
   */
  fun abandon(result: String, detail: String = "") {
    val ended = current ?: return
    current = null
    hold(token)
    token++
    end(ended, result, detail)
  }

  /** Ends every send, the one in flight first, then the lift lane, then the sync lane, with [result]. */
  fun clear(result: String, detail: String = "") {
    val ended = listOfNotNull(current) + waiting + syncWaiting
    val inFlight = current != null
    current = null
    waiting.clear()
    syncWaiting.clear()
    // Emptied first, so a release that runs the queue finds nothing left to start.
    if (inFlight) hold(token) else release()
    token++
    ended.forEach { end(it, result, detail) }
  }

  // The one place a send's result is delivered, so each send that was not taken is reported once.
  private fun end(ended: Pending<M>, result: String, detail: String) {
    ended.done(result)
    if (result != SendResult.SENT) onUnsent(ended.message, result, detail)
  }

  private fun hold(sendToken: Long) {
    cancelHold?.invoke()
    heldFor = sendToken
    cancelHold = later(LATE_ANSWER_QUIET_MS) {
      heldFor = null
      cancelHold = null
      next()
    }
  }

  private fun release() {
    cancelHold?.invoke()
    heldFor = null
    cancelHold = null
    next()
  }

  private fun next() {
    if (current != null || heldFor != null) return
    val head = waiting.removeFirstOrNull()
      ?: (if (syncWaiting.isNotEmpty() && syncMayStart()) syncWaiting.removeFirst() else null)
      ?: return
    current = head
    token++
    transmit(token, head.message)
  }
}
