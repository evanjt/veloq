package com.veloq

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What JavaScript asks of an import on Android: hold it running out of the foreground. */
class VeloqImportModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VeloqImport")

    Function("keepRunning") { texts: Map<String, String> ->
      val context = appContext.reactContext ?: return@Function false
      ImportService.start(context, texts)
    }
  }
}
