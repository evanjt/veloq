package com.veloq.recording

/** The own notification of a workout that runs with no foreground service. */
internal const val STRENGTH_NOTIFICATION_ID = 0x53545247

/** Where a payload is posted: a notification is identified by its id and channel. */
internal data class PostTarget(val id: Int, val channelId: String)

/**
 * The service's notification is replaced in place where there is one. A payload with a channel
 * of its own has no service to wait for and posts its own. Anything else has no target yet.
 */
internal fun postTarget(service: PostTarget?, ownChannelId: String?): PostTarget? =
  service ?: ownChannelId?.let { PostTarget(STRENGTH_NOTIFICATION_ID, it) }

/** The workout's own notification a post onto a service's leaves behind, to take down. */
internal fun replacedOwnId(target: PostTarget): Int? =
  if (target.id == STRENGTH_NOTIFICATION_ID) null else STRENGTH_NOTIFICATION_ID
