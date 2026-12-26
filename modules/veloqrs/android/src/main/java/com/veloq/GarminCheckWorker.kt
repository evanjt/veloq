package com.veloq

import android.content.Context
import android.util.Log
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.File

/**
 * The background Garmin check with the app closed. A Garmin-only library has no webhook to wake
 * it, so every two to three hours, with a network, this opens the engine, hands it the key and
 * the token kept from the last check, and posts each entry the engine says is owed.
 *
 * The schedule is kept while a Garmin key is held and the engine says the check is wanted (ride
 * alerts on and the check chosen), with or without a widget. The app settles it each time it
 * leaves the screen, and a tick whose answer says the next would do nothing either ends it.
 */
class GarminCheckWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val app = applicationContext
    val key = PushCredential.garminKey(app)
    if (key == null || !open(app)) {
      settle(app)
      return Result.success()
    }
    val answer = check(app, key, DEADLINE_MS)
    if (answer?.endsSchedule == true) cancel(app)
    return Result.success()
  }

  companion object {
    private const val TAG = "VeloqGarminCheck"
    private const val UNIQUE_NAME = "garmin-check"

    /** The worker's own run, well inside the ten minutes the OS gives a worker. */
    private const val DEADLINE_MS = 60_000L

    /** The widget timer's run, which still has its own refresh to make afterwards. */
    private const val WIDGET_DEADLINE_MS = 20_000L

    /**
     * Schedule or cancel the check as the key and the engine say. It opens the engine, so it is
     * never called on the main thread.
     */
    @JvmStatic
    fun settle(context: Context) {
      val app = context.applicationContext
      try {
        val keyHeld = PushCredential.isGarminKeyStored(app)
        val wanted = keyHeld && open(app) && PushBridge.garminCheckWanted()
        val policy = GarminCheckDecision.periodic(keyHeld, wanted)
        if (policy == null) {
          cancel(app)
          if (!keyHeld) GarminTokenStore.clear(app)
        } else {
          WorkManager.getInstance(app)
            .enqueueUniquePeriodicWork(UNIQUE_NAME, policy, GarminCheckDecision.request())
        }
      } catch (e: Exception) {
        Log.w(TAG, "could not settle the background Garmin check", e)
      }
    }

    /** [settle], off the main thread, for a caller that is on it. */
    @JvmStatic
    fun settleInBackground(context: Context) {
      val app = context.applicationContext
      Thread({ settle(app) }, "garmin-check-settle").start()
    }

    /** Cancel the schedule and forget the kept token, for a wipe. */
    @JvmStatic
    fun forget(context: Context) {
      val app = context.applicationContext
      cancel(app)
      GarminTokenStore.clear(app)
    }

    /**
     * The widget timer's tick runs the check too. A ride the check stores is drawn by [check]
     * itself, so the tick does not draw it again. True when the check stored a ride.
     */
    @JvmStatic
    fun checkFromWidget(context: Context): Boolean {
      val app = context.applicationContext
      return try {
        val key = PushCredential.garminKey(app) ?: return false
        if (!open(app) || !PushBridge.garminCheckWanted()) return false
        (check(app, key, WIDGET_DEADLINE_MS)?.stored ?: 0) > 0
      } catch (e: Exception) {
        Log.w(TAG, "the widget tick's Garmin check failed", e)
        false
      }
    }

    /**
     * One check: the key and the kept token go to the engine, a new token is kept, and each owed
     * entry is posted and then confirmed only when the platform accepted the post, so a post that
     * was refused, or that the process does not live to make, stays owed.
     */
    private fun check(app: Context, key: String, deadlineMs: Long): GarminCheckDecision.Answer? {
      PushBridge.holdGarminKey(key)
      val raw = PushBridge.garminCheck(GarminTokenStore.read(app, key), deadlineMs)
      val answer = GarminCheckDecision.read(raw) ?: run {
        Log.w(TAG, "the background Garmin check gave no answer")
        return null
      }
      answer.token?.let { GarminTokenStore.write(app, key, it) }
      val posted = GarminCheckDecision.postOwed(
        answer.owed,
        post = { owed ->
          // An update of a confirmed entry changes it only while it is still in the tray: one the
          // athlete dismissed is not brought back, and the update is settled as not shown.
          if (owed.replace && !ActivityNotificationPoster.isInTray(app, owed.key)) true
          else ActivityNotificationPoster.post(app, owed.key, null, owed.title, owed.body, owed.type)
        },
        confirm = { owed -> PushBridge.confirmPulledRide(owed.key, owed.title, owed.body) })
      answer.notice?.let { notice ->
        val shown = ActivityNotificationPoster.post(
          app, GarminCheckDecision.NOTICE_TAG, null, notice.title, notice.body,
          link = android.net.Uri.parse(GarminCheckDecision.NOTICE_LINK))
        if (shown && notice.key.isNotEmpty()) {
          PushBridge.confirmPulledRide(notice.key, notice.title, notice.body)
        }
      }
      Log.i(TAG, "background Garmin check: ${answer.outcome}, $posted posted")
      if (GarminCheckDecision.redraws(answer)) redrawWidget(app)
      // A stored ride can set a best the watch still holds the old one of.
      if (answer.stored > 0) WatchSyncAsk.afterStore(app)
      return answer
    }

    /**
     * Rewrite the widget snapshot for the rides just stored, so the widget shows them as the
     * notification does. A failure costs the widget a refresh and never the check, whose posts
     * have already gone.
     */
    private fun redrawWidget(app: Context) {
      try {
        if (!NativeWidgetSnapshot.current(app)) {
          Log.w(TAG, "no widget snapshot after the background Garmin check, keeping the last one")
        }
      } catch (e: Exception) {
        Log.w(TAG, "widget redraw after the background Garmin check failed", e)
      }
    }

    private fun open(app: Context): Boolean =
      PushBridge.open(File(app.filesDir, ActivityPushWorker.DB_FILE).absolutePath)

    private fun cancel(app: Context) {
      WorkManager.getInstance(app).cancelUniqueWork(UNIQUE_NAME)
    }
  }
}
