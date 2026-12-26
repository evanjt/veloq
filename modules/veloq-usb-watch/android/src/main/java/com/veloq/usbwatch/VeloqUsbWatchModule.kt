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

    Events("onState", "onProgress")

    OnCreate {
      WatchReadService.appContext = context.applicationContext
      WatchHub.listener = { state -> sendEvent("onState", mapOf("state" to state)) }
      WatchHub.progressListener = { done, total -> sendEvent("onProgress", mapOf("done" to done, "total" to total)) }
      WatchHub.get(context)
    }

    OnDestroy {
      WatchHub.listener = null
      WatchHub.progressListener = null
    }

    Function("state") { WatchHub.get(context).state.name.replaceFirstChar { it.lowercase() } }

    // The attach component is enabled only while the feature is on.
    Function("setEnabled") { on: Boolean ->
      WatchHub.setComponentEnabled(context, on)
      WatchHub.run { WatchHub.get(context).setEnabled(on) }
    }

    // Reads the phone's device list only: no permission request, no open, no claim, no byte sent.
    Function("listed") { WatchHub.listed(context) }

    Function("tap") { WatchHub.tap(context, null) }

    Function("read") { WatchHub.run { WatchHub.get(context).read() } }

    Function("cancel") { WatchHub.get(context).cancel() }

    Function("watchInfo") { WatchHub.get(context).let { mapOf("name" to it.watchName, "serial" to it.watchSerial, "staging" to it.stagingPath) } }

    // The files the watch lists, as the engine's listing reads them. Null unless the session is ready.
    AsyncFunction("list") {
      WatchHub.call { WatchHub.get(context).list() }?.map {
        mapOf("folder" to WatchSession.ACTIVITY_PATH, "name" to it.name, "size" to it.size.toDouble(), "modified" to null)
      }
    }

    // Copies only the named files, then answers as `read` does through the state event.
    Function("readNamed") { names: List<String> -> WatchHub.run { WatchHub.get(context).readNamed(names) } }

    Function("stagedFiles") { WatchHub.get(context).finishedFiles }

    // The activity folder as last listed, or null before a listing and after unplug.
    Function("listing") {
      WatchHub.get(context).listing?.let { held ->
        mapOf(
          "device" to held.device,
          "files" to held.files.map { mapOf("folder" to WatchSession.ACTIVITY_PATH, "name" to it.name, "size" to it.size, "modified" to it.modified) },
        )
      }
    }

    // Copies one listed file into staging and resolves with its staged name, or null.
    AsyncFunction("readFile") { folder: String, name: String -> WatchHub.get(context).readFile(folder, name) }

    Function("consumed") { name: String -> WatchHub.get(context).consumed(name) }

    // Sign-out and library wipe.
    Function("wipe") { WatchHub.run { WatchHub.get(context).wipe() } }
  }
}
