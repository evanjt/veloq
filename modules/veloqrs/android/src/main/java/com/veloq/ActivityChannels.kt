package com.veloq

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.provider.Settings

/**
 * One notification channel per kind of activity entry, so the system's own
 * settings can mute a kind on its own.
 *
 * The kinds are the engine's notification registry ids, the ones the push
 * answer names in its `type`, plus `recorded` for an entry no kind gates. They
 * mirror the registry by name, so a kind the registry gains and this list
 * lacks posts on the `recorded` channel until it is added here.
 *
 * The single `veloq-activity` channel they replace carried whatever importance
 * the athlete had set. Android keeps a channel's importance once created, so
 * each new channel is created with that importance and the old one is deleted
 * once. Android shows the athlete a count of deleted channels, so the split
 * is made once and the ids are not renamed again.
 */
object ActivityChannels {
  const val PREFIX = "veloq-activity-"
  const val RECORDED = "recorded"

  /** The channel that carried every entry before the split. */
  const val SINGLE_CHANNEL_ID = "veloq-activity"

  /** The channel the single one replaced. */
  const val INSIGHTS_CHANNEL_ID = "veloq-insights"

  val RETIRED_CHANNEL_IDS = listOf(INSIGHTS_CHANNEL_ID, SINGLE_CHANNEL_ID)

  val TYPES = listOf(
    "sectionPr",
    "fasterThanUsual",
    "fitnessMilestone",
    "slowerThanUsual",
    "strengthSession",
    "recorded"
  )

  // The platform's values, held here so the mapping is testable off a device.
  const val IMPORTANCE_NONE = 0
  const val IMPORTANCE_LOW = 2
  const val IMPORTANCE_DEFAULT = 3

  @JvmStatic
  fun channelFor(type: String?): String =
    PREFIX + (type?.takeIf { it in TYPES } ?: RECORDED)

  /** The generated string resource that names the type's channel. */
  @JvmStatic
  fun nameResource(type: String): String = "notification_channel_${type}_name"

  /**
   * The importance a new channel starts with, given the retired channel's:
   * what the athlete set there carries over, a mute included, and a device
   * that never had the channel starts at the default.
   */
  @JvmStatic
  fun importanceToCopy(old: Int?): Int = old ?: IMPORTANCE_DEFAULT

  /**
   * Create the channel of every kind, then delete the retired ones. Creating
   * a channel that exists renames it and changes nothing the athlete set, so
   * this runs again when the language changes. The importance is read from the
   * single channel before it goes, so the order is what keeps a mute.
   */
  @JvmStatic
  @JvmOverloads
  fun ensure(context: Context, names: Map<String, String> = emptyMap()) {
    val manager = context.getSystemService(NotificationManager::class.java)
    val old = manager.getNotificationChannel(SINGLE_CHANNEL_ID)?.importance
    for (type in TYPES) {
      val id = channelFor(type)
      val channel = NotificationChannel(
        id,
        names[type]?.takeIf { it.isNotBlank() } ?: appString(context, nameResource(type)) ?: id,
        importanceToCopy(old)
      )
      manager.createNotificationChannel(channel)
    }
    for (id in RETIRED_CHANNEL_IDS) manager.deleteNotificationChannel(id)
  }

  /** Whether the system's settings have this kind's channel muted. */
  @JvmStatic
  fun isBlocked(context: Context, type: String): Boolean {
    val manager = context.getSystemService(NotificationManager::class.java)
    return manager.getNotificationChannel(channelFor(type))?.importance == NotificationManager.IMPORTANCE_NONE
  }

  /** Open the system settings page of this kind's channel. */
  @JvmStatic
  fun openSettings(context: Context, type: String) {
    val intent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
      .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      .putExtra(Settings.EXTRA_CHANNEL_ID, channelFor(type))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }

  /**
   * A string the app's prebuild generates. This module cannot name the app's
   * resources at compile time, so they are looked up.
   */
  private fun appString(context: Context, name: String): String? {
    val id = context.resources.getIdentifier(name, "string", context.packageName)
    return if (id != 0) context.getString(id) else null
  }
}
