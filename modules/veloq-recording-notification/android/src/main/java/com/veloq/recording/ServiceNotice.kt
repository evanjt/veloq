package com.veloq.recording

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat

private const val EXTRA_TITLE = "title"
private const val EXTRA_SESSION = "session"
private const val EXTRA_ACTION_IDS = "actionIds"
private const val EXTRA_ACTION_LABELS = "actionLabels"

/** The button that ends a live lift. A ride's Finish is `stop`, which only a ride answers. */
const val FINISH_LIFT_ACTION = "finishLift"

/** One button on a notification. `id` is what JavaScript is told when it is pressed. */
data class ServiceAction(val id: String, val label: String)

/** What a foreground service posts before the recording's own notification replaces it. */
data class ServiceNoticeSpec(
  val title: String,
  val link: RideLink,
  val session: Long,
  val actions: List<ServiceAction>
)

/**
 * The first notification of a service that keeps a recording alive: the indoor ride's and the
 * watch link's. Android shows it until the recording's own is posted over it, and keeps showing it
 * whenever that post is missed, so it opens the recording and can end it like the full one does.
 */
object ServiceNotice {
  /** A button needs the session it ends, so with none known the notification carries none. */
  fun spec(
    packageName: String,
    title: String,
    session: Long,
    actions: List<ServiceAction>
  ) = ServiceNoticeSpec(
    title = title,
    link = RideLink.recording(packageName),
    session = session,
    actions = if (session == 0L) emptyList() else actions
  )

  /** Written onto the intent that starts the service. */
  fun putExtras(intent: Intent, title: String, session: Long, actions: List<ServiceAction>): Intent =
    intent
      .putExtra(EXTRA_TITLE, title)
      .putExtra(EXTRA_SESSION, session)
      .putExtra(EXTRA_ACTION_IDS, actions.map { it.id }.toTypedArray())
      .putExtra(EXTRA_ACTION_LABELS, actions.map { it.label }.toTypedArray())

  fun fromIntent(context: Context, intent: Intent?): ServiceNoticeSpec {
    val ids = intent?.getStringArrayExtra(EXTRA_ACTION_IDS).orEmpty()
    val labels = intent?.getStringArrayExtra(EXTRA_ACTION_LABELS).orEmpty()
    return spec(
      context.packageName,
      intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "Recording" },
      intent?.getLongExtra(EXTRA_SESSION, 0L) ?: 0L,
      ids.zip(labels).map { (id, label) -> ServiceAction(id, label) }
    )
  }

  fun build(context: Context, channelId: String, spec: ServiceNoticeSpec): Notification {
    val builder = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(smallIcon(context))
      .setContentTitle(spec.title)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setVisibility(RecordingChannel.LOCK_SCREEN_VISIBILITY)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setContentIntent(spec.link.pendingIntent(context))
    spec.actions.forEachIndexed { index, action ->
      builder.addAction(0, action.label, actionIntent(context, action.id, index, spec.session))
    }
    return builder.build()
  }

  /**
   * `session` is the recording the button belongs to. The notification outlives the process that
   * drew it, so without it a press on a stale notification is replayed against whichever
   * recording is live when the queue is next drained.
   *
   * `FLAG_UPDATE_CURRENT` keeps the session current: the request code is reused across posts, so
   * the extras of the live intent are rewritten each time the notification is updated.
   */
  fun actionIntent(context: Context, action: String, requestCode: Int, session: Long): PendingIntent {
    val intent = Intent(context, RecordingActionReceiver::class.java)
      .setAction(BROADCAST_ACTION)
      .putExtra(ACTION_EXTRA, action)
      .putExtra(SESSION_EXTRA, session)
    return PendingIntent.getBroadcast(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun smallIcon(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (id != 0) id else context.applicationInfo.icon
  }
}
