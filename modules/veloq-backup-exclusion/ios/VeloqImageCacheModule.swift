import ExpoModulesCore
import Foundation

/// Empties the image loader's disk cache.
public final class VeloqImageCacheModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqImageCache")

    // The core Image component's responses, a profile photo among them, sit in
    // the shared URL cache.
    Function("clearImageDiskCache") {
      URLCache.shared.removeAllCachedResponses()
    }
  }
}
