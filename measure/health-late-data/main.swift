// Probe: does an anchored workout query deliver a workout again when its
// route or more of its samples are saved after the first read?
// Runs in a simulator made for the run; writes its findings to Documents/log.txt.
import CoreLocation
import HealthKit
import UIKit

let store = HKHealthStore()
let logURL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
  .appendingPathComponent("log.txt")
func log(_ s: String) {
  let line = "\(s)\n"
  if let h = try? FileHandle(forWritingTo: logURL) {
    h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); try? h.close()
  } else {
    try? line.write(to: logURL, atomically: true, encoding: .utf8)
  }
}

let heartRate = HKQuantityType(.heartRate)
let perMinute = HKUnit.count().unitDivided(by: .minute())
let routeType = HKSeriesType.workoutRoute()
let types: Set<HKSampleType> = [HKObjectType.workoutType(), routeType, heartRate,
                                HKQuantityType(.distanceWalkingRunning)]

func anchored(_ type: HKSampleType, _ anchor: HKQueryAnchor?,
              _ done: @escaping ([HKSample], [HKDeletedObject], HKQueryAnchor?) -> Void) {
  let q = HKAnchoredObjectQuery(type: type, predicate: nil, anchor: anchor, limit: HKObjectQueryNoLimit) {
    _, added, deleted, next, error in
    if let error { log("ERROR anchored \(type.identifier) \(error)") }
    done(added ?? [], deleted ?? [], next)
  }
  store.execute(q)
}

func routePoints(_ w: HKWorkout, _ done: @escaping (Int, Int) -> Void) {
  let q = HKSampleQuery(sampleType: routeType, predicate: HKQuery.predicateForObjects(from: w),
                        limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, samples, error in
    if let error { log("route lookup error \(error)") }
    let routes = (samples ?? []).compactMap { $0 as? HKWorkoutRoute }
    guard !routes.isEmpty else { return done(0, 0) }
    var n = 0
    let g = DispatchGroup()
    for r in routes {
      g.enter()
      let rq = HKWorkoutRouteQuery(route: r) { _, locs, finished, error in
        n += locs?.count ?? 0
        if finished || error != nil { g.leave() }
      }
      store.execute(rq)
    }
    g.notify(queue: .global()) { done(routes.count, n) }
  }
  store.execute(q)
}

func heartCount(_ w: HKWorkout, _ done: @escaping (Int) -> Void) {
  var n = 0
  let q = HKQuantitySeriesSampleQuery(quantityType: heartRate, predicate: HKQuery.predicateForObjects(from: w)) {
    _, quantity, _, _, finished, error in
    if quantity != nil { n += 1 }
    if finished || error != nil { done(n) }
  }
  store.execute(q)
}

func byUUID(_ id: UUID, _ done: @escaping (HKWorkout?) -> Void) {
  let q = HKSampleQuery(sampleType: .workoutType(), predicate: HKQuery.predicateForObject(with: id),
                        limit: 1, sortDescriptors: nil) { _, samples, _ in done(samples?.first as? HKWorkout) }
  store.execute(q)
}

func hrSamples(_ start: Date, from: Int, to: Int) -> [HKQuantitySample] {
  stride(from: from, to: to, by: 5).map {
    let s = start.addingTimeInterval(Double($0))
    return HKQuantitySample(type: heartRate, quantity: HKQuantity(unit: perMinute, doubleValue: 140),
                            start: s, end: s.addingTimeInterval(5))
  }
}

func state(_ label: String, _ w: HKWorkout, _ then: @escaping () -> Void) {
  routePoints(w) { routes, points in
    heartCount(w) { hr in
      log("\(label): join by workout gives routes=\(routes) points=\(points) heartRate=\(hr)")
      then()
    }
  }
}

var liveUpdates = 0
var live: HKAnchoredObjectQuery?

func run() {
  let start = Date().addingTimeInterval(-3600)
  let end = start.addingTimeInterval(1800)
  let cfg = HKWorkoutConfiguration()
  cfg.activityType = .running
  cfg.locationType = .outdoor
  let b = HKWorkoutBuilder(healthStore: store, configuration: cfg, device: nil)
  b.beginCollection(withStart: start) { _, error in
    if let error { return log("FAILED begin \(error)") }
    b.add(hrSamples(start, from: 0, to: 900)) { _, error in
      if let error { return log("FAILED add \(error)") }
      b.endCollection(withEnd: end) { _, error in
        if let error { return log("FAILED end \(error)") }
        b.finishWorkout { w, error in
          guard let w else { return log("FAILED finish \(String(describing: error))") }
          log("workout saved \(w.uuid) with heart rate for its first half and no route")
          afterSave(w, start)
        }
      }
    }
  }
}

func afterSave(_ w: HKWorkout, _ start: Date) {
  anchored(.workoutType(), nil) { added, _, a0 in
    log("READ 1 workouts from no anchor: added=\(added.count) holdsOurs=\(added.contains { $0.uuid == w.uuid })")
    anchored(routeType, nil) { routes, _, r0 in
      anchored(heartRate, nil) { hr, _, h0 in
        log("READ 1 route type from no anchor: added=\(routes.count); heart rate type: added=\(hr.count)")
        // A long-lived query, as an observer would hold it.
        let q = HKAnchoredObjectQuery(type: .workoutType(), predicate: nil, anchor: a0, limit: HKObjectQueryNoLimit) { _, _, _, _, _ in }
        q.updateHandler = { _, added, deleted, _, _ in
          liveUpdates += 1
          log("LIVE workout query update: added=\(added?.count ?? 0) deleted=\(deleted?.count ?? 0)")
        }
        live = q
        store.execute(q)
        state("STATE before late data", w) {
          let rb = HKWorkoutRouteBuilder(healthStore: store, device: nil)
          let locs = (0..<600).map { p -> CLLocation in
            CLLocation(coordinate: CLLocationCoordinate2D(latitude: 46.5 + Double(p) * 0.00005, longitude: 6.6),
                       altitude: 400, horizontalAccuracy: 5, verticalAccuracy: 5, course: 0, speed: 3,
                       timestamp: start.addingTimeInterval(Double(p) * 3))
          }
          rb.insertRouteData(locs) { _, error in
            if let error { return log("FAILED route insert \(error)") }
            rb.finishRoute(with: w, metadata: nil) { route, error in
              log("ROUTE added to the saved workout: ok=\(route != nil) error=\(String(describing: error))")
              sleep(3)
              anchored(.workoutType(), a0) { added, deleted, a1 in
                log("READ 2 workouts from READ 1's anchor, after the route: added=\(added.count) deleted=\(deleted.count) anchorMoved=\(a1 != a0)")
                anchored(routeType, r0) { routes, _, _ in
                  log("READ 2 route type from READ 1's anchor: added=\(routes.count)")
                  state("STATE after the route", w) {
                    store.add(hrSamples(start, from: 900, to: 1800), to: w) { ok, error in
                      log("HEART RATE second half added to the saved workout: ok=\(ok) error=\(String(describing: error))")
                      sleep(3)
                      anchored(.workoutType(), a1) { added, deleted, a2 in
                        log("READ 3 workouts from READ 2's anchor, after the heart rate: added=\(added.count) deleted=\(deleted.count) anchorMoved=\(a2 != a1)")
                        anchored(heartRate, h0) { hr, _, _ in
                          log("READ 3 heart rate type from READ 1's anchor: added=\(hr.count)")
                          state("STATE after the heart rate", w) {
                            byUUID(w.uuid) { again in
                              log("LOOKUP by uuid: found=\(again != nil)")
                              log("LIVE workout query updates in all: \(liveUpdates)")
                              log("PROBEDONE")
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

func startMode() {
  let mode = UserDefaults.standard.string(forKey: "mode") ?? "auth"
  log("mode=\(mode) available=\(HKHealthStore.isHealthDataAvailable())")
  store.requestAuthorization(toShare: types, read: types) { ok, error in
    log("auth ok=\(ok) error=\(String(describing: error))")
    if mode == "late" { run() } else { log("AUTHDONE") }
  }
}

class SceneDel: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let ws = scene as? UIWindowScene else { return }
    let w = UIWindow(windowScene: ws); w.rootViewController = UIViewController(); w.makeKeyAndVisible(); window = w
    startMode()
  }
}
class App: UIResponder, UIApplicationDelegate {
  func application(_ a: UIApplication, configurationForConnecting c: UISceneSession,
                   options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let cfg = UISceneConfiguration(name: "Default", sessionRole: c.role); cfg.delegateClass = SceneDel.self; return cfg
  }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(App.self))
