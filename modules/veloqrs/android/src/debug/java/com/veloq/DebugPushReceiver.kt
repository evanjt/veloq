package com.veloq

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.delegates.FirebaseMessagingDelegate

/**
 * Hands the app a push as the messaging service would receive it. An `activity_id` and
 * `athlete_id` give an activity push; a `wake` id, with an optional `kind` of `quiet` or
 * `visible`, gives a link wake, which goes where Expo's service sends one.
 */
class DebugPushReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    val wake = DebugPushRequest.wakeData(intent.getStringExtra("wake"), intent.getStringExtra("kind"))
    if (wake != null) {
      val message = RemoteMessage.Builder("debug@fcm.googleapis.com")
        .setMessageId("debug-wake-${System.currentTimeMillis()}")
        .setData(wake)
        .build()
      FirebaseMessagingDelegate(app).onMessageReceived(message)
      return
    }
    val request = DebugPushRequest.fromIds(
      intent.getStringExtra("activity_id"),
      intent.getStringExtra("athlete_id")
    ) ?: return
    ActivityPushWorker.enqueue(app, request.activityId, request.athleteId)
  }
}
