package com.veloq.backupexclusion

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The shared Documents/Veloq, the device copy of a backup when no folder is
 * picked. Each call checks the platform, so a call below Android 10 is refused
 * rather than reaching a media store column it lacks.
 */
class VeloqSharedDocumentsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VeloqSharedDocuments")

    Function("sharedDocumentsSupported") {
      SharedDocuments.isSupported()
    }

    AsyncFunction("writeSharedDocument") Coroutine { from: String, name: String, mimeType: String, replace: Boolean ->
      requireSharedDocuments()
      withContext(Dispatchers.IO) {
        SharedDocuments.write(context.contentResolver, from, name, mimeType, replace)
      }
    }

    AsyncFunction("listSharedDocuments") Coroutine { ->
      requireSharedDocuments()
      withContext(Dispatchers.IO) {
        SharedDocuments.list(context.contentResolver).map { (name, size) ->
          mapOf("name" to name, "size" to size.toDouble())
        }
      }
    }

    AsyncFunction("readSharedDocument") Coroutine { name: String, to: String ->
      requireSharedDocuments()
      withContext(Dispatchers.IO) {
        SharedDocuments.read(context.contentResolver, name, to)
      }
    }

    AsyncFunction("deleteSharedDocument") Coroutine { name: String ->
      requireSharedDocuments()
      withContext(Dispatchers.IO) {
        SharedDocuments.delete(context.contentResolver, name)
      }
    }
  }

  private fun requireSharedDocuments() {
    if (!SharedDocuments.isSupported()) {
      throw IOException("Documents/Veloq needs Android 10 or later")
    }
  }
}
