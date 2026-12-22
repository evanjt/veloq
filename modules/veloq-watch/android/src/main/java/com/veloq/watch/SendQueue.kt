package com.veloq.watch

/**
 * Sends one message at a time, in the order they were asked for.
 *
 * Garmin Connect answers each send in its own time, and a second send started before the first is
 * answered can fail in transfer. So the next message goes only once the one before it is answered,
 * by its result or by the caller's timeout. Each send carries a token, and an answer for a send
 * that has already ended is dropped, so a late result never settles the send after it.
 *
 * Not thread safe: the link calls it from the main thread only.
 */
internal class SendQueue<M>(private val transmit: (token: Long, message: M) -> Unit) {
  private class Pending<M>(val message: M, val done: (String) -> Unit)

  private val waiting = ArrayDeque<Pending<M>>()
  private var current: Pending<M>? = null
  private var token = 0L

  fun send(message: M, done: (String) -> Unit) {
    waiting.addLast(Pending(message, done))
    next()
  }

  fun answer(token: Long, result: String) {
    val ended = current
    if (ended == null || token != this.token) return
    current = null
    ended.done(result)
    next()
  }

  /** Ends every send, the one in flight first, with [result]. */
  fun clear(result: String) {
    val ended = listOfNotNull(current) + waiting
    current = null
    waiting.clear()
    token++
    ended.forEach { it.done(result) }
  }

  private fun next() {
    if (current != null) return
    val head = waiting.removeFirstOrNull() ?: return
    current = head
    token++
    transmit(token, head.message)
  }
}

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
) {
  private val first = SendQueue(transmitFirst)
  private val second = SendQueue(transmitSecond)

  fun send(message: M, done: (String) -> Unit) {
    first.send(message, done)
    second.send(message) {}
  }

  fun answerFirst(token: Long, result: String) = first.answer(token, result)

  fun answerSecond(token: Long, result: String) = second.answer(token, result)

  fun clear(result: String) {
    first.clear(result)
    second.clear(result)
  }
}
