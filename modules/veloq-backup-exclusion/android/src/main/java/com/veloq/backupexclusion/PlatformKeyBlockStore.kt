package com.veloq.backupexclusion

import android.content.Context
import com.google.android.gms.auth.blockstore.Blockstore
import com.google.android.gms.auth.blockstore.DeleteBytesRequest
import com.google.android.gms.auth.blockstore.RetrieveBytesRequest
import com.google.android.gms.auth.blockstore.StoreBytesData
import expo.modules.kotlin.Promise

/**
 * The platform key in Block Store: the 32-byte key that opens a sealed backup
 * on a new phone without a typed secret, held as its hex text.
 *
 * Block Store carries an entry to a restored phone only when the device backup
 * is end-to-end encrypted, so a key is written only when
 * `isEndToEndEncryptionAvailable` says it is, and with the cloud backup flag
 * set. Every call settles the promise from Play services' own callbacks and
 * blocks nothing.
 */
internal object PlatformKeyBlockStore {
  private const val LABEL_PREFIX = "veloq.platform-key."

  /** The entry's label for a backup key id, one entry per key id. */
  fun label(keyId: String): String = LABEL_PREFIX + keyId

  fun isAvailable(context: Context, promise: Promise) {
    Blockstore.getClient(context)
      .isEndToEndEncryptionAvailable()
      .addOnSuccessListener { promise.resolve(it) }
      .addOnFailureListener { promise.resolve(false) }
  }

  fun read(context: Context, keyId: String, promise: Promise) {
    val label = label(keyId)
    Blockstore.getClient(context)
      .retrieveBytes(RetrieveBytesRequest.Builder().setKeys(listOf(label)).build())
      .addOnSuccessListener { response ->
        val bytes = response.blockstoreDataMap[label]?.bytes
        promise.resolve(bytes?.toString(Charsets.UTF_8))
      }
      .addOnFailureListener { promise.reject("ERR_PLATFORM_KEY_READ", it.message, it) }
  }

  fun write(context: Context, keyId: String, valueHex: String, promise: Promise) {
    val client = Blockstore.getClient(context)
    client.isEndToEndEncryptionAvailable()
      .addOnSuccessListener { encrypted ->
        if (!encrypted) {
          promise.resolve(false)
          return@addOnSuccessListener
        }
        val data = StoreBytesData.Builder()
          .setKey(label(keyId))
          .setBytes(valueHex.toByteArray(Charsets.UTF_8))
          .setShouldBackupToCloud(true)
          .build()
        client.storeBytes(data)
          .addOnSuccessListener { promise.resolve(true) }
          .addOnFailureListener { promise.resolve(false) }
      }
      .addOnFailureListener { promise.resolve(false) }
  }

  fun delete(context: Context, keyId: String, promise: Promise) {
    Blockstore.getClient(context)
      .deleteBytes(DeleteBytesRequest.Builder().setKeys(listOf(label(keyId))).build())
      .addOnSuccessListener { promise.resolve(null) }
      .addOnFailureListener { promise.reject("ERR_PLATFORM_KEY_DELETE", it.message, it) }
  }
}
