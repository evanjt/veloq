package com.veloq.watch

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.veloq.ActivityPushWorker
import com.veloq.WatchSectionsBridge
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import org.json.JSONArray

/** The Veloq field's Connect IQ app, the one the open sync holds the link for. */
internal const val SECTIONS_APP_ID = "54b9abf4-76e6-4fdd-a19b-07e58a49266d"

/**
 * The section sync to the watch with Veloq closed, as one unique WorkManager job. Asked for after
 * a ride is stored, after a detection run or an edit, and when Veloq comes to the front. It posts
 * no notification and runs behind the experimental background check, which the engine reads.
 */
class BackgroundWatchSync(context: Context, params: WorkerParameters) : Worker(context, params) {
  private val events = LinkedBlockingQueue<WatchSyncRun.() -> Unit>()

  override fun doWork(): Result {
    val path = File(applicationContext.filesDir, ActivityPushWorker.DB_FILE).absolutePath
    val run = WatchSyncRun(
      engine = BridgeEngine(path),
      link = LinkPort(applicationContext) { events.add(it) },
      sync = (System.currentTimeMillis() / 1000) % (1L shl 31),
      startedAt = System.currentTimeMillis(),
      log = { Log.w(TAG, it) },
    )
    active = events
    try {
      run.start(System.currentTimeMillis())
      while (run.outcome == null && !isStopped) {
        events.poll(TICK_MS, TimeUnit.MILLISECONDS)?.invoke(run)
        run.tick(System.currentTimeMillis())
      }
    } finally {
      if (active === events) active = null
      run.stopped()
    }
    Log.i(TAG, "background watch sync ended ${run.outcome} on attempt $runAttemptCount")
    return if (retriesAfter(run.outcome, runAttemptCount)) Result.retry() else Result.success()
  }

  companion object {
    private const val TAG = "VeloqWatchSync"
    private const val UNIQUE_NAME = "watch-section-sync"
    private const val TICK_MS = 250L

    // Gathers the asks of one burst, a ride stored and its detection run, into one run.
    private const val ASK_DELAY_MS = 5_000L
    private const val FIRST_WAIT_MS = 60_000L

    @Volatile
    private var active: LinkedBlockingQueue<WatchSyncRun.() -> Unit>? = null

    // Asking reads WorkManager's own database, which is not done on the main thread.
    private val asker = Executors.newSingleThreadExecutor()

    /** A `held` message the engine has recorded, for the run going now. */
    internal fun heard(message: Map<String, Any?>) {
      active?.add { held(message) }
    }

    /**
     * Ask for a run. A run going now is left to finish, since it composes each batch from the
     * engine as it stands. One waiting, or out of tries, is replaced by a fresh one.
     */
    @JvmStatic
    fun ask(context: Context) {
      val app = context.applicationContext
      asker.execute {
        try {
          val manager = WorkManager.getInstance(app)
          val running = manager.getWorkInfosForUniqueWork(UNIQUE_NAME).get()
            .any { it.state == WorkInfo.State.RUNNING }
          val request = OneTimeWorkRequest.Builder(BackgroundWatchSync::class.java)
            .setInitialDelay(ASK_DELAY_MS, TimeUnit.MILLISECONDS)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, FIRST_WAIT_MS, TimeUnit.MILLISECONDS)
            .build()
          val policy = if (running) ExistingWorkPolicy.KEEP else ExistingWorkPolicy.REPLACE
          manager.enqueueUniqueWork(UNIQUE_NAME, policy, request)
        } catch (e: Exception) {
          Log.w(TAG, "could not ask for the background watch sync", e)
        }
      }
    }
  }
}

/** The engine through its JNI bridge, opened at [path]. */
private class BridgeEngine(private val path: String) : WatchSyncEngine {
  override fun owed(): Set<String> {
    val text = WatchSectionsBridge.owed(path) ?: throw IllegalStateException("the engine did not open")
    val list = JSONArray(text)
    return (0 until list.length()).map { list.getString(it) }.toSet()
  }

  override fun batch(watchId: String, sync: Long, place: Int): Map<String, Any?>? {
    val text = WatchSectionsBridge.batch(path, watchId, sync, place)
      ?: throw IllegalStateException("the engine did not compose a batch")
    if (text.isEmpty()) return null
    @Suppress("UNCHECKED_CAST")
    return WatchSectionsJson.decode(text) as? Map<String, Any?>
      ?: throw IllegalStateException("the batch is not a dictionary")
  }
}

/** The process's one watch link, under the background hold. */
private class LinkPort(
  private val app: Context,
  private val post: (WatchSyncRun.() -> Unit) -> Unit,
) : WatchSyncLink {
  override fun hold(): Boolean =
    WatchLink.hold(app, LinkHold.BACKGROUND, SECTIONS_APP_ID) != WatchState.UNAVAILABLE

  override fun release() = WatchLink.release(LinkHold.BACKGROUND)

  override fun watch(): String? = WatchLink.watchId

  override fun yields(): Boolean = WatchLink.held.let { LinkHold.LIFT in it || LinkHold.SYNC in it }

  override fun send(message: Map<String, Any?>) {
    @Suppress("UNCHECKED_CAST")
    val outgoing = WatchValues.toWatch(message) as Map<String, Any?>
    WatchLink.sendSync(outgoing) { result -> post { sent(result) } }
  }
}
