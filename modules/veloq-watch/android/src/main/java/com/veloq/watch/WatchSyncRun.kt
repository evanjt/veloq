package com.veloq.watch

/** How long one run holds the link, so a watch out of reach never keeps it open. */
internal const val BACKGROUND_SYNC_LIMIT_MS = 30_000L

/** The runs one ask may take, its waits growing from a minute to about an hour, two hours in all. */
internal const val BACKGROUND_SYNC_ATTEMPTS = 8

/** What one run of the background sync ended with. */
internal enum class SyncOutcome { DONE, RETRY }

/** The engine as the background sync reads it. Called on the run's own thread. */
internal interface WatchSyncEngine {
  /** The watches owed a batch. Empty opens no link. */
  fun owed(): Set<String>

  /** The next batch for [watchId] in [sync] at [place], or null when it holds what it should. */
  fun batch(watchId: String, sync: Long, place: Int): Map<String, Any?>?
}

/** The watch link as the background sync uses it. */
internal interface WatchSyncLink {
  /** Take the background hold. False, with no hold taken, when Garmin Connect is missing. */
  fun hold(): Boolean

  fun release()

  /** The connected watch's id, or null while none is. */
  fun watch(): String?

  /** True while a lift or the open sync holds the link, which the background sync gives way to. */
  fun yields(): Boolean

  /** Send one batch in the sync lane. Its result comes back through [WatchSyncRun.sent]. */
  fun send(message: Map<String, Any?>)
}

/**
 * One run of the background section sync, with Veloq closed.
 *
 * With nothing owed it opens no link. Otherwise it takes the background hold, waits for the
 * watch, and sends one batch at a time, the next only once the watch names what it holds, as the
 * open sync does. It ends done when the watch holds what it should, or is not one owed anything,
 * and ends to be tried again when a send fails or [BACKGROUND_SYNC_LIMIT_MS] passes. While a lift
 * or the open sync holds the link it sends nothing more, and ends to be tried again once the batch
 * already handed over is answered. The hold is released once, when it ends.
 *
 * Not thread safe: every call comes from the run's own thread.
 */
internal class WatchSyncRun(
  private val engine: WatchSyncEngine,
  private val link: WatchSyncLink,
  private val sync: Long,
  private val startedAt: Long,
  private val log: (String) -> Unit = {},
) {
  var outcome: SyncOutcome? = null
    private set

  private var owed: Set<String> = emptySet()
  private var holding = false
  private var watchId: String? = null
  private var place = 0

  // Batches handed to the link whose send has not answered.
  private var inFlight = 0

  // A batch the watch has not named what it holds after.
  private var awaiting = false

  fun start(now: Long) {
    owed = try {
      engine.owed()
    } catch (e: Exception) {
      log("the engine did not say what the watch is owed: ${e.message}")
      return finish(SyncOutcome.DONE)
    }
    if (owed.isEmpty()) return finish(SyncOutcome.DONE)
    if (!link.hold()) return finish(SyncOutcome.DONE)
    holding = true
    tick(now)
  }

  /** Read the watch, the link's other holds and the limit, as each wake does. */
  fun tick(now: Long) {
    if (outcome != null) return
    if (now - startedAt >= BACKGROUND_SYNC_LIMIT_MS) {
      log("the watch did not take everything within $BACKGROUND_SYNC_LIMIT_MS ms")
      return finish(SyncOutcome.RETRY)
    }
    if (watchId == null) {
      val watch = link.watch() ?: return
      if (watch !in owed) return finish(SyncOutcome.DONE)
      watchId = watch
      next()
      return
    }
    giveWayIfHeld()
  }

  /** The link's answer to a batch handed over. */
  fun sent(result: String) {
    if (outcome != null || inFlight == 0) return
    inFlight -= 1
    if (result != SendResult.SENT) {
      log("a background batch was not sent: $result")
      return finish(SyncOutcome.RETRY)
    }
    giveWayIfHeld()
  }

  /** A `held` message from the watch, heard once the engine has recorded it. */
  fun held(message: Map<String, Any?>) {
    if (outcome != null || !awaiting) return
    if ((message["n"] as? Number)?.toLong() != sync || message["w"] != watchId) return
    awaiting = false
    place += 1
    if (!giveWayIfHeld()) next()
  }

  /** The system stopped the run. What is owed stays owed. */
  fun stopped() = finish(SyncOutcome.RETRY)

  /** True when a lift or the open sync holds the link. The run ends once nothing it sent is unanswered. */
  private fun giveWayIfHeld(): Boolean {
    if (!link.yields()) return false
    if (inFlight == 0) finish(SyncOutcome.RETRY)
    return true
  }

  private fun next() {
    if (giveWayIfHeld()) return
    val watch = watchId ?: return
    val batch = try {
      engine.batch(watch, sync, place)
    } catch (e: Exception) {
      log("the engine did not compose a batch: ${e.message}")
      return finish(SyncOutcome.RETRY)
    }
    if (batch == null) return finish(SyncOutcome.DONE)
    try {
      link.send(batch)
    } catch (e: Exception) {
      log("a background batch could not be handed to the link: ${e.message}")
      return finish(SyncOutcome.RETRY)
    }
    inFlight += 1
    awaiting = true
  }

  private fun finish(result: SyncOutcome) {
    if (outcome != null) return
    outcome = result
    if (holding) {
      holding = false
      link.release()
    }
  }
}

/**
 * Whether a run that ended with [outcome] on its [attempt], counted from zero, is tried again.
 * Past [BACKGROUND_SYNC_ATTEMPTS] it waits for the next ask.
 */
internal fun retriesAfter(outcome: SyncOutcome?, attempt: Int): Boolean =
  outcome != SyncOutcome.DONE && attempt + 1 < BACKGROUND_SYNC_ATTEMPTS
