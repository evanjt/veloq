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
}
