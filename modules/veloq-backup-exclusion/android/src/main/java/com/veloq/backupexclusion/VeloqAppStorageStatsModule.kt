package com.veloq.backupexclusion

import android.app.usage.StorageStatsManager
import android.content.Context
import android.os.Process
import android.os.storage.StorageManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The figure Android's app info shows for the app: user data and cache, by
 * allocated blocks. An app asking about its own package needs no permission.
 */
class VeloqAppStorageStatsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VeloqAppStorageStats")

    AsyncFunction("getAppStorageStats") {
      val manager = context.getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager
      val stats = manager.queryStatsForPackage(
        StorageManager.UUID_DEFAULT,
        context.packageName,
        Process.myUserHandle()
      )
      // The platform's data figure includes the cache, so the user data the app
      // info screen lists beside it is the difference.
      mapOf(
        "dataBytes" to (stats.dataBytes - stats.cacheBytes).coerceAtLeast(0L).toDouble(),
        "cacheBytes" to stats.cacheBytes.toDouble()
      )
    }
  }
}
