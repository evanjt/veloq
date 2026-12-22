package com.veloq

import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Takes the push before Expo does.
 *
 * Expo registers its service at priority -1 for exactly this, so a subclass
 * at the default priority is the one FCM resolves. An activity event goes to
 * the worker and never to `super`: the JavaScript task would otherwise ingest
 * the same ride a second time and post a second entry for it. Everything
 * else, a wellness or fitness event or a wake with no event, is Expo's as
 * before, and so is the token, which the parent forwards. A sealed push is
 * opened first under the install's push key, and one that does not open is
 * dropped.
 */
class VeloqMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val reading = ActivityPushEvent.read(remoteMessage.data) { wire ->
      PushCredential.pushKey(applicationContext)?.let { key -> PushBridge.openSealed(key, wire) }
    }
    when (reading) {
      is ActivityPushEvent.Reading.Take -> {
        val activity = reading.activity
        ActivityPushWorker.enqueue(
          applicationContext,
          activity.activityId,
          activity.athleteId,
          activity.eventType,
          activity.sealed
        )
      }
      ActivityPushEvent.Reading.Pass -> super.onMessageReceived(remoteMessage)
      // A sealed push this install cannot open is not one it was sent, or one
      // it can say nothing true about: nothing is posted, fetched or routed.
      ActivityPushEvent.Reading.Drop -> Log.w(TAG, "a sealed push did not open, dropping it")
    }
  }

  private companion object {
    const val TAG = "VeloqPush"
  }
}
