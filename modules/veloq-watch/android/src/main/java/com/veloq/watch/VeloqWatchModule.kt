package com.veloq.watch

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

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

    override fun onState(state: String) {
      sendEvent("onState", mapOf("state" to state))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("VeloqWatch")

    Events("onMessage", "onState")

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

    // The service starts only from the foreground, where a lift starts.
    Function("start") { appId: String, title: String, companionAppId: String? ->
      val state = WatchLink.start(context, appId, companionAppId)
      val held = state != WatchState.UNAVAILABLE && WatchLinkService.start(context, title)
      mapOf("state" to state, "heldLocked" to held)
    }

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
