package com.veloq.watch

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import com.veloq.recording.FINISH_LIFT_ACTION
import com.veloq.recording.ServiceAction

/**
 * The bridge to [WatchLink]: start and stop it, read its state, send one message, and hear what
 * arrives and each change of state. Messages cross as maps and are read by nobody here.
 */
class VeloqWatchModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val listener = object : WatchLinkListener {
    override fun onMessage(message: Map<String, Any?>) {
      sendEvent("onMessage", mapOf("message" to message))
    }

    override fun onState(status: LinkStatus) {
      sendEvent("onState", status.toMap())
    }

    override fun onRetryDue() {
      sendEvent("onRetry", emptyMap<String, Any?>())
    }
  }

  override fun definition() = ModuleDefinition {
    Name("VeloqWatch")

    Events("onMessage", "onState", "onRetry")

    OnCreate { WatchLink.listener = listener }

    // A runtime that goes takes the lift that started the link with it.
    OnDestroy {
      if (WatchLink.listener === listener) {
        WatchLink.listener = null
        WatchLink.stop()
        runCatching { appContext.reactContext?.let { WatchLinkService.stop(it) } }
      }
    }

    Function("state") { WatchLink.state(context) }

    Function("status") { WatchLink.status(context).toMap() }

    // The service starts only from the foreground, where a lift starts.
    // The lift's session and the label of its Finish button ride along so the service's first
    // notification can end the lift as the full one does.
    Function("start") { appId: String, title: String, companionAppId: String?, session: Double?, finishLabel: String? ->
      val state = WatchLink.start(context, appId, companionAppId)
      val actions = finishLabel?.let { listOf(ServiceAction(FINISH_LIFT_ACTION, it)) }.orEmpty()
      val held = state != WatchState.UNAVAILABLE &&
        WatchLinkService.start(context, title, session?.toLong() ?: 0L, actions)
      val status = WatchLink.status(context)
      mapOf(
        "state" to state,
        "heldLocked" to held,
        "reason" to if (state == WatchState.UNAVAILABLE) status.reason else null,
        "knownWatches" to status.knownWatches,
      )
    }

    // Opens the link with no service, to read the watch from Settings. A lift's start still holds it.
    Function("probe") { appId: String, companionAppId: String? ->
      WatchLink.start(context, appId, companionAppId)
    }

    AsyncFunction("info") { appIds: List<String>, promise: Promise ->
      WatchLink.info(appIds) { name, installed, versions ->
        promise.resolve(mapOf("watchName" to name, "installed" to installed, "versions" to versions))
      }
    }

    Function("openStore") { appId: String -> WatchLink.openStore(appId) }

    Function("askRetry") { delayMs: Double -> WatchLink.askRetry(delayMs.toLong()) }

    Function("cancelRetry") { WatchLink.cancelRetry() }

    Function("stop") {
      WatchLink.stop()
      WatchLinkService.stop(context)
    }

    AsyncFunction("send") { message: Map<String, Any?>, promise: Promise ->
      @Suppress("UNCHECKED_CAST")
      val outgoing = WatchValues.toWatch(message) as Map<String, Any?>
      WatchLink.send(outgoing) { result -> promise.resolve(result) }
    }
  }
}
