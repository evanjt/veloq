package com.veloq.watch

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import com.veloq.recording.FINISH_LIFT_ACTION
import com.veloq.recording.ServiceAction

/**
 * The bridge to [WatchLink]: take and release the lift's, the page's and a sync's holds, read its
 * state, send one message, and hear what arrives and each change of state. Messages cross as maps and are read
 * by nobody here.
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

  /**
   * Take [hold] and answer the link's state, with whether the service holds the process. Only a
   * hold that [startsService] asks for it, through [startService].
   */
  private fun takeHold(
    hold: LinkHold,
    appId: String,
    startService: () -> Boolean,
  ): Pair<String, Boolean> {
    val state = WatchLink.hold(context, hold, appId)
    val held = state != WatchState.UNAVAILABLE && startsService(hold) && startService()
    return state to held
  }

  override fun definition() = ModuleDefinition {
    Name("VeloqWatch")

    Events("onMessage", "onState", "onRetry")

    OnCreate { WatchLink.listener = listener }

    // A runtime that goes takes the lift's and the page's holds with it, and leaves a sync's.
    OnDestroy {
      if (WatchLink.listener === listener) {
        WatchLink.listener = null
        WatchLink.releaseRuntimeHolds()
        runCatching { appContext.reactContext?.let { WatchLinkService.stop(it) } }
      }
    }

    Function("state") { WatchLink.state(context) }

    Function("status") { WatchLink.status(context).toMap() }

    // The service starts only from the foreground, where a lift starts.
    // The lift's session and the label of its Finish button ride along so the service's first
    // notification can end the lift as the full one does.
    Function("start") { appId: String, title: String, session: Double?, finishLabel: String? ->
      val actions = finishLabel?.let { listOf(ServiceAction(FINISH_LIFT_ACTION, it)) }.orEmpty()
      val (state, held) = takeHold(LinkHold.LIFT, appId) {
        WatchLinkService.start(context, title, session?.toLong() ?: 0L, actions)
      }
      val status = WatchLink.status(context)
      mapOf(
        "state" to state,
        "heldLocked" to held,
        "reason" to if (state == WatchState.UNAVAILABLE) status.reason else null,
        "knownWatches" to status.knownWatches,
      )
    }

    // The watch page's hold, which opens the link with no service and posts no notification.
    // The bridge's stop releases it.
    Function("probe") { appId: String ->
      takeHold(LinkHold.PAGE, appId) { false }.first
    }

    AsyncFunction("info") { appIds: List<String>, promise: Promise ->
      WatchLink.info(appIds) { name, installed, versions, unknown ->
        promise.resolve(
          mapOf("watchName" to name, "installed" to installed, "versions" to versions, "unknown" to unknown.toList()),
        )
      }
    }

    Function("openStore") { appId: String -> WatchLink.openStore(appId) }

    Function("askRetry") { delayMs: Double -> WatchLink.askRetry(delayMs.toLong()) }

    Function("cancelRetry") { WatchLink.cancelRetry() }

    // Releases the lift's and the page's holds. A sync's hold keeps the link open.
    Function("stop") {
      WatchLink.releaseRuntimeHolds()
      WatchLinkService.stop(context)
    }

    // A section sync's hold, which a JavaScript reload does not release. It starts no service.
    Function("holdSync") { appId: String ->
      takeHold(LinkHold.SYNC, appId) { false }.first
    }

    Function("releaseSync") { WatchLink.release(LinkHold.SYNC) }

    // Asks for the section sync that runs with Veloq closed, after a detection run or an edit and
    // when Veloq comes to the front.
    Function("askBackgroundSync") { BackgroundWatchSync.ask(context) }

    // A section batch, in the sync lane: behind every lift message and never while a lift holds
    // the link.
    AsyncFunction("sendSync") { message: Map<String, Any?>, promise: Promise ->
      @Suppress("UNCHECKED_CAST")
      val outgoing = WatchValues.toWatch(message) as Map<String, Any?>
      WatchLink.sendSync(outgoing) { result -> promise.resolve(result) }
    }

    AsyncFunction("send") { message: Map<String, Any?>, promise: Promise ->
      @Suppress("UNCHECKED_CAST")
      val outgoing = WatchValues.toWatch(message) as Map<String, Any?>
      WatchLink.send(outgoing) { result -> promise.resolve(result) }
    }
  }
}
