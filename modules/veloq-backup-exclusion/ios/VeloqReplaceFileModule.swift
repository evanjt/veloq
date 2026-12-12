import ExpoModulesCore
import Foundation

/// Moves a file over an existing one in a single rename, so the destination
/// is the old file or the new one at every instant.
public final class VeloqReplaceFileModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqReplaceFile")

    Function("replaceFile") { (from: String, to: String) throws in
      try replaceFileAtomically(from: from, to: to)
    }
  }
}
