package com.veloq.usbwatch

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The session's state reaches JavaScript as one event; every call returns at once and runs on the session's worker. */
class VeloqUsbWatchModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VeloqUsbWatch")

    Events("onState")

    OnCreate {
      WatchReadService.appContext = context.applicationContext
      WatchHub.listener = { state -> sendEvent("onState", mapOf("state" to state)) }
      WatchHub.get(context)
    }

    OnDestroy { WatchHub.listener = null }

    Function("state") { WatchHub.get(context).state.name.replaceFirstChar { it.lowercase() } }

    // The attach component is enabled only while the feature is on.
    Function("setEnabled") { on: Boolean ->
      WatchHub.setComponentEnabled(context, on)
      WatchHub.run { WatchHub.get(context).setEnabled(on) }
    }

    Function("tap") { WatchHub.tap(context, null) }

    Function("read") { WatchHub.run { WatchHub.get(context).read() } }

    Function("cancel") { WatchHub.get(context).cancel() }

    Function("stagedFiles") { WatchHub.get(context).finishedFiles }

    Function("consumed") { name: String -> WatchHub.get(context).consumed(name) }

    // Sign-out and library wipe.
    Function("wipe") { WatchHub.run { WatchHub.get(context).wipe() } }
  }
}
