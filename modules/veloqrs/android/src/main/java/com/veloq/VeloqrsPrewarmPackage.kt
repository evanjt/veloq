package com.veloq

import android.app.Activity
import android.content.Context
import android.os.Bundle
import android.os.Trace
import android.util.Log
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Starts opening the library when the main activity is created, so the open runs while
 * JavaScript loads instead of after it asks. Rust decides whether to open: only the library
 * the last session opened, and never one that owes an upgrade. Expo autolinking finds a
 * package by a file named `*Package.kt` that imports [Package].
 *
 * The activity and not the process: a push, a widget refresh and a worker start the process
 * too, and each opens the engine its own way.
 */
class VeloqrsPrewarmPackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> = listOf(PrewarmOnMainActivity)
}

private object PrewarmOnMainActivity : ReactActivityLifecycleListener {
  private const val TAG = "VeloqPrewarm"

  /** The section a phone trace shows, to set against the launch's own ask. */
  private const val TRACE_SECTION = "veloq:prewarm"

  // Once per process: a recreated activity finds JavaScript already holding the library.
  private val started = AtomicBoolean(false)

  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    if (!started.compareAndSet(false, true)) return
    val dbPath = File(activity.applicationContext.filesDir, ActivityPushWorker.DB_FILE).absolutePath
    Thread({
      Trace.beginSection(TRACE_SECTION)
      try {
        val outcome = PushBridge.prewarm(dbPath)
        Log.d(TAG, "prewarm answered $outcome")
      } catch (e: Throwable) {
        // The launch opens the library itself whatever happened here.
        Log.w(TAG, "prewarm failed: ${e.message}")
      } finally {
        Trace.endSection()
      }
    }, "veloq-prewarm").start()
  }
}
