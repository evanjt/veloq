package com.veloq.watch

// How long a queue holds its next message after a send it gave up on, for the answer that may
// still come. A lost answer cannot hold the queue past it.
internal const val LATE_ANSWER_QUIET_MS = 5_000L

/**
 * Sends one message at a time, in the order they were asked for.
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
 * [replaces] names which waiting messages a new one makes pointless. Not thread safe: the link
 * calls it from the main thread only.
 */
internal class SendQueue<M>(
  private val onUnsent: (message: M, result: String, detail: String) -> Unit = { _, _, _ -> },
  private val later: (delayMs: Long, task: () -> Unit) -> () -> Unit = { _, _ -> {} },
  private val replaces: (waiting: List<M>, incoming: M) -> Set<Int> = { _, _ -> emptySet() },
  private val transmit: (token: Long, message: M) -> Unit,
) {
  private class Pending<M>(val message: M, val done: (String) -> Unit)

  private val waiting = ArrayDeque<Pending<M>>()
  private var current: Pending<M>? = null
  private var token = 0L

  // The token of a send given up on whose answer may still come, and the end of the wait for it.
  private var heldFor: Long? = null
  private var cancelHold: (() -> Unit)? = null

  fun send(message: M, done: (String) -> Unit) {
    val stale = replaces(waiting.map { it.message }, message)
    if (stale.isNotEmpty()) {
      val dropped = waiting.filterIndexed { index, _ -> index in stale }
      val kept = waiting.filterIndexed { index, _ -> index !in stale }
      waiting.clear()
      waiting.addAll(kept)
      dropped.forEach { end(it, SendResult.REPLACED, "a newer message made it pointless") }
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

  /** Ends every send, the one in flight first, with [result]. */
  fun clear(result: String, detail: String = "") {
    val ended = listOfNotNull(current) + waiting
    if (current != null) hold(token) else release()
    current = null
    waiting.clear()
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
    val head = waiting.removeFirstOrNull() ?: return
    current = head
    token++
    transmit(token, head.message)
  }
}

/**
 * Which waiting messages for the sets screen a new one makes pointless. A new whole plan, its first
 * part, drops every older plan still waiting whole and every older place, since it brings its own.
 * A plan whose first part has gone is never cut part way, and a later part replaces nothing.
 */
internal fun olderSetsMessages(waiting: List<Map<String, Any?>>, incoming: Map<String, Any?>): Set<Int> {
  fun rev(message: Map<String, Any?>) = (message["rev"] as? Number)?.toLong()
  fun firstPart(message: Map<String, Any?>) = message["k"] == "plan" && (message["part"] as? Number)?.toInt() == 0
  val newer = rev(incoming)
  if (!firstPart(incoming) || newer == null) return emptySet()
  val whole = waiting.filter { firstPart(it) }.mapNotNull { rev(it) }.filter { it < newer }.toSet()
  return waiting.mapIndexedNotNull { index, message ->
    val at = rev(message)
    val older = at != null && at < newer
    val drop = when (message["k"]) {
      "plan" -> older && at in whole
      "place" -> older
      else -> false
    }
    if (drop) index else null
  }.toSet()
}

/** Which of the two apps a message is for. */
internal enum class Address { BOTH, SECOND }

/**
 * Sends each message to two apps on the watch, each through a queue of its own.
 *
 * The caller hears the first app's result alone. The second is a companion: a send to it that
 * fails, never answers or finds the app missing neither changes what the caller hears nor holds
 * the first's queue.
 *
 * Not thread safe: the link calls it from the main thread only.
 */
internal class FanOutSend<M>(
  transmitFirst: (token: Long, message: M) -> Unit,
  transmitSecond: (token: Long, message: M) -> Unit,
  onUnsent: (companion: Boolean, message: M, result: String, detail: String) -> Unit = { _, _, _, _ -> },
  later: (delayMs: Long, task: () -> Unit) -> () -> Unit = { _, _ -> {} },
  replacesSecond: (waiting: List<M>, incoming: M) -> Set<Int> = { _, _ -> emptySet() },
) {
  private val first = SendQueue<M>(
    onUnsent = { message, result, detail -> onUnsent(false, message, result, detail) },
    later = later,
    transmit = transmitFirst,
  )
  private val second = SendQueue<M>(
    onUnsent = { message, result, detail -> onUnsent(true, message, result, detail) },
    later = later,
    replaces = replacesSecond,
    transmit = transmitSecond,
  )

  /**
   * A message for [Address.SECOND] alone never reaches the first app's queue. The second is a
   * companion whose failure the caller never hears, so the caller hears sent at once.
   */
  fun send(message: M, to: Address = Address.BOTH, done: (String) -> Unit) {
    if (to == Address.BOTH) first.send(message, done) else done(SendResult.SENT)
    second.send(message) {}
  }

  fun answerFirst(token: Long, result: String, detail: String = "", timedOut: Boolean = false): Boolean =
    first.answer(token, result, detail, timedOut)

  fun answerSecond(token: Long, result: String, detail: String = "", timedOut: Boolean = false): Boolean =
    second.answer(token, result, detail, timedOut)

  fun clear(result: String, detail: String = "") {
    first.clear(result, detail)
    second.clear(result, detail)
  }
}
