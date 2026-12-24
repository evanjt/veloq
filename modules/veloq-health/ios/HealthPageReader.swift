import CoreLocation
import Foundation
import HealthKit

/// One page of workout changes since an anchor.
struct HealthPage {
  /// One JSON session per workout added or changed, in the engine's shape.
  let sessions: [String]
  /// The UUIDs of workouts deleted since the anchor.
  let deleted: [String]
  /// Where the next page starts, an archived `HKQueryAnchor` as base64 text.
  let anchor: String
  /// Whether the page was full, so more changes may follow.
  let more: Bool
}

enum HealthReadError: LocalizedError {
  case noAnchor

  var errorDescription: String? {
    switch self {
    case .noAnchor: return "The health store returned no anchor for the page."
    }
  }
}

/// Reads workouts out of the health store a page at a time, each with its route
/// and series as the store holds them. Every query runs on the store's own queues and the
/// join and encoding on a utility queue, so no caller's thread waits on it.
final class HealthPageReader {
  private let store: HKHealthStore
  private let work = DispatchQueue(label: "com.veloq.health.read", qos: .utility)

  init(store: HKHealthStore = HKHealthStore()) {
    self.store = store
  }

  /// The series a workout is joined with: the type, the unit its value is
  /// read in, and what it becomes in a sample.
  static let series: [(HKQuantityType, HKUnit, HealthChannel)] = {
    let perMinute = HKUnit.count().unitDivided(by: .minute())
    let metresPerSecond = HKUnit.meter().unitDivided(by: .second())
    var list: [(HKQuantityTypeIdentifier, HKUnit, HealthChannel)] = [
      (.heartRate, perMinute, .heartRate),
      (.runningPower, .watt(), .power),
      (.runningSpeed, metresPerSecond, .speed),
      (.distanceWalkingRunning, .meter(), .distance),
      (.distanceCycling, .meter(), .distance),
      (.distanceSwimming, .meter(), .distance),
      (.distanceWheelchair, .meter(), .distance),
      (.distanceDownhillSnowSports, .meter(), .distance),
    ]
    if #available(iOS 17.0, *) {
      list += [
        (.cyclingPower, .watt(), .power),
        (.cyclingCadence, perMinute, .cadence),
        (.cyclingSpeed, metresPerSecond, .speed),
      ]
    }
    if #available(iOS 18.0, *) {
      list += [
        (.distanceRowing, .meter(), .distance),
        (.distancePaddleSports, .meter(), .distance),
        (.distanceCrossCountrySkiing, .meter(), .distance),
        (.distanceSkatingSports, .meter(), .distance),
      ]
    }
    return list.map { (HKQuantityType($0.0), $0.1, $0.2) }
  }()

  /// Workouts, their routes, and the series above. Nothing else is asked for.
  static var readTypes: Set<HKObjectType> {
    var types: Set<HKObjectType> = [HKObjectType.workoutType(), HKSeriesType.workoutRoute()]
    for (type, _, _) in series { types.insert(type) }
    return types
  }

  /// Show the sheet. False when the device has no health store.
  func requestAuthorization(_ done: @escaping (Result<Bool, Error>) -> Void) {
    guard HKHealthStore.isHealthDataAvailable() else { return done(.success(false)) }
    store.requestAuthorization(toShare: [], read: Self.readTypes) { answered, error in
      if let error { done(.failure(error)) } else { done(.success(answered)) }
    }
  }

  /// Whether the sheet has types still to ask: those the running system adds to
  /// the series, which an earlier system never showed.
  func accessNeeded(_ done: @escaping (Result<Bool, Error>) -> Void) {
    guard HKHealthStore.isHealthDataAvailable() else { return done(.success(false)) }
    store.getRequestStatusForAuthorization(toShare: [], read: Self.readTypes) { status, error in
      if let error { done(.failure(error)) } else { done(.success(status == .shouldRequest)) }
    }
  }

  /// The workouts added, changed or deleted since `anchor`, at most `limit`
  /// of them. An anchor that does not decode starts from the beginning: the
  /// engine already holds what it has stored, so a full re-read only costs
  /// time.
  func readPage(anchor: String?, limit: Int, _ done: @escaping (Result<HealthPage, Error>) -> Void) {
    let limit = max(1, limit)
    let query = HKAnchoredObjectQuery(
      type: HKObjectType.workoutType(),
      predicate: nil,
      anchor: Self.decode(anchor),
      limit: limit
    ) { [self] _, added, deleted, next, error in
      if let error { return done(.failure(error)) }
      let workouts = (added ?? []).compactMap { $0 as? HKWorkout }
      let gone = (deleted ?? []).map { $0.uuid.uuidString }
      let more = workouts.count + gone.count >= limit
      join(workouts) { [self] joined in
        work.async {
          do {
            let sessions = try joined.get()
            guard let next, let text = Self.encode(next) else { throw HealthReadError.noAnchor }
            let encoder = JSONEncoder()
            let texts = try sessions.map { String(decoding: try encoder.encode($0), as: UTF8.self) }
            done(.success(HealthPage(sessions: texts, deleted: gone, anchor: text, more: more)))
          } catch {
            done(.failure(error))
          }
        }
      }
    }
    store.execute(query)
  }

  /// The start of the oldest workout the store lets us read, in unix seconds; nil when it holds none.
  func oldestWorkout(_ done: @escaping (Result<Double?, Error>) -> Void) {
    let query = HKSampleQuery(
      sampleType: HKObjectType.workoutType(),
      predicate: nil,
      limit: 1,
      sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
    ) { _, found, error in
      if let error { done(.failure(error)) } else { done(.success(found?.first?.startDate.timeIntervalSince1970)) }
    }
    store.execute(query)
  }

  /// The workouts with these UUIDs, each joined with its route and series as
  /// the store holds them now, as JSON session text. A UUID the store no longer
  /// holds is absent from the answer.
  func readWorkouts(uuids: [String], _ done: @escaping (Result<[String], Error>) -> Void) {
    let ids = Set(uuids.compactMap { UUID(uuidString: $0) })
    guard !ids.isEmpty else { return done(.success([])) }
    let query = HKSampleQuery(
      sampleType: HKObjectType.workoutType(),
      predicate: HKQuery.predicateForObjects(with: ids),
      limit: HKObjectQueryNoLimit,
      sortDescriptors: nil
    ) { [self] _, samples, error in
      if let error { return done(.failure(error)) }
      let workouts = (samples ?? []).compactMap { $0 as? HKWorkout }
      join(workouts) { [self] joined in
        work.async {
          do {
            let encoder = JSONEncoder()
            let texts = try joined.get().map { String(decoding: try encoder.encode($0), as: UTF8.self) }
            done(.success(texts))
          } catch {
            done(.failure(error))
          }
        }
      }
    }
    store.execute(query)
  }

  // MARK: - The join

  /// Every workout of a page with its route and series. A series is read with
  /// one query per type for a whole group of workouts, held to the samples
  /// those workouts carry, and each reading goes to the workout of the group
  /// whose time holds it. Workouts in a group never overlap, so the time names
  /// one owner: a workout that overlaps another in the page is a group of its
  /// own. A route is looked up through its own workout.
  private func join(
    _ workouts: [HKWorkout],
    _ done: @escaping (Result<[HealthSessionPayload], Error>) -> Void
  ) {
    guard !workouts.isEmpty else { return done(.success([])) }
    let lock = NSLock()
    var readings = Array(repeating: [HealthChannel: [HealthReading]](), count: workouts.count)
    var fixes = Array(repeating: [HealthRoutePointPayload](), count: workouts.count)
    var failure: Error?
    let group = DispatchGroup()

    for members in Self.groups(workouts) {
      let held = NSCompoundPredicate(
        orPredicateWithSubpredicates: members.map { HKQuery.predicateForObjects(from: workouts[$0]) }
      )
      for (type, unit, channel) in Self.series {
        group.enter()
        var found: [(Int, HealthReading)] = []
        let query = HKQuantitySeriesSampleQuery(quantityType: type, predicate: held) {
          _, quantity, interval, _, finished, error in
          if let quantity, let interval {
            let index = Self.owner(of: interval.start, among: members, workouts)
            found.append((
              index,
              HealthReading(
                start: interval.start.timeIntervalSince1970,
                end: interval.end.timeIntervalSince1970,
                value: quantity.doubleValue(for: unit),
                type: type.identifier
              )
            ))
          }
          guard finished || error != nil else { return }
          lock.lock()
          if let error, !Self.isEmptyResult(error) {
            failure = failure ?? error
          } else {
            for (index, reading) in found { readings[index][channel, default: []].append(reading) }
          }
          lock.unlock()
          group.leave()
        }
        store.execute(query)
      }
    }

    for (index, workout) in workouts.enumerated() {
      group.enter()
      route(of: workout) { result in
        lock.lock()
        switch result {
        case let .success(points): fixes[index] = points
        case let .failure(error): failure = failure ?? error
        }
        lock.unlock()
        group.leave()
      }
    }

    group.notify(queue: work) {
      if let failure { return done(.failure(failure)) }
      done(.success(workouts.indices.map { Self.session(workouts[$0], readings[$0], fixes[$0]) }))
    }
  }

  /// The page split so that no two workouts of a group overlap in time: every
  /// workout that overlaps none of the others together, and each that does on
  /// its own.
  static func groups(_ workouts: [HKWorkout]) -> [[Int]] {
    let spans = workouts.map { HealthInterval(start: $0.startDate.timeIntervalSince1970, end: $0.endDate.timeIntervalSince1970) }
    return HealthJoin.groups(spans)
  }

  /// The workout of the group whose time holds `at`, or the nearest one when a
  /// sample the writer tied to a workout falls just outside its time.
  private static func owner(of at: Date, among members: [Int], _ workouts: [HKWorkout]) -> Int {
    let gap = { (index: Int) -> TimeInterval in
      let workout = workouts[index]
      if at < workout.startDate { return workout.startDate.timeIntervalSince(at) }
      if at > workout.endDate { return at.timeIntervalSince(workout.endDate) }
      return 0
    }
    return members.min { gap($0) < gap($1) } ?? members[0]
  }

  /// Every location of every route the workout carries, in time order. A route
  /// the athlete did not share reads as none.
  private func route(of workout: HKWorkout, _ done: @escaping (Result<[HealthRoutePointPayload], Error>) -> Void) {
    let lookup = HKSampleQuery(
      sampleType: HKSeriesType.workoutRoute(),
      predicate: HKQuery.predicateForObjects(from: workout),
      limit: HKObjectQueryNoLimit,
      sortDescriptors: nil
    ) { [self] _, samples, error in
      if let error {
        return done(Self.isEmptyResult(error) ? .success([]) : .failure(error))
      }
      let routes = (samples ?? []).compactMap { $0 as? HKWorkoutRoute }
      guard !routes.isEmpty else { return done(.success([])) }
      let lock = NSLock()
      var points: [HealthRoutePointPayload] = []
      var failure: Error?
      let group = DispatchGroup()
      for route in routes {
        group.enter()
        var mine: [HealthRoutePointPayload] = []
        let read = HKWorkoutRouteQuery(route: route) { _, locations, finished, error in
          for location in locations ?? [] {
            mine.append(Self.point(of: location))
          }
          guard finished || error != nil else { return }
          lock.lock()
          if let error, !Self.isEmptyResult(error) { failure = failure ?? error } else { points += mine }
          lock.unlock()
          group.leave()
        }
        store.execute(read)
      }
      group.notify(queue: work) {
        if let failure { return done(.failure(failure)) }
        done(.success(points.sorted { $0.timeMs < $1.timeMs }))
      }
    }
    store.execute(lookup)
  }

  /// A location as the store holds it, with its accuracies. A negative value
  /// is sent as it is, since the store uses it to say the field is unknown.
  static func point(of location: CLLocation) -> HealthRoutePointPayload {
    HealthRoutePointPayload(
      timeMs: HealthJoin.milliseconds(location.timestamp.timeIntervalSince1970),
      lat: location.coordinate.latitude,
      lon: location.coordinate.longitude,
      altitude: location.altitude,
      horizontalAccuracy: location.horizontalAccuracy,
      verticalAccuracy: location.verticalAccuracy,
      speed: location.speed,
      course: location.course,
      speedAccuracy: location.speedAccuracy,
      courseAccuracy: location.courseAccuracy
    )
  }

  private static func isEmptyResult(_ error: Error) -> Bool {
    HealthJoin.isEmptySeries((error as? HKError)?.code)
  }

  // MARK: - One workout

  private static func session(
    _ workout: HKWorkout,
    _ readings: [HealthChannel: [HealthReading]],
    _ route: [HealthRoutePointPayload]
  ) -> HealthSessionPayload {
    let span = HealthInterval(
      start: workout.startDate.timeIntervalSince1970,
      end: workout.endDate.timeIntervalSince1970
    )
    let legs = workout.workoutActivities.map {
      HealthInterval(
        start: $0.startDate.timeIntervalSince1970,
        end: ($0.endDate ?? workout.endDate).timeIntervalSince1970
      )
    }
    let laps: [HealthLapPayload]
    if legs.count > 1 {
      laps = HealthJoin.legs(legs)
    } else {
      let events = (workout.workoutEvents ?? []).filter { $0.type == .lap }.map {
        HealthInterval(
          start: $0.dateInterval.start.timeIntervalSince1970,
          end: $0.dateInterval.end.timeIntervalSince1970
        )
      }
      laps = HealthJoin.laps(events: events, workout: span)
    }
    func rates(_ channel: HealthChannel) -> [HealthReadingPayload] {
      (readings[channel] ?? []).map {
        HealthReadingPayload(startMs: HealthJoin.milliseconds($0.start), endMs: HealthJoin.milliseconds($0.end), value: $0.value)
      }
    }
    return HealthSessionPayload(
      recordId: workout.uuid.uuidString,
      kind: kind(of: workout),
      startUnix: Int64(span.start.rounded(.down)),
      endUnix: Int64(span.end.rounded(.down)),
      utcOffsetSecs: utcOffset(of: workout),
      writingApp: workout.sourceRevision.source.bundleIdentifier,
      device: workout.device.map {
        HealthDevicePayload(manufacturer: $0.manufacturer, model: $0.model, kind: $0.name)
      },
      route: route,
      heartRate: rates(.heartRate),
      power: rates(.power),
      speed: rates(.speed),
      cadence: (readings[.cadence] ?? []).map {
        HealthCadencePayload(
          startMs: HealthJoin.milliseconds($0.start),
          endMs: HealthJoin.milliseconds($0.end),
          value: $0.value,
          recordType: $0.type
        )
      },
      distance: (readings[.distance] ?? []).map {
        HealthDistancePayload(startMs: HealthJoin.milliseconds($0.start), endMs: HealthJoin.milliseconds($0.end), metres: $0.value)
      },
      laps: laps
    )
  }

  /// The offset of the zone the workout was recorded in, from its metadata,
  /// or of the phone's zone at that date when the writer named none.
  private static func utcOffset(of workout: HKWorkout) -> Int64 {
    let named = (workout.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:))
    return Int64((named ?? .current).secondsFromGMT(for: workout.startDate))
  }

  /// The word the engine's sport table reads for the workout's type. A type
  /// it has no word for is "other", a generic activity, never dropped.
  static func kind(of workout: HKWorkout) -> String {
    let indoor = workout.metadata?[HKMetadataKeyIndoorWorkout] as? Bool ?? false
    return kind(of: workout.workoutActivityType, indoor: indoor)
  }

  /// The word the engine reads a workout type by. A type with no sport of its own
  /// goes as the case's own name, so the engine can name the session from it.
  static func kind(of type: HKWorkoutActivityType, indoor: Bool) -> String {
    switch type {
    case .handCycling: return "handCycling"
    case .cycling: return indoor ? "bikingStationary" : "cycling"
    case .running: return indoor ? "runningTreadmill" : "running"
    case .walking: return "walking"
    case .hiking: return "hiking"
    case .swimming: return "swimming"
    case .rowing: return "rowing"
    case .elliptical: return "elliptical"
    case .stairClimbing, .stairs, .stepTraining: return "stairClimbing"
    case .traditionalStrengthTraining, .functionalStrengthTraining: return "strengthTraining"
    case .yoga: return "yoga"
    case .pilates: return "pilates"
    case .highIntensityIntervalTraining: return "highIntensityIntervalTraining"
    case .crossCountrySkiing: return "crossCountrySkiing"
    case .downhillSkiing: return "downhillSkiing"
    case .snowboarding: return "snowboarding"
    case .paddleSports: return "paddling"
    case .surfingSports: return "surfing"
    case .sailing: return "sailing"
    case .tennis: return "tennis"
    case .golf: return "golf"
    case .climbing: return "climbing"
    case .americanFootball: return "americanFootball"
    case .archery: return "archery"
    case .australianFootball: return "australianFootball"
    case .badminton: return "badminton"
    case .barre: return "barre"
    case .baseball: return "baseball"
    case .basketball: return "basketball"
    case .bowling: return "bowling"
    case .boxing: return "boxing"
    case .cardioDance: return "cardioDance"
    case .cooldown: return "cooldown"
    case .coreTraining: return "coreTraining"
    case .cricket: return "cricket"
    case .crossTraining: return "crossTraining"
    case .curling: return "curling"
    case .discSports: return "discSports"
    case .equestrianSports: return "equestrianSports"
    case .fencing: return "fencing"
    case .fishing: return "fishing"
    case .fitnessGaming: return "fitnessGaming"
    case .flexibility: return "flexibility"
    case .gymnastics: return "gymnastics"
    case .handball: return "handball"
    case .hockey: return "hockey"
    case .hunting: return "hunting"
    case .jumpRope: return "jumpRope"
    case .kickboxing: return "kickboxing"
    case .lacrosse: return "lacrosse"
    case .martialArts: return "martialArts"
    case .mindAndBody: return "mindAndBody"
    case .mixedCardio: return "mixedCardio"
    case .pickleball: return "pickleball"
    case .play: return "play"
    case .preparationAndRecovery: return "preparationAndRecovery"
    case .racquetball: return "racquetball"
    case .rugby: return "rugby"
    case .skatingSports: return "skatingSports"
    case .snowSports: return "snowSports"
    case .socialDance: return "socialDance"
    case .softball: return "softball"
    case .soccer: return "soccer"
    case .squash: return "squash"
    case .swimBikeRun: return "swimBikeRun"
    case .tableTennis: return "tableTennis"
    case .taiChi: return "taiChi"
    case .trackAndField: return "trackAndField"
    case .transition: return "transition"
    case .underwaterDiving: return "underwaterDiving"
    case .volleyball: return "volleyball"
    case .waterFitness: return "waterFitness"
    case .waterPolo: return "waterPolo"
    case .waterSports: return "waterSports"
    case .wheelchairRunPace: return "wheelchairRunPace"
    case .wheelchairWalkPace: return "wheelchairWalkPace"
    case .wrestling: return "wrestling"
    default: return "other"
    }
  }

  // MARK: - The anchor as text

  static func encode(_ anchor: HKQueryAnchor) -> String? {
    try? NSKeyedArchiver.archivedData(withRootObject: anchor, requiringSecureCoding: true)
      .base64EncodedString()
  }

  static func decode(_ text: String?) -> HKQueryAnchor? {
    guard let text, let data = Data(base64Encoded: text) else { return nil }
    return try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
  }
}
