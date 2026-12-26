package com.veloq

import com.facebook.react.bridge.ReadableMap
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.concurrent.thread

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

    // Counting placed widgets asks the launcher over binder, so it runs off the start-up path.
    OnCreate {
      appContext.reactContext?.let { context ->
        thread(name = "veloq-widget-reconcile") { WidgetDataRefreshWorker.reconcile(context) }
      }
    }

    OnActivityEntersBackground {
      appContext.reactContext?.let { GarminCheckWorker.settleInBackground(it) }
    }

    AsyncFunction("ensureActivityChannels") { names: ReadableMap ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      // A ReadableMap skips the reflective converter a typed Map takes on first use.
      val texts = names.toHashMap().mapValues { it.value.toString() }
      ActivityChannels.ensure(context, texts)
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
