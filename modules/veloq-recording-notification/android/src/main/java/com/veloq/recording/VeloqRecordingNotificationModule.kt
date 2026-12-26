package com.veloq.recording

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.PowerManager
import android.graphics.Color
import android.util.Log
import androidx.core.app.NotificationCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import org.json.JSONObject

// The service posts its notification asynchronously after the app backgrounds,
// so the first update can arrive before there is anything to replace.
private const val RETRY_DELAY_MS = 400L
private const val MAX_RETRIES = 6
private const val VIBRATION_MS = 400L

/**
 * Re-posts the ride's foreground-service notification with the ride on it, and posts a
 * standalone one for a workout that runs with no service.
 *
 * A GPS ride's service is expo-location's and nothing here owns it. Android
 * identifies a notification by its id and channel, so posting the same pair
 * replaces the content of the one `startForeground` put up while leaving the
 * service's lifecycle to expo-location, which is what the recording's
 * kill-and-restore path depends on. An indoor ride's service is
 * [IndoorRecordingService], started and stopped from here.
 */
class VeloqRecordingNotificationModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  // One thread for every post, retry and cancel.
  //
  // `build` rasterises a 1024x448 trace before `notify`, which is 1.8 MB and a
  // path draw, and `update` is called once per location batch and on every lap.
  // As a synchronous `Function` all of that ran on the JS thread.
  //
  // Serial rather than pooled, for two reasons. Two posts must not land out of
  // order, or the notification shows the older ride. And the scratch bitmap
  // `RecordingTrace` reuses belongs to whichever thread draws it, so there must
  // only ever be one.
  private val worker = Executors.newSingleThreadScheduledExecutor { runnable ->
    Thread(runnable, "veloq-recording-notification").apply { isDaemon = true }
  }
  private var pendingRetry: ScheduledFuture<*>? = null

  // The last payload posted, so a service that reaches the foreground after the post was made, or
  // after the post gave up waiting for it, is given the recording again.
  private var lastPayload: JSONObject? = null

  private val actionRoute = ActionRoute { action, session ->
    sendEvent("onAction", mapOf("action" to action, "session" to session))
  }

  override fun definition() = ModuleDefinition {
    Name("VeloqRecordingNotification")

    Events("onAction")

    OnCreate { live = this@VeloqRecordingNotificationModule }

    OnStartObserving("onAction") { actionRoute.startObserving() }

    OnStopObserving("onAction") { actionRoute.stopObserving() }

    OnDestroy {
      if (live === this@VeloqRecordingNotificationModule) live = null
      onWorker { cancelRetry() }
      worker.shutdown()
    }

    // The JSON is parsed on the worker too. A trace of several hundred points
    // is a page of parsing, and doing it here to hand over a `JSONObject` would
    // leave the JS thread paying for the half that is cheapest to move.
    Function("update") { json: String ->
      LiveRide.reported = true
      onWorker {
        val payload = JSONObject(json)
        lastPayload = payload
        armInterruptedRide(payload)
        post(payload, 0)
        if (payload.optBoolean("vibrate")) vibrateOnce()
      }
    }

    // `manager.notify` took ownership of the id from the service, so nothing in
    // the service's lifecycle takes the notification down. Cancelling is the
    // only thing that does.
    Function("clear") {
      LiveRide.reported = false
      onWorker {
        lastPayload = null
        cancelRetry()
        cancelNotification()
        InterruptedRideNotifier.of(context).disarmed()
      }
    }

    // Synchronous, so the channel exists before the location service starts and
    // creates its own. Creating a channel is one binder call.
    Function("nameChannel") { name: String, description: String ->
      val spec = RecordingChannel.spec(context.packageName, name, description) ?: return@Function
      val manager = context.getSystemService(NotificationManager::class.java) ?: return@Function
      manager.createNotificationChannel(
        NotificationChannel(spec.id, spec.name, spec.importance).apply {
          this.description = spec.description
        }
      )
    }

    Function("clearInterrupted") { onWorker { InterruptedRideNotifier.cancel(context) } }

    // Whether the athlete has exempted the app from battery optimisation, so the
    // record screen asks only while a long ride can still be killed. A binder
    // call into the power service and nothing more, so it runs on the caller.
    Function("batteryOptimisationExempt") {
      val power = context.getSystemService(PowerManager::class.java)
      power?.isIgnoringBatteryOptimizations(context.packageName) == true
    }

    // The title and session the service's first notification names, and the buttons it carries.
    Function("startIndoorService") { json: String ->
      val request = JSONObject(json)
      val actions = request.optJSONArray("actions")
      IndoorRecordingService.start(
        context,
        request.optString("title"),
        request.optLong("session"),
        List(actions?.length() ?: 0) {
          val action = actions!!.getJSONObject(it)
          ServiceAction(action.optString("id"), action.optString("label"))
        }
      )
    }

    Function("stopIndoorService") { IndoorRecordingService.stop(context) }

    Function("drainPendingActions") { RecordingActionReceiver.drainPending(context) }

    // Whether the location foreground service is actually running.
    Function("serviceRunning") { LiveRide.locationServiceRunning(context) }
  }

  /**
   * A live ride, so a process that dies from here on owes the rider a notice at
   * its next start. Live also means recording again, so a notice from an
   * earlier death has been answered: arming after a start took the notice is
   * exactly that moment, and every later batch has nothing to cancel.
   */
  private fun armInterruptedRide(payload: JSONObject) {
    val interrupted = payload.optJSONObject("interrupted")
    val notice = InterruptedRide.notice(
      payload.optLong("session"),
      interrupted?.optString("channel"),
      interrupted?.optString("title"),
      interrupted?.optString("body")
    ) ?: return
    if (InterruptedRideNotifier.of(context).armed(notice)) InterruptedRideNotifier.cancel(context)
  }

  /**
   * The ride's foreground-service notification, expo-location's for a GPS ride
   * or [IndoorRecordingService]'s for an indoor one, or null when there is none.
   */
  private fun serviceNotification(): android.service.notification.StatusBarNotification? {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return null
    return manager.activeNotifications.firstOrNull {
      val channel = it.notification.channelId ?: return@firstOrNull false
      channel.endsWith(":$LOCATION_TASK_NAME") || channel.endsWith(":$INDOOR_CHANNEL_SUFFIX")
    }
  }

  private fun cancelNotification() {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    manager.cancel(STRENGTH_NOTIFICATION_ID)
    val target = serviceNotification() ?: return
    manager.cancel(target.id)
  }

  private fun cancelRetry() {
    pendingRetry?.cancel(false)
    pendingRetry = null
  }

  /**
   * Run `block` on the worker, swallowing what it throws.
   *
   * A `Function` body throws back into JavaScript, which the caller catches
   * (`updateRecordingNotification`). Off the thread there is nobody to catch
   * it, and an uncaught throw on an executor takes the process down, so the one
   * that matters, a react context lost mid-ride, is caught here instead.
   */
  internal fun onWorker(block: () -> Unit) {
    try {
      worker.execute {
        try {
          block()
        } catch (e: Exception) {
          Log.w(TAG, "recording notification update failed", e)
        }
      }
    } catch (e: RejectedExecutionException) {
      // The module is being torn down. There is nothing left to draw on.
    }
  }

  // One short pulse for a departure from the followed route. The channel is silent, so the
  // notification cannot do it, and no view is on screen for the haptics owner to act through.
  private fun vibrateOnce() {
    val vibrator = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
      context.getSystemService(android.os.VibratorManager::class.java)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      context.getSystemService(Context.VIBRATOR_SERVICE) as? android.os.Vibrator
    } ?: return
    if (!vibrator.hasVibrator()) return
    vibrator.vibrate(
      android.os.VibrationEffect.createOneShot(VIBRATION_MS, android.os.VibrationEffect.DEFAULT_AMPLITUDE)
    )
  }

  internal fun post(payload: JSONObject, attempt: Int) {
    cancelRetry()
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    // A held payload speaks for a service kept up after the workout stopped, so with no service
    // there is nothing for it to say and the workout's own notification must not outlive it.
    if (payload.optBoolean("held")) manager.cancel(STRENGTH_NOTIFICATION_ID)
    val service = serviceNotification()?.let { PostTarget(it.id, it.notification.channelId) }
    val target = postTarget(service, ownChannel(payload))
    if (target == null) {
      if (attempt >= MAX_RETRIES) return
      pendingRetry = worker.schedule(
        { onWorker { post(payload, attempt + 1) } },
        RETRY_DELAY_MS,
        TimeUnit.MILLISECONDS
      )
      return
    }
    manager.notify(target.id, build(payload, target.channelId))
    replacedOwnId(target)?.let { manager.cancel(it) }
  }

  /**
   * The channel a payload posts on when no service holds one, made or renamed here, or null for
   * a payload that waits for its service's notification.
   */
  private fun ownChannel(payload: JSONObject): String? {
    val spec = RecordingChannel.workoutSpec(context.packageName, payload.optString("ownChannel"))
      ?: return null
    val manager = context.getSystemService(NotificationManager::class.java) ?: return null
    manager.createNotificationChannel(
      NotificationChannel(spec.id, spec.name, spec.importance).apply {
        setSound(null, null)
        enableVibration(false)
      }
    )
    return spec.id
  }

  private fun build(payload: JSONObject, channelId: String): android.app.Notification {
    val accent = parseColor(payload.optString("accentColor"))
    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(smallIcon())
      .setContentTitle(payload.optString("title"))
      .setContentText(contentText(payload))
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setVisibility(RecordingChannel.LOCK_SCREEN_VISIBILITY)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      // A silent builder groups the notification with the silent ones. A service's notification
      // is silent; the workout's own channel is default importance and already makes no sound.
      .setSilent(channelId != RecordingChannel.workoutId(context.packageName))
      .setColorized(true)
      .setColor(accent)

    // Android ticks the chronometer itself, so a suspended process still shows a
    // moving clock. A paused ride shows the frozen figure instead: a running
    // chronometer would count time the ride did not spend moving.
    if (payload.optBoolean("running")) {
      builder.setUsesChronometer(true).setWhen(payload.optLong("chronometerBase"))
      // A rest counts down to its end; `chronometerBase` is that moment rather than a start.
      if (payload.optBoolean("countdown")) builder.setChronometerCountDown(true)
    } else {
      builder.setUsesChronometer(false).setShowWhen(false)
      builder.setSubText(payload.optString("elapsedText"))
    }

    builder.setContentIntent(RideLink.recording(context.packageName).pendingIntent(context))

    val actions = payload.optJSONArray("actions")
    for (i in 0 until (actions?.length() ?: 0)) {
      val action = actions!!.getJSONObject(i)
      val id = action.optString("id")
      builder.addAction(
        0,
        action.optString("label"),
        ServiceNotice.actionIntent(context, id, i, payload.optLong("session"))
      )
    }

    trace(payload)?.let { bitmap ->
      builder.setLargeIcon(bitmap)
      builder.setStyle(
        NotificationCompat.BigPictureStyle()
          .bigPicture(bitmap)
          // Otherwise the same trace shows twice once the notification expands.
          .bigLargeIcon(null as android.graphics.Bitmap?)
      )
    }

    return builder.build()
  }

  // The off-route line leads, then the workout step, then the figures: a step never takes the
  // place of the off-route line.
  private fun contentText(payload: JSONObject): String {
    val parts = listOf("guidance", "step").mapNotNull { key ->
      if (payload.isNull(key)) null else payload.optString(key).ifEmpty { null }
    }
    return (parts + payload.optString("body")).joinToString(" · ")
  }

  private fun trace(payload: JSONObject): android.graphics.Bitmap? {
    val array = payload.optJSONArray("trace") ?: return null
    val flat = DoubleArray(array.length()) { array.optDouble(it) }
    return RecordingTrace.render(flat, parseColor(payload.optString("traceColor")))
  }

  private fun smallIcon(): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (id != 0) id else context.applicationInfo.icon
  }

  private fun parseColor(value: String?): Int =
    try {
      Color.parseColor(value)
    } catch (e: Exception) {
      Color.WHITE
    }

  companion object {
    private const val TAG = "VeloqRecordingNotif"

    // The receiver runs in this process but is constructed by the system, so the
    // live module is reached through here rather than through an injection.
    private var live: VeloqRecordingNotificationModule? = null

    /** True when a JavaScript subscriber was attached and took the press. */
    /**
     * The service has reached the foreground, so the last payload is posted onto its notification.
     * A post made before that waited on timed retries, and one that ran out of them left the
     * service's first notification standing.
     */
    fun serviceReachedForeground() {
      val module = live ?: return
      module.onWorker { module.lastPayload?.let { module.post(it, 0) } }
    }

    fun dispatch(action: String, session: Long): Boolean {
      val module = live ?: return false
      return module.actionRoute.dispatch(action, session)
    }
  }
}
