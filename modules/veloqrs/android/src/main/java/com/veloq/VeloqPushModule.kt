package com.veloq

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * What JavaScript asks of the push path on Android. The wipe cancels queued
 * activity pushes and removes finished records, since both carry athlete and
 * activity ids in WorkManager's database, and ends the background Garmin check
 * with the token it kept. Creating the module at app start also settles the
 * widget's periodic refresh, and the app leaving the screen settles the
 * Garmin check, once every switch the athlete moved in the visit is stored.
 */
class VeloqPushModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VeloqPush")

    OnCreate {
      appContext.reactContext?.let { WidgetDataRefreshWorker.reconcile(it) }
    }

    OnActivityEntersBackground {
      appContext.reactContext?.let { GarminCheckWorker.settleInBackground(it) }
    }

    AsyncFunction("ensureActivityChannels") { names: Map<String, String> ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      ActivityChannels.ensure(context, names)
    }

    AsyncFunction("activityChannelBlocked") { type: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      ActivityChannels.isBlocked(context, type)
    }

    AsyncFunction("openActivityChannelSettings") { type: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      ActivityChannels.openSettings(context, type)
    }

    AsyncFunction("cancelQueuedActivityPushes") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      GarminCheckWorker.forget(context)
      ActivityPushWorker.cancelAll(context)
    }
  }
}
