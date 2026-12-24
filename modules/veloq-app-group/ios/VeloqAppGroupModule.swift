import ExpoModulesCore

// The same identifier the widget writes its snapshot into and both
// entitlements declare, fixed across dev and prod like the iCloud container.
private let kAppGroup = "group.com.veloq.app"

/// Answers the shared container's path, with a trailing slash so a caller
/// joins a name onto it the way it joins one onto `documentDirectory`, holds
/// the background tasks that keep the process alive while the engine releases
/// its locks on the library there, asks the engine to release them, and opens
/// it again for a wake out of front.
///
/// The path is nil when the entitlement is missing, which is what a caller
/// wants: the database then stays where it is rather than being copied
/// somewhere no process can read it back from.
public final class VeloqAppGroupModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeloqAppGroup")

    // The system ended a task's time before JavaScript did, by the task's id.
    Events("onBackgroundTaskExpired")

    Function("containerPath") { () -> String? in
      guard
        let dir = FileManager.default.containerURL(
          forSecurityApplicationGroupIdentifier: kAppGroup
        )
      else { return nil }
      return dir.path.hasSuffix("/") ? dir.path : "\(dir.path)/"
    }

    // A window in which the process keeps running after the app leaves the
    // foreground, so the engine can end the writes it holds on the library
    // here before the system suspends it.
    Function("beginBackgroundTask") { [self] (name: String) -> Int? in
      VeloqBackgroundTasks.begin(name) { [weak self] id in
        self?.sendEvent("onBackgroundTaskExpired", ["id": id])
      }
    }

    Function("endBackgroundTask") { (id: Int) in
      VeloqBackgroundTasks.end(id)
    }

    // Stop the engine writing, unless a wake still holds it and stops it when
    // it ends, and wait up to `deadlineMs` for the writes in
    // flight to end, answering whether none is left open. An async function
    // runs off the main thread, so the wait blocks neither it nor JavaScript.
    AsyncFunction("prepareEngineForSuspension") { (deadlineMs: Int) -> Bool in
      veloq_engine_stop_unless_held(UInt32(clamping: max(deadlineMs, 0)))
    }

    // A wake out of front is done: give back the hold `resumeEngineForWake`
    // took and stop the engine unless another wake holds it. `stopNow` stops it
    // regardless, for a wake the system cut short.
    AsyncFunction("releaseEngineWake") { (deadlineMs: Int, stopNow: Bool) -> Bool in
      veloq_engine_release_wake(UInt32(clamping: max(deadlineMs, 0)), stopNow)
    }

    // Open the stopped engine for a wake out of front, which stops it again
    // through `releaseEngineWake` before its task ends. It only
    // changes the engine's state, so it does not block.
    Function("resumeEngineForWake") { () -> Bool in
      veloq_engine_resume_for_wake()
    }
  }
}
