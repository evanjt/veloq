package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SYNC = 1_800_000L
private const val WATCH = "3001"

/** An engine owing [watches] each of [batches], the next composed only after the last is named. */
private class FakeEngine(
  private val watches: Set<String> = setOf(WATCH),
  private val batches: Int = 3,
) : WatchSyncEngine {
  val composed = mutableListOf<Int>()

  override fun owed(): Set<String> = watches

  override fun batch(watchId: String, sync: Long, place: Int): Map<String, Any?>? {
    if (place >= batches) return null
    composed += place
    return mapOf("k" to "sections", "n" to sync, "i" to place)
  }
}

private class FakeLink(
  private val installed: Boolean = true,
  var watch: String? = null,
  var lift: Boolean = false,
) : WatchSyncLink {
  var holds = 0
  var releases = 0
  val sent = mutableListOf<Map<String, Any?>>()

  override fun hold(): Boolean {
    if (!installed) return false
    holds += 1
    return true
  }

  override fun release() {
    releases += 1
  }

  override fun watch(): String? = watch

  override fun yields(): Boolean = lift

  override fun send(message: Map<String, Any?>) {
    sent += message
  }
}

private fun heldAnswer(sync: Long = SYNC, watch: String = WATCH) =
  mapOf<String, Any?>("k" to "held", "n" to sync.toInt(), "w" to watch, "s" to emptyList<Any?>())

/** Each batch handed over is answered sent and then named as held, as a watch in reach does. */
private fun WatchSyncRun.answerEach(link: FakeLink, from: Int) {
  var answered = from
  while (outcome == null && answered < link.sent.size) {
    sent(SendResult.SENT)
    held(heldAnswer())
    answered += 1
  }
}

class BackgroundWatchSyncTest {
  @Test
  fun nothingOwedOpensNoLink() {
    val link = FakeLink(watch = WATCH)
    val run = WatchSyncRun(FakeEngine(watches = emptySet()), link, SYNC, startedAt = 0)

    run.start(now = 0)

    assertEquals(SyncOutcome.DONE, run.outcome)
    assertEquals(0, link.holds)
    assertEquals(0, link.releases)
  }

  @Test
  fun aWatchOutOfReachEndsAsRetryWithinTheLimitWithTheLinkClosed() {
    val link = FakeLink(watch = null)
    val engine = FakeEngine()
    val run = WatchSyncRun(engine, link, SYNC, startedAt = 1_000)

    run.start(now = 1_000)
    run.tick(now = 1_000 + BACKGROUND_SYNC_LIMIT_MS - 1)
    assertNull(run.outcome)

    run.tick(now = 1_000 + BACKGROUND_SYNC_LIMIT_MS)

    assertEquals(SyncOutcome.RETRY, run.outcome)
    assertTrue(BACKGROUND_SYNC_LIMIT_MS <= 30_000L)
    assertEquals(1, link.releases)
    assertTrue(link.sent.isEmpty())
    assertTrue(engine.composed.isEmpty())
  }

  @Test
  fun aLiftTakenHalfWayStopsAfterTheBatchInFlightAndLeavesTheRestOwed() {
    val link = FakeLink(watch = WATCH)
    val engine = FakeEngine(batches = 3)
    val run = WatchSyncRun(engine, link, SYNC, startedAt = 0)
    run.start(now = 0)
    run.sent(SendResult.SENT)
    run.held(heldAnswer())
    assertEquals(2, link.sent.size)

    link.lift = true
    run.tick(now = 100)
    assertNull("the batch in flight is still unanswered", run.outcome)
    run.sent(SendResult.SENT)
    run.held(heldAnswer())

    assertEquals(SyncOutcome.RETRY, run.outcome)
    assertEquals(listOf(0, 1), engine.composed)
    assertEquals(2, link.sent.size)
    assertEquals(1, link.releases)
  }

  @Test
  fun aFinishedSyncReleasesTheHoldOnce() {
    val link = FakeLink(watch = WATCH)
    val engine = FakeEngine(batches = 3)
    val run = WatchSyncRun(engine, link, SYNC, startedAt = 0)

    run.start(now = 0)
    run.answerEach(link, from = 0)
    run.tick(now = 200)
    run.held(heldAnswer())
    run.stopped()

    assertEquals(SyncOutcome.DONE, run.outcome)
    assertEquals(listOf(0, 1, 2), engine.composed)
    assertEquals(listOf(0, 1, 2), link.sent.map { it["i"] })
    assertEquals(1, link.holds)
    assertEquals(1, link.releases)
  }

  /** Each way a run ends at once, with whether it held the link and whether it comes back. */
  @Test
  fun eachEarlyEndHoldsAndRetriesAsItShould() {
    data class Case(
      val name: String,
      val link: FakeLink,
      val engine: WatchSyncEngine,
      val answer: WatchSyncRun.() -> Unit,
      val outcome: SyncOutcome,
      val held: Boolean,
    )
    val throwing = object : WatchSyncEngine {
      override fun owed(): Set<String> = throw IllegalStateException("closed")
      override fun batch(watchId: String, sync: Long, place: Int): Map<String, Any?>? = null
    }
    val cases = listOf(
      Case("Garmin Connect missing", FakeLink(installed = false, watch = WATCH), FakeEngine(), {}, SyncOutcome.DONE, false),
      Case("the engine would not open", FakeLink(watch = WATCH), throwing, {}, SyncOutcome.DONE, false),
      Case("a watch owed nothing", FakeLink(watch = "4002"), FakeEngine(), {}, SyncOutcome.DONE, true),
      Case("a lift already live", FakeLink(watch = WATCH, lift = true), FakeEngine(), {}, SyncOutcome.RETRY, true),
      Case("a send that failed", FakeLink(watch = WATCH), FakeEngine(), { sent(SendResult.FAILED) }, SyncOutcome.RETRY, true),
      Case(
        "an answer to another sync",
        FakeLink(watch = WATCH),
        FakeEngine(),
        { sent(SendResult.SENT); held(heldAnswer(sync = SYNC + 1)); tick(BACKGROUND_SYNC_LIMIT_MS) },
        SyncOutcome.RETRY,
        true,
      ),
    )
    for (case in cases) {
      val run = WatchSyncRun(case.engine, case.link, SYNC, startedAt = 0)
      run.start(now = 0)
      case.answer(run)
      assertEquals(case.name, case.outcome, run.outcome)
      assertEquals(case.name, if (case.held) 1 else 0, case.link.holds)
      assertEquals(case.name, case.link.holds, case.link.releases)
    }
  }

  @Test
  fun aRunToBeTriedAgainComesBackUntilItsTriesAreSpent() {
    assertTrue(retriesAfter(SyncOutcome.RETRY, 0))
    assertTrue(retriesAfter(SyncOutcome.RETRY, BACKGROUND_SYNC_ATTEMPTS - 2))
    assertFalse(retriesAfter(SyncOutcome.RETRY, BACKGROUND_SYNC_ATTEMPTS - 1))
    assertFalse(retriesAfter(SyncOutcome.DONE, 0))
  }

  @Test
  fun aBatchTheEngineComposedCrossesAsTheValuesTheLinkSends() {
    val decoded = WatchSectionsJson.decode(
      """{"k":"sections","n":1800000,"i":0,"w":["run-01",3],"s":[{"id":"run-01","r":3,"d":[[0,61.5,70,12]],"x":null}]}""",
    )

    @Suppress("UNCHECKED_CAST")
    val batch = WatchValues.toWatch(decoded) as Map<String, Any?>
    assertEquals(1_800_000, batch["n"])
    assertEquals(listOf("run-01", 3), batch["w"])
    @Suppress("UNCHECKED_CAST")
    val section = (batch["s"] as List<Map<String, Any?>>).single()
    assertEquals(setOf("id", "r", "d"), section.keys)
    assertEquals(listOf(listOf(0, 61.5, 70, 12)), section["d"])
  }
}
