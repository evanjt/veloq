package com.veloq

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequest
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.File
import org.json.JSONObject

/**
 * One activity push, off the messaging service's thread.
 *
 * `onMessageReceived` has a ceiling of twenty seconds and the enrichment
 * waits on two fetches of up to fifteen each, so the service hands the id
 * here and returns. Expedited on Android 12 and later, where that is a job
 * with a budget the OS grants for exactly this; plain work below, where an
 * expedited request is a foreground service and a tray entry of its own.
 *
 * The worker carries what a cold process lacks: the database path, which is
 * the one `routeDbLocation.ts` gives Android, and the credential out of the
 * secure store. Rust does the rest and answers with the notification to post.
 *
 * It posts nothing on a signed-out device and nothing for another athlete's push. It answers
 * with one for every other outcome, a plain entry naming the ride where the ladder had no sentence, because the server
 * no longer sends a placeholder to Android and a ride that reached the phone
 * with no tray entry at all cannot be opened from the tray.
 */
class ActivityPushWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val activityId = inputData.getString(KEY_ACTIVITY_ID) ?: return Result.failure()
    val athleteId = inputData.getString(KEY_ATHLETE_ID) ?: return Result.failure()
    val eventType = inputData.getString(KEY_EVENT_TYPE)
    val sealed = inputData.getBoolean(KEY_SEALED, false)
    val dbPath = File(applicationContext.filesDir, DB_FILE).absolutePath
    val gate = ActivityPushResponse.gate(NativeWidgetSnapshot.credential(applicationContext), athleteId) {
      PushBridge.open(dbPath)
      ActivityPushResponse.Switch.of(PushBridge.notificationsOff())
    }
    if (gate == ActivityPushResponse.Gate.Silent) {
      Log.w(TAG, "signed out, notifications off or another athlete's push for $activityId, posting nothing")
      return Result.success()
    }
    val credential = (gate as? ActivityPushResponse.Gate.Ready)?.credential
    val ready = if (credential != null) {
      PushBridge.prepare(dbPath, credential.method, credential.secret, credential.athleteId)
    } else {
      PushBridge.open(dbPath)
      false
    }
    if (!PushBridge.admitPush(sealed)) {
      Log.w(TAG, "a plain push for $activityId after a sealed one, posting nothing")
      return Result.success()
    }
    if (!ready && !ActivityPushResponse.fallbackAllowed(ActivityPushResponse.Switch.of(PushBridge.notificationsOff()))) {
      Log.w(TAG, "notifications off for $activityId, posting nothing")
      return Result.success()
    }
    val unavailableReason = if (credential == null) "missing credential"
      else if (!ready) "engine or credential refused"
      else null
    if (ready) PushBridge.holdGarminKey(PushCredential.garminKey(applicationContext))
    val json = if (ready) PushBridge.activityPush(activityId, athleteId, eventType) else null
    val decision = ActivityPushResponse.resolve(
      json,
      unavailableReason,
      { PushBridge.fallbackNotification() },
      { reason -> PushBridge.recordFailure(activityId, reason) }
    )
    if (decision.failureReason != null) {
      Log.w(TAG, "${decision.failureReason} for $activityId, posting plain entry")
    }
    val notification = decision.notification
    if (notification == null) {
      if (decision.failureReason != null) {
        Log.w(TAG, "plain entry unavailable for $activityId, retrying")
        return Result.retry()
      }
      Log.w(TAG, "notifications off or athlete mismatch for $activityId")
      return Result.success()
    }
    val key = decision.keyOr(activityId)
    if (decision.postsWhen { ActivityNotificationPoster.isInTray(applicationContext, key) }) {
      val title = notification.optString("title")
      val body = notification.optString("body")
      if (ActivityNotificationPoster.post(
          applicationContext,
          key,
          athleteId,
          title,
          body,
          notification.optString("type").ifEmpty { null }
        )) {
        PushBridge.confirmPushPosted(key, title, body)
      } else {
        Log.w(TAG, "the platform refused the entry for $activityId, recording no announcement")
      }
    } else {
      Log.w(TAG, "the tray already holds the entry for $activityId, posting nothing")
    }
    if (decision.refreshesWidget) {
      refreshWidget(activityId)
      // A stored ride can set a best the watch still holds the old one of.
      WatchSyncAsk.afterStore(applicationContext)
    }
    return Result.success()
  }

  /**
   * Rewrite the widget snapshot for the ride just stored. The app writes it
   * when it next runs, and until then the widget would show the form, fitness
   * and latest ride from before this one. A failure here costs the widget a
   * refresh and never the push, which has already posted.
   */
  private fun refreshWidget(activityId: String) {
    try {
      if (!NativeWidgetSnapshot.current(applicationContext)) {
        Log.w(TAG, "no widget snapshot after $activityId, keeping the last one")
      }
    } catch (e: Exception) {
      Log.w(TAG, "widget refresh after $activityId failed", e)
    }
  }

  companion object {
    private const val TAG = "VeloqPush"
    private const val KEY_ACTIVITY_ID = "activityId"
    private const val KEY_ATHLETE_ID = "athleteId"
    private const val KEY_EVENT_TYPE = "eventType"
    private const val KEY_SEALED = "sealed"

    /** The app's database, the same file the widget snapshot sits beside. */
    const val DB_FILE = "routes.db"

    /**
     * Queue the push for `activityId`. Unique per activity and kept, so the
     * visible push and the silent one behind it, or a webhook delivered
     * twice, cost one run.
     */
    @JvmStatic
    fun enqueue(
      context: Context,
      activityId: String,
      athleteId: String,
      eventType: String? = null,
      sealed: Boolean = false
    ) {
      val request = OneTimeWorkRequest.Builder(ActivityPushWorker::class.java)
        .setInputData(Data.Builder()
          .putString(KEY_ACTIVITY_ID, activityId)
          .putString(KEY_ATHLETE_ID, athleteId)
          .putString(KEY_EVENT_TYPE, eventType)
          .putBoolean(KEY_SEALED, sealed)
          .build())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        request.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      }
      WorkManager.getInstance(context.applicationContext)
        .enqueueUniqueWork("activity-push-$athleteId-$activityId", ExistingWorkPolicy.KEEP, request.build())
    }

    /** Cancel queued pushes and remove finished work records carrying athlete ids. */
    @JvmStatic
    fun cancelAll(context: Context) {
      val manager = WorkManager.getInstance(context.applicationContext)
      try {
        manager.cancelAllWorkByTag(ActivityPushWorker::class.java.name).result.get()
      } finally {
        manager.pruneWork().result.get()
      }
    }
  }
}
