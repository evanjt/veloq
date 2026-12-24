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
  fun aLiftMessageAskedForBehindFourSyncMessagesGoesNext() {
    queue.send("batch 1", Lane.SYNC) { results += "batch 1" to it }
    queue.send("batch 2", Lane.SYNC) { results += "batch 2" to it }
    queue.send("batch 3", Lane.SYNC) { results += "batch 3" to it }
    queue.send("batch 4", Lane.SYNC) { results += "batch 4" to it }
    queue.send("batch 5", Lane.SYNC) { results += "batch 5" to it }

    send("plan")
    queue.answer(transmitted[0].first, "sent")

    assertEquals(listOf("batch 1", "plan"), transmitted.map { it.second })
    queue.answer(transmitted[1].first, "sent")
    assertEquals(listOf("batch 1", "plan", "batch 2"), transmitted.map { it.second })
  }

  @Test
  fun aSyncMessageWaitsWhileTheLaneIsShutAndGoesWhenItOpens() {
    var syncOpen = false
    val gated = SendQueue<String>(syncMayStart = { syncOpen }) { token, message -> transmitted += token to message }

    gated.send("batch", Lane.SYNC) { results += "batch" to it }
    gated.send("plan") { results += "plan" to it }

    assertEquals(listOf("plan"), transmitted.map { it.second })
    gated.answer(transmitted[0].first, "sent")
    assertEquals(listOf("plan"), transmitted.map { it.second })

    syncOpen = true
    gated.resume()

    assertEquals(listOf("plan", "batch"), transmitted.map { it.second })
  }

  @Test
  fun clearEndsTheLiftLaneBeforeTheSyncLane() {
    val gated = SendQueue<String>(syncMayStart = { false }) { token, message -> transmitted += token to message }
    gated.send("batch", Lane.SYNC) { results += "batch" to it }
    gated.send("plan") { results += "plan" to it }
    gated.send("place") { results += "place" to it }

    gated.clear("unavailable")

    assertEquals(
      listOf("plan" to "unavailable", "place" to "unavailable", "batch" to "unavailable"),
      results,
    )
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
}
