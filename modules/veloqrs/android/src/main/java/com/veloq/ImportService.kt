package com.veloq

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/**
 * The foreground service an import holds while it runs.
 *
 * Android freezes a backgrounded app that holds no foreground service, and the engine's import
 * thread with it. This service keeps the process running from the copy of a pick, through its
 * scan, to the end of the job its preview confirms, with a notification that draws the bytes
 * copied, then the entries read, then the files stored. It reads the copy through [ImportStage]
 * and the job through [ImportBridge] once a second on a thread of its own, since no JavaScript
 * runs out of the foreground. While [preparing] is held the service stays between those steps,
 * when neither the copy nor the engine has anything running. When the job ends it stops, and if
 * the app is not in front it posts the outcome first, so an athlete who left an import running
 * hears that it finished. The texts come from JavaScript in the athlete's language, the counts
 * filled in here.
 */
class ImportService : Service() {
  private var poller: HandlerThread? = null
  private var handler: Handler? = null
  private var texts: Texts = Texts.EMPTY
  // Only a job this service watched has an outcome to post; a state an older job left has none.
  private var sawJob = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    texts = Texts.of(intent)
    ensureChannel()
    try {
      ServiceCompat.startForeground(
        this,
        PROGRESS_ID,
        progressNotification(null),
        foregroundType()
      )
    } catch (e: Exception) {
      // Android refused the start, from the background or past a type's daily limit. The import
      // runs on regardless while the app is in front.
      Log.w(TAG, "import service refused", e)
      stopSelf()
      return START_NOT_STICKY
    }
    if (handler == null) {
      val thread = HandlerThread("veloq-import-notice").also { it.start() }
      poller = thread
      handler = Handler(thread.looper).also { it.post(::poll) }
    }
    // A process that died with the import has no job left to watch; the next
    // launch takes the run up and starts this again.
    return START_NOT_STICKY
  }

  /** Android 15 ends a data sync service past its daily allowance; the import goes on unheld. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    poller?.quitSafely()
    poller = null
    handler = null
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  private fun poll() {
    val copied = ImportStage.progress()
    if (copied != null) {
      notify(PROGRESS_ID, copyNotification(copied))
      handler?.postDelayed(::poll, POLL_MS)
      return
    }
    val read = ImportBridge.progress()?.let { runCatching { JSONObject(it) }.getOrNull() }
    val phase = read?.optString("phase")
    if (phase == "running") {
      sawJob = true
      notify(PROGRESS_ID, progressNotification(read))
      handler?.postDelayed(::poll, POLL_MS)
      return
    }
    if (phase == "scanning" || preparing.get()) {
      notify(PROGRESS_ID, scanNotification(read?.takeIf { phase == "scanning" }))
      handler?.postDelayed(::poll, POLL_MS)
      return
    }
    if (sawJob && (phase == "done" || phase == "stopped") && !appInFront()) {
      notify(OUTCOME_ID, outcomeNotification(read, phase == "done"))
    }
    stopSelf()
  }

  private fun ongoing(title: String): NotificationCompat.Builder =
    base()
      .setContentTitle(title)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)

  /** The copy's bytes against the pick's size, drawn as a bar while the size is known. */
  private fun copyNotification(copied: ImportStage.Progress): android.app.Notification {
    val builder = ongoing(texts.copying.ifBlank { texts.running })
    if (copied.totalBytes <= 0) return builder.setProgress(0, 0, true).build()
    // The bar takes an Int, so a size past 2 GB is drawn in kilobytes.
    val scale = if (copied.totalBytes > Int.MAX_VALUE) 1024L else 1L
    val max = (copied.totalBytes / scale).toInt()
    return builder.setProgress(max, (copied.bytes / scale).toInt().coerceAtMost(max), false).build()
  }

  /** The scan's entries read, of the total once the collection says it. */
  private fun scanNotification(read: JSONObject?): android.app.Notification {
    val builder = ongoing(texts.scanning.ifBlank { texts.running })
    if (read == null) return builder.setProgress(0, 0, true).build()
    val total = if (read.isNull("total")) 0 else read.optInt("total")
    val seen = read.optInt("seen")
    builder.setContentText(texts.scanCounts(seen, total))
    return if (total > 0) {
      builder.setProgress(total, seen.coerceAtMost(total), false).build()
    } else {
      builder.setProgress(0, 0, true).build()
    }
  }

  private fun progressNotification(read: JSONObject?): android.app.Notification {
    val builder = ongoing(texts.running)
    if (read == null) return builder.setProgress(0, 0, true).build()
    val total = if (read.isNull("total")) 0 else read.optInt("total")
    val seen = read.optInt("seen")
    builder.setContentText(texts.counts(read))
    return if (total > 0) {
      builder.setProgress(total, seen.coerceAtMost(total), false).build()
    } else {
      builder.setProgress(0, 0, true).build()
    }
  }

  private fun outcomeNotification(read: JSONObject?, done: Boolean): android.app.Notification =
    base()
      .setContentTitle(if (done) texts.done else texts.stopped)
      .setContentText(read?.let { texts.counts(it) })
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .build()

  private fun base(): NotificationCompat.Builder {
    val builder = NotificationCompat.Builder(this, CHANNEL_ID).setSmallIcon(smallIcon())
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      builder.setContentIntent(
        PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE)
      )
    }
    return builder
  }

  private fun notify(id: Int, notification: android.app.Notification) {
    try {
      NotificationManagerCompat.from(this).notify(id, notification)
    } catch (e: SecurityException) {
      // Notifications were refused. The import runs on; only its report is lost.
    }
  }

  /** Low importance: the progress is a status line, and the outcome is read, not heard. */
  private fun ensureChannel() {
    val name = texts.channel.ifBlank { CHANNEL_ID }
    getSystemService(NotificationManager::class.java)?.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_LOW)
    )
  }

  private fun appInFront(): Boolean {
    val state = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(state)
    return state.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  private fun foregroundType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
    } else {
      0
    }

  private fun smallIcon(): Int {
    val id = resources.getIdentifier("notification_icon", "drawable", packageName)
    if (id != 0) return id
    return applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.stat_sys_download
  }

  /**
   * The notification's words, with `{stored}` and `{seen}` in [counts] filled per read, and
   * `{seen}` and `{total}` in the scan's lines.
   */
  private data class Texts(
    val channel: String,
    val running: String,
    val done: String,
    val stopped: String,
    private val countsTemplate: String,
    val copying: String,
    val scanning: String,
    private val scanCountsTemplate: String,
    private val scanSeenTemplate: String
  ) {
    fun counts(read: JSONObject): String =
      countsTemplate
        .replace("{stored}", read.optInt("stored").toString())
        .replace("{seen}", read.optInt("seen").toString())

    fun scanCounts(seen: Int, total: Int): String =
      if (total > 0) {
        scanCountsTemplate.replace("{seen}", seen.toString()).replace("{total}", total.toString())
      } else {
        scanSeenTemplate.replace("{seen}", seen.toString())
      }

    companion object {
      val EMPTY = Texts("", "", "", "", "", "", "", "", "")

      fun of(intent: Intent?): Texts {
        val extra = { key: String -> intent?.getStringExtra(key).orEmpty() }
        return Texts(
          extra("channel"),
          extra("running"),
          extra("done"),
          extra("stopped"),
          extra("counts"),
          extra("copying"),
          extra("scanning"),
          extra("scanCounts"),
          extra("scanSeen")
        )
      }
    }
  }

  companion object {
    private const val TAG = "VeloqImportService"
    private const val CHANNEL_ID = "veloq-import"
    private const val PROGRESS_ID = 0x1e01
    private const val OUTCOME_ID = 0x1e02
    private const val POLL_MS = 1_000L

    /**
     * Held from before a pick's copy until its scan has ended, so the service stays across the
     * moments between the copy, the scan and the preview when nothing reads as running.
     */
    val preparing = AtomicBoolean(false)

    /**
     * Hold the service for the import the engine runs. True when it was asked for; false when
     * Android refused a start, which it does from the background.
     */
    fun start(context: Context, texts: Map<String, String>): Boolean {
      val intent = Intent(context, ImportService::class.java)
      for ((key, value) in texts) intent.putExtra(key, value)
      return try {
        ContextCompat.startForegroundService(context, intent)
        true
      } catch (e: IllegalStateException) {
        // ForegroundServiceStartNotAllowedException: the app is not in front.
        Log.w(TAG, "import service not allowed to start", e)
        false
      } catch (e: SecurityException) {
        Log.w(TAG, "import service not permitted", e)
        false
      }
    }
  }
}
