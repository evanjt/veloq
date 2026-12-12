package com.veloq.backupexclusion

import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CredentialManager
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Saves a username and password through the platform credential manager, so
 * the installed password manager shows its own save prompt.
 */
class VeloqPasswordSaveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VeloqPasswordSave")

    // "saved", or "cancelled" when the athlete dismissed it, or "refused" when
    // the platform would not run it, and only a refusal sends the caller to the
    // share sheet.
    AsyncFunction("savePasswordCredential") Coroutine { username: String, password: String ->
      try {
        CredentialManager.create(appContext.throwingActivity)
          .createCredential(appContext.throwingActivity, CreatePasswordRequest(username, password))
        "saved"
      } catch (e: CreateCredentialCancellationException) {
        "cancelled"
      } catch (e: CreateCredentialException) {
        "refused"
      }
    }
  }
}
