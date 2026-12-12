package com.veloq.backupexclusion

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The platform key for a sealed backup, in Block Store. Each call settles its
 * promise from Play services' callbacks.
 */
class VeloqPlatformKeyModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VeloqPlatformKey")

    AsyncFunction("platformKeyAvailable") { promise: Promise ->
      PlatformKeyBlockStore.isAvailable(context, promise)
    }

    AsyncFunction("readPlatformKey") { keyId: String, promise: Promise ->
      PlatformKeyBlockStore.read(context, keyId, promise)
    }

    AsyncFunction("writePlatformKey") { keyId: String, valueHex: String, promise: Promise ->
      PlatformKeyBlockStore.write(context, keyId, valueHex, promise)
    }

    AsyncFunction("deletePlatformKey") { keyId: String, promise: Promise ->
      PlatformKeyBlockStore.delete(context, keyId, promise)
    }
  }
}
