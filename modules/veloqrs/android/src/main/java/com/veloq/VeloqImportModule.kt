package com.veloq

import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.concurrent.thread

/**
 * What JavaScript asks of an import on Android: copy a pick into the staging directory with its
 * progress, and hold the import running out of the foreground from that copy to the job's end.
 */
class VeloqImportModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VeloqImport")

    Function("keepRunning") { words: ReadableMap, preparing: Boolean ->
      val context = appContext.reactContext ?: return@Function false
      val texts = words.toHashMap().mapValues { it.value.toString() }
      if (preparing) ImportService.preparing.set(true)
      ImportService.start(context, texts)
    }

    Function("releasePreparing") {
      ImportService.preparing.set(false)
    }

    // A copy of a whole account's files runs for minutes, so it runs on a thread of its own
    // rather than on the queue every module's calls share.
    AsyncFunction("stage") { picks: ReadableArray, dir: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject(STAGE_FAILED, "The app is not ready to copy the pick", null)
        return@AsyncFunction
      }
      @Suppress("UNCHECKED_CAST")
      val sources = picks.toArrayList().map { it as Map<String, Any?> }
      thread(name = "veloq-import-stage") {
        try {
          ImportStage.copy(context, sources, dir)
          promise.resolve()
        } catch (e: ImportStage.Cancelled) {
          promise.reject(STAGE_CANCELLED, e.message, e)
        } catch (e: Exception) {
          promise.reject(STAGE_FAILED, e.message ?: "The pick could not be copied", e)
        }
      }
    }

    Function("stageProgress") {
      ImportStage.progress()?.let {
        mapOf(
          "bytes" to it.bytes.toDouble(),
          "totalBytes" to it.totalBytes.toDouble(),
          "files" to it.files,
          "totalFiles" to it.totalFiles
        )
      }
    }

    Function("cancelStage") {
      ImportStage.cancel()
    }
  }

  private companion object {
    /** The code JavaScript reads as a cancelled copy. */
    const val STAGE_CANCELLED = "ERR_IMPORT_STAGE_CANCELLED"
    const val STAGE_FAILED = "ERR_IMPORT_STAGE"
  }
}
