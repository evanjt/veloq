package com.veloq

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The Garmin token a background check keeps for the next one, so a cold wake pays no exchange.
 *
 * The token is encrypted under a key the Android keystore holds and never releases, and the file
 * holds only the ciphertext and the fingerprint of the Garmin key it was exchanged for. A backup
 * restored on another phone carries a ciphertext no key there opens, which reads as no token.
 * Nothing here is ever logged.
 */
internal object GarminTokenStore {
  private const val TAG = "VeloqGarminCheck"
  private const val PREFS = "veloq-garmin-check"
  private const val ALIAS = "veloq-garmin-check-token"
  private const val TOKEN = "token"
  private const val IV = "iv"
  private const val FOR_KEY = "forKey"
  private const val TAG_BITS = 128

  /** The token kept for this key, or null when none is kept, it was for another key, or it will not open. */
  fun read(context: Context, garminKey: String): String? {
    val prefs = prefs(context)
    val sealed = prefs.getString(TOKEN, null) ?: return null
    val iv = prefs.getString(IV, null) ?: return null
    val token = try {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, existingKey() ?: return null,
        GCMParameterSpec(TAG_BITS, Base64.decode(iv, Base64.NO_WRAP)))
      String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP)), Charsets.UTF_8)
    } catch (e: Exception) {
      Log.w(TAG, "the kept Garmin token did not open: ${e.javaClass.simpleName}")
      null
    }
    return GarminCheckDecision.keptToken(token, prefs.getString(FOR_KEY, null), garminKey)
  }

  fun write(context: Context, garminKey: String, token: String) {
    try {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, key())
      val sealed = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
      prefs(context).edit()
        .putString(TOKEN, Base64.encodeToString(sealed, Base64.NO_WRAP))
        .putString(IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
        .putString(FOR_KEY, GarminCheckDecision.keyFingerprint(garminKey))
        .apply()
    } catch (e: Exception) {
      Log.w(TAG, "the Garmin token could not be kept: ${e.javaClass.simpleName}")
    }
  }

  fun clear(context: Context) {
    prefs(context).edit().clear().apply()
  }

  private const val TRANSFORMATION = "AES/GCM/NoPadding"

  private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun existingKey(): SecretKey? = (keyStore().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey

  private fun key(): SecretKey = existingKey() ?: KeyGenerator
    .getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    .apply {
      init(
        KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build())
    }
    .generateKey()

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
