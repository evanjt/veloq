package com.veloq.health

import android.content.Context
import android.content.pm.PackageManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The launcher name of an installed app, so a ride can say which app wrote it to Health Connect.
 * Answers null for a package the phone does not show to this app.
 */
class VeloqHealthModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VeloqHealth")

    Function("getApplicationLabel") { packageName: String ->
      try {
        val pm = context.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
      } catch (_: PackageManager.NameNotFoundException) {
        null
      }
    }
  }
}
