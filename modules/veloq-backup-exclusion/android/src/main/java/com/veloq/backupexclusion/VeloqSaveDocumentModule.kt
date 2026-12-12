package com.veloq.backupexclusion

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Saves a file the app wrote to a place the athlete picks on the system's
 * create-document screen.
 */
class VeloqSaveDocumentModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private lateinit var createDocument: AppContextActivityResultLauncher<CreateDocumentInput, Uri?>

  override fun definition() = ModuleDefinition {
    Name("VeloqSaveDocument")

    RegisterActivityContracts {
      createDocument = registerForActivityResult(CreateDocumentContract())
    }

    // The screen starts in the held backup folder when there is one. The copy
    // is streamed, so an archive of any size never sits in memory. Answers
    // false when the screen was backed out of. A copy that fails takes its
    // partial document with it.
    AsyncFunction("saveDocument") Coroutine { from: String, name: String, mimeType: String, initialTree: String? ->
      val target = createDocument.launch(CreateDocumentInput(name, mimeType, initialTree))
      if (target != null) copyInto(target, from)
      target != null
    }
  }

  private suspend fun copyInto(target: Uri, from: String) {
    val resolver = context.contentResolver
    withContext(Dispatchers.IO) {
      try {
        val out = resolver.openOutputStream(target, "wt")
          ?: throw IOException("The chosen place refused the file")
        out.use { sink -> File(from).inputStream().use { it.copyTo(sink) } }
      } catch (e: Exception) {
        try {
          DocumentsContract.deleteDocument(resolver, target)
        } catch (ignored: Exception) {
          // A place that refused the write may refuse the delete as well.
        }
        throw e
      }
    }
  }
}
