import ExpoModulesCore

/// What JavaScript asks of an import on iOS: copy a pick into the staging
/// directory with its progress, keep the notification texts the background
/// task posts with, and have the task requested when the app leaves the front
/// while the copy, the scan or the job runs. The Android module is the other
/// half of the same calls.
public final class VeloqImportModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqImport")

    Function("keepRunning") { (texts: [String: String], preparing: Bool) -> Bool in
      VeloqImportTask.keep(texts)
      if preparing { VeloqImportTask.setPreparing(true) }
      return true
    }

    Function("releasePreparing") {
      VeloqImportTask.setPreparing(false)
    }

    // A copy of a whole account's files runs for minutes, so it runs off the
    // queue every module's calls share.
    AsyncFunction("stage") { (sources: [[String: Any]], dir: String, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          try VeloqImportStage.shared.copy(sources, into: dir)
          promise.resolve()
        } catch VeloqImportStage.Failure.cancelled {
          promise.reject("ERR_IMPORT_STAGE_CANCELLED", "The copy was cancelled")
        } catch {
          promise.reject("ERR_IMPORT_STAGE", "The pick could not be copied: \(error)")
        }
      }
    }

    Function("stageProgress") { () -> [String: Any]? in
      VeloqImportStage.shared.progress()
    }

    Function("cancelStage") {
      VeloqImportStage.shared.cancel()
    }
  }
}
