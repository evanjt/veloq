import Foundation
import HealthKit

/// One reading with the offset of the zone it was taken in, and the local day
/// it was summed into when the store summed it by day.
struct WellnessReading {
  let unix: Double
  let value: Double
  let utcOffsetSecs: Int
  var date: String? = nil
}

/// One interval of the asleep stages.
struct SleepInterval {
  let startUnix: Double
  let endUnix: Double
  let utcOffsetSecs: Int
}

/// The vitals Apple Health holds: resting heart rate, SDNN, body mass, the
/// asleep stages of sleep and the day's step count. The wellness types are asked for in a sheet of
/// their own, only when the athlete turns wellness on for the source.
final class HealthWellnessReader {
  private let store: HKHealthStore

  init(store: HKHealthStore = HKHealthStore()) {
    self.store = store
  }

  static let restingHeartRate = HKQuantityType(.restingHeartRate)
  static let heartRateVariability = HKQuantityType(.heartRateVariabilitySDNN)
  static let bodyMass = HKQuantityType(.bodyMass)
  static let sleep = HKCategoryType(.sleepAnalysis)
  static let stepCount = HKQuantityType(.stepCount)

  static var readTypes: Set<HKObjectType> {
    [restingHeartRate, heartRateVariability, bodyMass, sleep, stepCount]
  }

  /// The sleep values that count as asleep. In bed and awake are not.
  static var asleepValues: Set<Int> {
    [
      HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue,
      HKCategoryValueSleepAnalysis.asleepCore.rawValue,
      HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
      HKCategoryValueSleepAnalysis.asleepREM.rawValue,
    ]
  }

  /// Show the sheet for the wellness types. False when the device has no
  /// health store.
  func requestAuthorization(_ done: @escaping (Result<Bool, Error>) -> Void) {
    guard HKHealthStore.isHealthDataAvailable() else { return done(.success(false)) }
    store.requestAuthorization(toShare: [], read: Self.readTypes) { answered, error in
      if let error { done(.failure(error)) } else { done(.success(answered)) }
    }
  }

  /// Whether the sheet for the wellness types has been answered. The store
  /// never says whether a read was allowed, only that the athlete was asked;
  /// a type they refused reads as empty.
  func wasAsked(_ done: @escaping (Result<Bool, Error>) -> Void) {
    guard HKHealthStore.isHealthDataAvailable() else { return done(.success(false)) }
    store.getRequestStatusForAuthorization(toShare: [], read: Self.readTypes) { status, error in
      if let error { done(.failure(error)) } else { done(.success(status == .unnecessary)) }
    }
  }

  /// Readings from the local day `sinceDate` (YYYY-MM-DD) up to the day `untilDate`,
  /// which is not read, all of them when nil. The start and the end are widened by
  /// a day so a reading taken in another zone is not cut; the caller drops what
  /// falls outside the days it keeps. A day `zones` holds
  /// has its steps summed by its held offset, so a read after a flight sums it
  /// as the first read did.
  func read(
    sinceDate: String?,
    untilDate: String?,
    zones: [WellnessZoneRun],
    _ done: @escaping (Result<(resting: [WellnessReading], sdnn: [WellnessReading], mass: [WellnessReading], sleep: [SleepInterval], steps: [WellnessReading]), Error>) -> Void
  ) {
    let start = Self.start(of: sinceDate)
    let end = Self.end(of: untilDate)
    let predicate: NSPredicate? =
      start == nil && end == nil
      ? nil : HKQuery.predicateForSamples(withStart: start, end: end, options: [])
    let group = DispatchGroup()
    let lock = NSLock()
    var failure: Error?
    var resting: [WellnessReading] = []
    var sdnn: [WellnessReading] = []
    var mass: [WellnessReading] = []
    var sleep: [SleepInterval] = []
    var steps: [WellnessReading] = []

    func quantity(
      _ type: HKQuantityType, _ unit: HKUnit, _ into: @escaping ([WellnessReading]) -> Void
    ) {
      group.enter()
      samples(of: type, predicate) { result in
        lock.lock()
        switch result {
        case let .success(found):
          into(found.compactMap { $0 as? HKQuantitySample }.map {
            WellnessReading(
              unix: $0.startDate.timeIntervalSince1970,
              value: $0.quantity.doubleValue(for: unit),
              utcOffsetSecs: Self.offset(of: $0)
            )
          })
        case let .failure(error): failure = failure ?? error
        }
        lock.unlock()
        group.leave()
      }
    }

    quantity(Self.restingHeartRate, HKUnit.count().unitDivided(by: .minute())) { resting = $0 }
    quantity(Self.heartRateVariability, .secondUnit(with: .milli)) { sdnn = $0 }
    quantity(Self.bodyMass, .gramUnit(with: .kilo)) { mass = $0 }

    group.enter()
    dailySteps(from: start, until: end, zones: zones) { result in
      lock.lock()
      switch result {
      case let .success(found): steps = found
      case let .failure(error): failure = failure ?? error
      }
      lock.unlock()
      group.leave()
    }

    group.enter()
    samples(of: Self.sleep, predicate) { result in
      lock.lock()
      switch result {
      case let .success(found):
        sleep = found.compactMap { $0 as? HKCategorySample }
          .filter { Self.asleepValues.contains($0.value) }
          .map {
            SleepInterval(
              startUnix: $0.startDate.timeIntervalSince1970,
              endUnix: $0.endDate.timeIntervalSince1970,
              utcOffsetSecs: Self.offset(of: $0)
            )
          }
      case let .failure(error): failure = failure ?? error
      }
      lock.unlock()
      group.leave()
    }

    group.notify(queue: .global(qos: .utility)) {
      if let failure { return done(.failure(failure)) }
      done(.success((resting, sdnn, mass, sleep, steps)))
    }
  }

  /// The start of the oldest reading of each wellness type that holds any, in unix seconds,
  /// keyed as the read names the types. A type with nothing is left out.
  func oldest(_ done: @escaping (Result<[String: Double], Error>) -> Void) {
    let types: [(String, HKSampleType)] = [
      ("restingHr", Self.restingHeartRate), ("sdnn", Self.heartRateVariability),
      ("bodyMass", Self.bodyMass), ("sleep", Self.sleep), ("steps", Self.stepCount),
    ]
    let group = DispatchGroup()
    let lock = NSLock()
    var found: [String: Double] = [:]
    var failure: Error?
    for (name, type) in types {
      group.enter()
      let query = HKSampleQuery(
        sampleType: type,
        predicate: nil,
        limit: 1,
        sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
      ) { _, samples, error in
        lock.lock()
        if let error { failure = failure ?? error }
        else if let first = samples?.first { found[name] = first.startDate.timeIntervalSince1970 }
        lock.unlock()
        group.leave()
      }
      store.execute(query)
    }
    group.notify(queue: .global(qos: .utility)) {
      if let failure { done(.failure(failure)) } else { done(.success(found)) }
    }
  }

  /// One reading per local day, the day's step total, naming its day. The
  /// store's own sum counts steps two sources recorded once, which adding
  /// samples would not. The days are the windows `HealthStepDays` cuts: a day
  /// `zones` holds runs from its midnight at the held offset, any other from
  /// its midnight in the phone's zone, and each ends where the next begins.
  private func dailySteps(
    from start: Date?,
    until end: Date?,
    zones: [WellnessZoneRun],
    _ done: @escaping (Result<[WellnessReading], Error>) -> Void
  ) {
    let zone = TimeZone.current
    let first = start.map { HealthStepDays.text(of: $0, in: zone) } ?? "1970-01-01"
    let last = HealthStepDays.text(of: min(end ?? Date(), Date()), in: zone)
    let windows = HealthStepDays.windows(from: first, through: last, held: zones, zone: zone)
    let group = DispatchGroup()
    let lock = NSLock()
    var failure: Error?
    var found: [WellnessReading] = []

    for stretch in HealthStepDays.stretches(windows) {
      group.enter()
      steps(in: stretch) { result in
        lock.lock()
        switch result {
        case let .success(days): found.append(contentsOf: days)
        case let .failure(error): failure = failure ?? error
        }
        lock.unlock()
        group.leave()
      }
    }
    group.notify(queue: .global(qos: .utility)) {
      if let failure { return done(.failure(failure)) }
      done(.success(found.sorted { $0.unix < $1.unix }))
    }
  }

  /// The step total of each window of one stretch: consecutive 24-hour windows
  /// in one query, an irregular window alone.
  private func steps(
    in stretch: [HealthStepWindow],
    _ done: @escaping (Result<[WellnessReading], Error>) -> Void
  ) {
    guard let head = stretch.first, let tail = stretch.last, head.start < Date() else {
      return done(.success([]))
    }
    func reading(_ window: HealthStepWindow, _ sum: HKQuantity) -> WellnessReading {
      WellnessReading(
        unix: window.start.addingTimeInterval(window.length / 2).timeIntervalSince1970,
        value: sum.doubleValue(for: .count()),
        utcOffsetSecs: window.utcOffsetSecs,
        date: window.date
      )
    }
    let predicate = HKQuery.predicateForSamples(withStart: head.start, end: tail.end, options: [])
    if stretch.count == 1 {
      let query = HKStatisticsQuery(
        quantityType: Self.stepCount, quantitySamplePredicate: predicate, options: .cumulativeSum
      ) { _, stats, error in
        if let error, !Self.holdsNothing(error) { return done(.failure(error)) }
        guard let sum = stats?.sumQuantity() else { return done(.success([])) }
        done(.success([reading(head, sum)]))
      }
      return store.execute(query)
    }
    let query = HKStatisticsCollectionQuery(
      quantityType: Self.stepCount,
      quantitySamplePredicate: predicate,
      options: .cumulativeSum,
      anchorDate: head.start,
      // Hours, not a calendar day: every window of the stretch is 24 hours.
      intervalComponents: DateComponents(hour: 24)
    )
    query.initialResultsHandler = { _, collection, error in
      if let error { return done(.failure(error)) }
      var found: [WellnessReading] = []
      collection?.enumerateStatistics(from: head.start, to: min(tail.end, Date())) { stats, _ in
        guard let sum = stats.sumQuantity() else { return }
        let index = Int((stats.startDate.timeIntervalSince(head.start) / 86400).rounded())
        guard stretch.indices.contains(index) else { return }
        found.append(reading(stretch[index], sum))
      }
      done(.success(found))
    }
    store.execute(query)
  }

  /// A statistics query over a window with no samples answers no data.
  private static func holdsNothing(_ error: Error) -> Bool {
    (error as? HKError)?.code == .errorNoData
  }

  private func samples(
    of type: HKSampleType,
    _ predicate: NSPredicate?,
    _ done: @escaping (Result<[HKSample], Error>) -> Void
  ) {
    let query = HKSampleQuery(
      sampleType: type,
      predicate: predicate,
      limit: HKObjectQueryNoLimit,
      sortDescriptors: [NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)]
    ) { _, found, error in
      if let error { done(.failure(error)) } else { done(.success(found ?? [])) }
    }
    store.execute(query)
  }

  /// A day (YYYY-MM-DD) as the UTC midnight that starts it, and back.
  static let dayFormat: DateFormatter = {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(secondsFromGMT: 0)
    format.dateFormat = "yyyy-MM-dd"
    return format
  }()

  static func utcMidnight(of date: String) -> Date? {
    dayFormat.date(from: date)
  }

  /// The UTC start of `sinceDate`, a day earlier. Nil for no date or one that
  /// does not parse, which reads everything.
  static func start(of sinceDate: String?) -> Date? {
    guard let sinceDate else { return nil }
    return utcMidnight(of: sinceDate).map { $0.addingTimeInterval(-86400) }
  }

  /// The UTC start of the day after `untilDate`, which widens the end by a day. Nil
  /// for no date or one that does not parse, which reads to the present.
  static func end(of untilDate: String?) -> Date? {
    guard let untilDate else { return nil }
    return utcMidnight(of: untilDate).map { $0.addingTimeInterval(86400) }
  }

  /// The offset of the zone a sample was taken in: the zone its metadata
  /// names, else the phone's zone at that time.
  static func offset(of sample: HKSample) -> Int {
    let zone = (sample.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:)) ?? .current
    return zone.secondsFromGMT(for: sample.startDate)
  }
}
