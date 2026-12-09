import ExpoModulesCore

/// What JavaScript asks of an import on iOS: keep the notification texts the
/// background task posts with, and have the task requested when the app leaves
/// the front while the job runs. The Android service is the other half of the
/// same call.
public final class VeloqImportModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqImport")

    Function("keepRunning") { (texts: [String: String]) -> Bool in
      VeloqImportTask.keep(texts)
      return true
    }
  }
}
