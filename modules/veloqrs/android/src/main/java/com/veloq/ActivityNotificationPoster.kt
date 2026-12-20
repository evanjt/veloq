package com.veloq

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Posts the enriched activity notification from native code.
 *
 * The channel, the tag and the tap target are the ones the JavaScript task
 * used, so an athlete sees one kind of entry whichever path posted it: the
 * `veloq-activity` channel the app creates at launch, `activity-<id>` as the
 * tag so a second post for the same ride replaces the first without
 * sounding again, and a tap that opens the activity through the app's own
 * deep link.
 *
 * The link names the athlete the push was for. It bypasses the tap handler's
 * athlete check, so the app makes the same check on the link
 * (`src/app/+native-intent.ts`), and an entry that outlived its library opens
 * nothing in the next athlete's.
 *
 * The icon and colour are the app's notification resources, which
 * `expo-notifications` writes at prebuild. This module cannot name them at
 * compile time, so they are looked up, and the launcher icon stands in when
 * they are absent.
 */
object ActivityNotificationPoster {
  const val CHANNEL_ID = "veloq-activity"

  /**
   * The channel this one replaces, at high importance. Android keeps a
   * channel's importance once created, so the quieter channel took a new id
   * and the old one is deleted wherever the new one is made.
   */
  const val RETIRED_CHANNEL_ID = "veloq-insights"

  /**
   * Post the entry. True only when the platform accepted it, so a caller records
   * an announcement for an entry that reached the tray and not for one that
   * was refused.
   */
  @JvmStatic
  fun post(context: Context, activityId: String, athleteId: String?, title: String, body: String): Boolean {
    ensureChannel(context)
    val tap = Intent(Intent.ACTION_VIEW, activityLink(activityId, athleteId))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val pending = PendingIntent.getActivity(
      context,
      activityId.hashCode(),
      tap,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(smallIcon(context))
      .setColor(colour(context))
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setContentIntent(pending)
      .setAutoCancel(true)
      // A second post for the same ride replaces the entry in place, silently:
      // one ride alerts once, and a highlight added later is read, not heard.
      .setOnlyAlertOnce(true)
      .build()
    return try {
      val manager = NotificationManagerCompat.from(context)
      if (!manager.areNotificationsEnabled()) {
        false
      } else {
        manager.notify("activity-$activityId", 0, notification)
        true
      }
    } catch (e: SecurityException) {
      // POST_NOTIFICATIONS was withdrawn since the token was registered. The
      // library is up to date regardless, which is the half that matters.
      false
    }
  }

  /** Whether the entry for this ride is among the active notifications. */
  @JvmStatic
  fun isInTray(context: Context, activityId: String): Boolean =
    context.getSystemService(NotificationManager::class.java).activeNotifications
      .any { it.tag == "activity-$activityId" }

  /**
   * The link for a ride. A ride the phone pulled from Garmin was announced by the library that
   * holds it rather than for an intervals.icu athlete, so its link names none, the way the app's
   * own entry for it does.
   */
  @JvmStatic
  fun activityLink(activityId: String, athleteId: String?): Uri =
    if (athleteId == null) Uri.parse("veloq://activity/${Uri.encode(activityId)}")
    else Uri.parse("veloq://activity/${Uri.encode(activityId)}?athlete=${Uri.encode(athleteId)}")

  /**
   * The app creates this channel with the same importance on every launch,
   * named in the app's language. Creating it again changes nothing the athlete
   * set, and a push that somehow beats the first launch still has somewhere to
   * land, named in the device's language from the strings the app's prebuild
   * generates.
   */
  private fun ensureChannel(context: Context) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.deleteNotificationChannel(RETIRED_CHANNEL_ID)
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      appString(context, "notification_channel_insights_name") ?: CHANNEL_ID,
      NotificationManager.IMPORTANCE_DEFAULT
    )
    appString(context, "notification_channel_insights_description")?.let { channel.description = it }
    manager.createNotificationChannel(channel)
  }

  /**
   * A string the app's prebuild generates. This module cannot name the app's
   * resources at compile time, so they are looked up, the way the icon is.
   */
  private fun appString(context: Context, name: String): String? {
    val id = context.resources.getIdentifier(name, "string", context.packageName)
    return if (id != 0) context.getString(id) else null
  }

  private fun smallIcon(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    if (id != 0) return id
    // A notification with no icon is refused outright, so a package with no
    // launcher icon either, which is only ever a test harness, gets the
    // platform's.
    return context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
  }

  private fun colour(context: Context): Int {
    val id = context.resources.getIdentifier("notification_icon_color", "color", context.packageName)
    return if (id != 0) context.getColor(id) else NotificationCompat.COLOR_DEFAULT
  }
}
