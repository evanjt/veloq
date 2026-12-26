package com.veloq.watch

import android.app.Application
import android.content.Context
import com.veloq.ActivityPushWorker
import com.veloq.WatchSectionsBridge
import com.veloq.WatchSyncAsk
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import java.io.File
import java.util.concurrent.Executors

/**
 * Points the watch link at the engine when the process starts, so a section acknowledgement sent
 * while Veloq is closed is recorded with no JavaScript running, and lets the engine's own workers
 * ask for the background sync. Expo autolinking finds a package by a file named `*Package.kt` that
 * imports [Package].
 */
class VeloqWatchSectionsPackage : Package {
  override fun createApplicationLifecycleListeners(
    context: Context
  ): List<ApplicationLifecycleListener> = listOf(EngineSections)
}

private object EngineSections : ApplicationLifecycleListener {
  // The link calls on the main thread and the engine opens a database.
  private val worker = Executors.newSingleThreadExecutor()

  override fun onCreate(application: Application) {
    val path = File(application.filesDir, ActivityPushWorker.DB_FILE).absolutePath
    WatchLink.sections = { message ->
      val json = WatchSectionsJson.encode(message)
      worker.execute {
        WatchSectionsBridge.held(path, json)
        // Heard only once recorded, since the next batch is composed from what the watch named.
        BackgroundWatchSync.heard(message)
      }
    }
    WatchSyncAsk.ask = { context -> BackgroundWatchSync.ask(context) }
  }
}
