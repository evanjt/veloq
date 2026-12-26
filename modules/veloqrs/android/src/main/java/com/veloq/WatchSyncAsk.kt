package com.veloq

import android.content.Context
import android.util.Log

/**
 * Where a native writer asks for the watch's background section sync once it has stored a ride.
 * The watch module sets [ask] when the process starts, since this module cannot reach it. Unset,
 * as in a build with no watch module, asking does nothing.
 */
object WatchSyncAsk {
  private const val TAG = "VeloqWatchSync"

  @Volatile
  @JvmStatic
  var ask: ((Context) -> Unit)? = null

  /** Ask for the sync. A failure costs the watch a sync and never the caller's own work. */
  @JvmStatic
  fun afterStore(context: Context) {
    try {
      ask?.invoke(context.applicationContext)
    } catch (e: Exception) {
      Log.w(TAG, "could not ask for the watch section sync", e)
    }
  }
}
