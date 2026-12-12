package com.veloq.recording

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat

private const val PREFERENCES = "veloq-recording-interrupted"
private const val KEY_SESSION = "session"
private const val KEY_CHANNEL = "channel"
private const val KEY_TITLE = "title"
private const val KEY_BODY = "body"

private const val CHANNEL_ID = "veloq-recording-interrupted"
private const val NOTICE_TAG = "veloq-recording-interrupted"
private const val NOTICE_ID = 0

private class PreferencesStore(context: Context) : InterruptedRideStore {
  private val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  override fun read(): InterruptedRideNotice? =
    InterruptedRide.notice(
      preferences.getLong(KEY_SESSION, 0L),
      preferences.getString(KEY_CHANNEL, null),
      preferences.getString(KEY_TITLE, null),
      preferences.getString(KEY_BODY, null)
    )

  override fun write(notice: InterruptedRideNotice) {
    preferences.edit()
      .putLong(KEY_SESSION, notice.session)
      .putString(KEY_CHANNEL, notice.channel)
      .putString(KEY_TITLE, notice.title)
      .putString(KEY_BODY, notice.body)
      .apply()
  }

  // Committed rather than applied: the process may be about to die, and a notice
  // left behind would tell the next start a finished ride was cut off.
  override fun remove() {
    preferences.edit().clear().commit()
  }
}

/** The Android half of [InterruptedRide]: the store it keeps and the notification it posts. */
object InterruptedRideNotifier {
  fun of(context: Context) = InterruptedRide(PreferencesStore(context.applicationContext))

  /** Called as the process starts, before any JavaScript, which a restart for a broadcast never runs. */
  fun postIfInterrupted(context: Context) {
    val notice = of(context).takeAtProcessStart() ?: return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    // Default importance, unlike the silent service channel: the rider's phone
    // is in a pocket, and a ride that stopped recording is worth a sound.
    // Channels exist from Android 8 (API 26); the minimum is 24.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, notice.channel, NotificationManager.IMPORTANCE_DEFAULT)
      )
    }
    manager.notify(NOTICE_TAG, NOTICE_ID, build(context, notice))
  }

  /** The ride is recording again, or the rider has dealt with it. */
  fun cancel(context: Context) {
    context.getSystemService(NotificationManager::class.java)?.cancel(NOTICE_TAG, NOTICE_ID)
  }

  private fun build(context: Context, notice: InterruptedRideNotice) =
    NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIcon(context))
      .setColor(colour(context))
      .setContentTitle(notice.title)
      .setContentText(notice.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(notice.body))
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setAutoCancel(true)
      // A tap on a notification is one of the starts Android lets bring the
      // location service back, so the ride resumes from here.
      .setContentIntent(RideLink.interrupted(context.packageName).pendingIntent(context))
      .build()

  private fun smallIcon(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (id != 0) id else context.applicationInfo.icon
  }

  // The brand tint `expo-notifications` writes beside the icon at prebuild, as
  // the other notifications read it.
  private fun colour(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon_color", "color", context.packageName)
    return if (id != 0) context.getColor(id) else NotificationCompat.COLOR_DEFAULT
  }
}
