import ExpoModulesCore

/// The JavaScript face of the Apple Health read. A page comes back as JSON
/// session text the engine parses, so no sample is built as a JavaScript
/// object, and every call answers through a promise from the store's queues.
public final class VeloqHealthModule: Module {
  private let reader = HealthPageReader()
  private let wellness = HealthWellnessReader()

  public func definition() -> ModuleDefinition {
    Name("VeloqHealth")

    AsyncFunction("requestAuthorization") { (promise: Promise) in
      self.reader.requestAuthorization { result in
        switch result {
        case let .success(answered): promise.resolve(answered)
        case let .failure(error): promise.reject("E_HEALTH_AUTHORISATION", error.localizedDescription)
        }
      }
    }

    AsyncFunction("readPage") { (anchor: String?, limit: Int, promise: Promise) in
      self.reader.readPage(anchor: anchor, limit: limit) { result in
        switch result {
        case let .success(page):
          promise.resolve([
            "sessions": page.sessions,
            "deleted": page.deleted,
            "anchor": page.anchor,
            "more": page.more,
          ])
        case let .failure(error):
          promise.reject("E_HEALTH_READ", error.localizedDescription)
        }
      }
    }

    AsyncFunction("readWorkouts") { (uuids: [String], promise: Promise) in
      self.reader.readWorkouts(uuids: uuids) { result in
        switch result {
        case let .success(texts): promise.resolve(texts)
        case let .failure(error): promise.reject("E_HEALTH_READ", error.localizedDescription)
        }
      }
    }

    AsyncFunction("accessNeeded") { (promise: Promise) in
      self.reader.accessNeeded { result in
        switch result {
        case let .success(needed): promise.resolve(needed)
        case let .failure(error): promise.reject("E_HEALTH_AUTHORISATION", error.localizedDescription)
        }
      }
    }

    AsyncFunction("oldestWorkout") { (promise: Promise) in
      self.reader.oldestWorkout { result in
        switch result {
        case let .success(unix): promise.resolve(unix)
        case let .failure(error): promise.reject("E_HEALTH_READ", error.localizedDescription)
        }
      }
    }

    AsyncFunction("oldestWellness") { (promise: Promise) in
      self.wellness.oldest { result in
        switch result {
        case let .success(found): promise.resolve(found)
        case let .failure(error): promise.reject("E_HEALTH_READ", error.localizedDescription)
        }
      }
    }

    AsyncFunction("requestWellnessAuthorization") { (promise: Promise) in
      self.wellness.requestAuthorization { result in
        switch result {
        case let .success(answered): promise.resolve(answered)
        case let .failure(error): promise.reject("E_HEALTH_AUTHORISATION", error.localizedDescription)
        }
      }
    }

    AsyncFunction("wellnessGranted") { (promise: Promise) in
      self.wellness.wasAsked { result in
        switch result {
        case let .success(asked): promise.resolve(asked)
        case let .failure(error): promise.reject("E_HEALTH_AUTHORISATION", error.localizedDescription)
        }
      }
    }

    AsyncFunction("readWellness") {
      (sinceDate: String?, untilDate: String?, zones: [WellnessZoneRunRecord], promise: Promise) in
      let runs = zones.map {
        WellnessZoneRun(from: $0.from, to: $0.to, utcOffsetSecs: $0.utcOffsetSecs)
      }
      self.wellness.read(sinceDate: sinceDate, untilDate: untilDate, zones: runs) { result in
        func readings(_ list: [WellnessReading]) -> [[String: Any]] {
          list.map {
            var reading: [String: Any] = [
              "unix": $0.unix, "value": $0.value, "utcOffsetSecs": $0.utcOffsetSecs,
            ]
            if let date = $0.date { reading["date"] = date }
            return reading
          }
        }
        switch result {
        case let .success(found):
          promise.resolve([
            "restingHr": readings(found.resting),
            "sdnn": readings(found.sdnn),
            "bodyMass": readings(found.mass),
            "steps": readings(found.steps),
            "sleep": found.sleep.map {
              ["startUnix": $0.startUnix, "endUnix": $0.endUnix, "utcOffsetSecs": $0.utcOffsetSecs]
            },
          ])
        case let .failure(error):
          promise.reject("E_HEALTH_READ", error.localizedDescription)
        }
      }
    }
  }
}

/// A run of days the wellness read already cut by one zone, as JavaScript
/// passes it.
struct WellnessZoneRunRecord: Record {
  @Field var from: String = ""
  @Field var to: String = ""
  @Field var utcOffsetSecs: Int = 0
}
