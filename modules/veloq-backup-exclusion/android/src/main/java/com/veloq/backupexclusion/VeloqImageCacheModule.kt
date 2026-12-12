package com.veloq.backupexclusion

import com.facebook.drawee.backends.pipeline.Fresco
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Empties the image loader's disk cache. */
class VeloqImageCacheModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VeloqImageCache")

    // The core Image component caches fetched photos, the athlete's profile photo
    // among them, in Fresco's disk caches.
    Function("clearImageDiskCache") {
      if (Fresco.hasBeenInitialized()) Fresco.getImagePipeline().clearDiskCaches()
    }
  }
}
