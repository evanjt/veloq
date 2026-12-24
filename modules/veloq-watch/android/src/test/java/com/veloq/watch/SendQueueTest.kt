package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Test

class SendQueueTest {
  private val transmitted = mutableListOf<Pair<Long, String>>()
  private val results = mutableListOf<Pair<String, String>>()
  private val queue = SendQueue<String> { token, message -> transmitted += token to message }

  private fun send(message: String) = queue.send(message) { results += message to it }

  @Test
  fun theNextMessageWaitsForTheAnswerToTheOneBefore() {
    send("plan")
    send("ack")

    assertEquals(listOf("plan"), transmitted.map { it.second })

    queue.answer(transmitted[0].first, "sent")

    assertEquals(listOf("plan", "ack"), transmitted.map { it.second })
    assertEquals(listOf("plan" to "sent"), results)
  }

  @Test
  fun aLateAnswerForAnEndedSendSettlesNothing() {
    send("plan")
    send("ack")
    val planToken = transmitted[0].first

    queue.answer(planToken, "failed")
    queue.answer(planToken, "sent")

    assertEquals(listOf("plan" to "failed"), results)
    queue.answer(transmitted[1].first, "sent")
    assertEquals(listOf("plan" to "failed", "ack" to "sent"), results)
  }

  @Test
  fun anAnswerGivenDuringTheSendMovesStraightOn() {
    lateinit var inline: SendQueue<String>
    inline = SendQueue { token, message ->
      transmitted += token to message
      inline.answer(token, "noWatch")
    }

    inline.send("plan") { results += "plan" to it }
    inline.send("ack") { results += "ack" to it }

    assertEquals(listOf("plan" to "noWatch", "ack" to "noWatch"), results)
  }

  @Test
  fun clearEndsTheSendInFlightAndEveryWaitingOneInOrder() {
    send("plan")
    send("ack")
    send("ping")
    val planToken = transmitted[0].first

    queue.clear("unavailable")
    queue.answer(planToken, "sent")

    assertEquals(
      listOf("plan" to "unavailable", "ack" to "unavailable", "ping" to "unavailable"),
      results,
    )
    assertEquals(1, transmitted.size)
  }

  @Test
  fun aMessageGoesToBothAppsAndASecondThatFailsLeavesTheFirstAnswered() {
    val first = mutableListOf<Pair<Long, String>>()
    val second = mutableListOf<Pair<Long, String>>()
    val sends = FanOutSend<String>(
      { token, message -> first += token to message },
      { token, message -> second += token to message },
    )

    sends.send("plan") { results += "plan" to it }
    sends.send("place") { results += "place" to it }

    assertEquals(listOf("plan"), first.map { it.second })
    assertEquals(listOf("plan"), second.map { it.second })

    sends.answerSecond(second[0].first, "failed")
    assertEquals(emptyList<Pair<String, String>>(), results)

    sends.answerFirst(first[0].first, "sent")
    assertEquals(listOf("plan" to "sent"), results)
    assertEquals(listOf("plan", "place"), first.map { it.second })
    assertEquals(listOf("plan", "place"), second.map { it.second })
  }

  @Test
  fun aSecondThatNeverAnswersDoesNotHoldTheFirstsQueue() {
    val first = mutableListOf<Pair<Long, String>>()
    val sends = FanOutSend<String>({ token, message -> first += token to message }, { _, _ -> })

    sends.send("plan") { results += "plan" to it }
    sends.send("place") { results += "place" to it }
    sends.answerFirst(first[0].first, "sent")
    sends.answerFirst(first[1].first, "sent")

    assertEquals(listOf("plan" to "sent", "place" to "sent"), results)
  }

  @Test
  fun clearEndsTheFirstWithTheResultAndTheSecondQuietly() {
    val sends = FanOutSend<String>({ _, _ -> }, { _, _ -> })

    sends.send("plan") { results += "plan" to it }
    sends.clear("unavailable")

    assertEquals(listOf("plan" to "unavailable"), results)
  }

  @Test
  fun aMessageAddressedToTheSecondReachesItsQueueAloneAndTheCallerStillHearsSent() {
    val first = mutableListOf<Pair<Long, String>>()
    val second = mutableListOf<Pair<Long, String>>()
    val sends = FanOutSend<String>(
      { token, message -> first += token to message },
      { token, message -> second += token to message },
    )

    sends.send("plan") { results += "plan" to it }
    sends.send("place", Address.SECOND) { results += "place" to it }

    assertEquals(listOf("place" to "sent"), results)
    assertEquals(listOf("plan"), first.map { it.second })
    assertEquals(listOf("plan"), second.map { it.second })

    sends.answerSecond(second[0].first, "sent")
    assertEquals(listOf("plan", "place"), second.map { it.second })
    sends.answerFirst(first[0].first, "sent")
    assertEquals(listOf("plan"), first.map { it.second })
  }

  @Test
  fun aMessageAddressedToTheSecondThatIsNotTakenIsStillReported() {
    val unsent = mutableListOf<Triple<Boolean, String, String>>()
    val sends = FanOutSend<String>(
      { _, _ -> },
      { _, _ -> },
      { companion, message, result, _ -> unsent += Triple(companion, message, result) },
    )

    sends.send("place", Address.SECOND) { results += "place" to it }
    sends.clear("unavailable")

    assertEquals(listOf("place" to "sent"), results)
    assertEquals(listOf(Triple(true, "place", "unavailable")), unsent)
  }

  private class Quiet {
    val tasks = mutableListOf<Pair<Long, () -> Unit>>()
    val cancelled = mutableListOf<Int>()
    fun later(delayMs: Long, task: () -> Unit): () -> Unit {
      tasks += delayMs to task
      val index = tasks.size - 1
      return { cancelled += index }
    }
    fun fire(index: Int = tasks.lastIndex) {
      if (index !in cancelled) tasks[index].second()
    }
  }

  private fun quietQueue(quiet: Quiet) =
    SendQueue<String>(later = quiet::later) { token, message -> transmitted += token to message }

  // The library keeps one listener per app and its answer names no message, so after a timeout the
  // answer that comes later reaches whichever send was asked for last.
  @Test
  fun aMessageAfterATimeoutWaitsForTheLateAnswerAndIsNotSettledByIt() {
    val quiet = Quiet()
    val held = quietQueue(quiet)
    held.send("plan") { results += "plan" to it }
    held.send("ack") { results += "ack" to it }
    val planToken = transmitted[0].first

    held.answer(planToken, "failed", "no answer", timedOut = true)

    assertEquals(listOf("plan" to "failed"), results)
    assertEquals(listOf("plan"), transmitted.map { it.second })

    // The one answer the library gives lands on the newest listener, the plan's.
    assertEquals(false, held.answer(planToken, "sent"))

    assertEquals(listOf("plan", "ack"), transmitted.map { it.second })
    assertEquals(listOf("plan" to "failed"), results)
    held.answer(transmitted[1].first, "sent")
    assertEquals(listOf("plan" to "failed", "ack" to "sent"), results)
  }

  @Test
  fun aMessageAfterATimeoutStillGoesOnceTheQuietTimeEndsWithNoAnswer() {
    val quiet = Quiet()
    val held = quietQueue(quiet)
    held.send("plan") { results += "plan" to it }
    held.send("ack") { results += "ack" to it }

    held.answer(transmitted[0].first, "failed", timedOut = true)
    assertEquals(1, quiet.tasks.size)
    assertEquals(LATE_ANSWER_QUIET_MS, quiet.tasks[0].first)
    assertEquals(listOf("plan"), transmitted.map { it.second })

    quiet.fire()

    assertEquals(listOf("plan", "ack"), transmitted.map { it.second })
  }

  @Test
  fun theQuietTimeIsCancelledByTheLateAnswerAndDoesNotReleaseTheNextHold() {
    val quiet = Quiet()
    val held = quietQueue(quiet)
    held.send("plan") { results += "plan" to it }
    held.send("ack") { results += "ack" to it }
    held.send("ping") { results += "ping" to it }
    held.answer(transmitted[0].first, "failed", timedOut = true)
    held.answer(transmitted[0].first, "sent")
    held.answer(transmitted[1].first, "failed", timedOut = true)

    quiet.fire(0)

    assertEquals(listOf("plan", "ack"), transmitted.map { it.second })
    quiet.fire(1)
    assertEquals(listOf("plan", "ack", "ping"), transmitted.map { it.second })
  }

  @Test
  fun aTimeoutAfterTheAnswerHoldsNothing() {
    val quiet = Quiet()
    val held = quietQueue(quiet)
    held.send("plan") { results += "plan" to it }
    held.send("ack") { results += "ack" to it }
    val planToken = transmitted[0].first
    held.answer(planToken, "sent")

    held.answer(planToken, "failed", timedOut = true)

    assertEquals(emptyList<Pair<Long, () -> Unit>>(), quiet.tasks)
    assertEquals(listOf("plan", "ack"), transmitted.map { it.second })
  }

  @Test
  fun aClearHoldsTheNextMessageForTheSendInFlightThatMayStillAnswer() {
    val quiet = Quiet()
    val held = quietQueue(quiet)
    held.send("plan") { results += "plan" to it }
    val planToken = transmitted[0].first
    held.clear("unavailable")

    held.send("hello") { results += "hello" to it }
    assertEquals(listOf("plan"), transmitted.map { it.second })

    held.answer(planToken, "sent")
    assertEquals(listOf("plan", "hello"), transmitted.map { it.second })
    assertEquals(listOf("plan" to "unavailable"), results)
  }

  @Test
  fun aClearWithNothingInFlightHoldsNothing() {
    val quiet = Quiet()
    val held = quietQueue(quiet)
    held.clear("unavailable")
    held.send("hello") { results += "hello" to it }
    assertEquals(listOf("hello"), transmitted.map { it.second })
  }

  private fun plan(rev: Int, part: Int, parts: Int) =
    mapOf<String, Any?>("k" to "plan", "rev" to rev, "part" to part, "parts" to parts)

  private fun place(rev: Int) = mapOf<String, Any?>("k" to "place", "rev" to rev)

  private fun setsQueue(sent: MutableList<Map<String, Any?>>, unsent: MutableList<Pair<Map<String, Any?>, String>>) =
    SendQueue<Map<String, Any?>>(
      onUnsent = { message, result, _ -> unsent += message to result },
      replaces = ::olderSetsMessages,
    ) { _, message -> sent += message }

  @Test
  fun aNewerWholePlanWithItsPlaceReplacesTheOneWaiting() {
    val sent = mutableListOf<Map<String, Any?>>()
    val unsent = mutableListOf<Pair<Map<String, Any?>, String>>()
    val sets = setsQueue(sent, unsent)

    sets.send(plan(1, 0, 1)) {}
    sets.send(place(1)) {}
    sets.send(plan(2, 0, 2)) {}
    sets.send(plan(2, 1, 2)) {}
    sets.send(place(2)) {}
    sets.send(plan(3, 0, 1)) {}
    sets.send(place(3)) {}

    // The first plan is in flight, so it stays. Plan 2, whole, is dropped for plan 3.
    assertEquals(listOf(plan(1, 0, 1)), sent)
    assertEquals(
      listOf(place(1), plan(2, 0, 2), plan(2, 1, 2), place(2)).map { it to SendResult.REPLACED },
      unsent,
    )
  }

  @Test
  fun aPlanWithItsFirstPartAlreadySentIsNeverReplacedPartWay() {
    val sent = mutableListOf<Map<String, Any?>>()
    val unsent = mutableListOf<Pair<Map<String, Any?>, String>>()
    val sets = setsQueue(sent, unsent)
    sets.send(plan(2, 0, 2)) {}
    sets.send(plan(2, 1, 2)) {}

    sets.send(plan(3, 0, 1)) {}

    assertEquals(emptyList<Pair<Map<String, Any?>, String>>(), unsent)
  }

  @Test
  fun aLaterPartAloneNeverReplacesAnything() {
    val sent = mutableListOf<Map<String, Any?>>()
    val unsent = mutableListOf<Pair<Map<String, Any?>, String>>()
    val sets = setsQueue(sent, unsent)
    sets.send(plan(1, 0, 1)) {}
    sets.send(plan(2, 0, 1)) {}

    sets.send(plan(3, 1, 2)) {}

    assertEquals(emptyList<Pair<Map<String, Any?>, String>>(), unsent)
  }
}
