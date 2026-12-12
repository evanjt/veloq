package com.veloq.backupexclusion

import android.content.Context
import android.content.Intent
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The backup folder the athlete picked, held through the grant the folder picker took. */
class VeloqBackupFolderModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VeloqBackupFolder")

    // The folder picker took a persistable grant on the tree. Giving it back
    // takes the folder off the grants the system holds for the app, which are
    // capped in number. A grant already gone has nothing to release.
    Function("releaseFolderGrant") { uri: String ->
      val resolver = context.contentResolver
      val held = resolver.persistedUriPermissions.filter {
        FolderGrant.isHeldTree(uri, it.uri.toString())
      }
      for (grant in held) {
        var flags = 0
        if (grant.isReadPermission) flags = flags or Intent.FLAG_GRANT_READ_URI_PERMISSION
        if (grant.isWritePermission) flags = flags or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        resolver.releasePersistableUriPermission(grant.uri, flags)
      }
    }
  }
}
