package com.veloq.devicestorage

import android.accounts.Account
import android.app.Activity
import android.content.Context
import android.content.IntentSender
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.Scope
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val REQUEST_AUTHORIZE_GOOGLE_DRIVE = 0x5644

/** Google's authorisation for Veloq's own app data folder in the athlete's Drive. */
class VeloqGoogleDriveModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  /** The sign-in waiting on the consent screen, settled when the activity returns. */
  private var pendingAuthorization: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("VeloqGoogleDrive")

    // An access token for the app data folder. Play services holds the grant and
    // refreshes the token, so nothing is stored here. With `interactive` false a
    // grant that needs the account picker or consent screen is refused rather
    // than shown, because a backup run has nobody watching.
    AsyncFunction("authorizeGoogleDrive") { interactive: Boolean, account: String?, promise: Promise ->
      val activity = appContext.throwingActivity
      val shape = GoogleDriveAuthorization.requestShape(interactive, account)
      val builder = AuthorizationRequest.builder()
        .setRequestedScopes(listOf(Scope(GoogleDriveAuthorization.DRIVE_APPDATA_SCOPE)))
      if (shape.selectAccount) builder.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT)
      shape.account?.let { builder.setAccount(Account(it, "com.google")) }
      val request = builder.build()
      Identity.getAuthorizationClient(activity).authorize(request)
        .addOnSuccessListener { result ->
          val resolution = result.pendingIntent
          if (!result.hasResolution() || resolution == null) {
            resolveToken(promise, result)
            return@addOnSuccessListener
          }
          if (!interactive) {
            promise.reject(GoogleDriveAuthorization.SIGN_IN_NEEDED, "Google needs a sign-in", null)
            return@addOnSuccessListener
          }
          if (pendingAuthorization != null) {
            promise.reject(
              GoogleDriveAuthorization.AUTHORIZATION_FAILED,
              "A Google sign-in is already showing",
              null
            )
            return@addOnSuccessListener
          }
          pendingAuthorization = promise
          try {
            activity.startIntentSenderForResult(
              resolution.intentSender,
              REQUEST_AUTHORIZE_GOOGLE_DRIVE,
              null,
              0,
              0,
              0
            )
          } catch (e: IntentSender.SendIntentException) {
            pendingAuthorization = null
            promise.reject(GoogleDriveAuthorization.AUTHORIZATION_FAILED, e.message, e)
          }
        }
        .addOnFailureListener { error -> rejectAuthorization(promise, error) }
    }

    OnActivityResult { activity, (requestCode, resultCode, data) ->
      if (requestCode != REQUEST_AUTHORIZE_GOOGLE_DRIVE) return@OnActivityResult
      val promise = pendingAuthorization ?: return@OnActivityResult
      pendingAuthorization = null
      if (resultCode != Activity.RESULT_OK) {
        promise.reject(GoogleDriveAuthorization.SIGN_IN_CANCELLED, "The Google sign-in was dismissed", null)
        return@OnActivityResult
      }
      try {
        resolveToken(promise, Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data))
      } catch (error: ApiException) {
        rejectAuthorization(promise, error)
      }
    }

    // A token Drive refused leaves Play services' cache, so the next request is
    // handed a fresh one. It blocks on Play services, so it runs off the main thread.
    AsyncFunction("clearGoogleDriveToken") { token: String ->
      GoogleAuthUtil.clearToken(context, token)
    }
  }

  private fun resolveToken(promise: Promise, result: AuthorizationResult) {
    val token = result.accessToken
    if (token == null) {
      promise.reject(GoogleDriveAuthorization.AUTHORIZATION_FAILED, "Google returned no access token", null)
    } else {
      promise.resolve(token)
    }
  }

  private fun rejectAuthorization(promise: Promise, error: Exception) {
    val code = GoogleDriveAuthorization.refusalCode((error as? ApiException)?.statusCode)
    promise.reject(code, error.message, error)
  }
}
