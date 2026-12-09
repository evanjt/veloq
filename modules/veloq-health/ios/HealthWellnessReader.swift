import Foundation
import HealthKit

/// One reading with the offset of the zone it was taken in.
struct WellnessReading {
  let unix: Double
  let value: Double
  let utcOffsetSecs: Int
}

/// One interval of the asleep stages.
struct SleepInterval {
  let startUnix: Double
  let endUnix: Double
  let utcOffsetSecs: Int
}

/// The vitals Apple Health holds: resting heart rate, SDNN, body mass and the
/// asleep stages of sleep. The wellness types are asked for in a sheet of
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

  static var readTypes: Set<HKObjectType> {
    [restingHeartRate, heartRateVariability, bodyMass, sleep]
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

  /// Readings from the local day `sinceDate` (YYYY-MM-DD) on, all of them when
  /// nil. The start is widened by a day so a reading taken in another zone is
  /// not cut; the caller drops what falls before the day.
  func read(
    sinceDate: String?,
    _ done: @escaping (Result<(resting: [WellnessReading], sdnn: [WellnessReading], mass: [WellnessReading], sleep: [SleepInterval]), Error>) -> Void
  ) {
    let start = Self.start(of: sinceDate)
    let predicate = start.map { HKQuery.predicateForSamples(withStart: $0, end: nil, options: []) }
    let group = DispatchGroup()
    let lock = NSLock()
    var failure: Error?
    var resting: [WellnessReading] = []
    var sdnn: [WellnessReading] = []
    var mass: [WellnessReading] = []
    var sleep: [SleepInterval] = []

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
      done(.success((resting, sdnn, mass, sleep)))
    }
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

  /// The UTC start of `sinceDate`, a day earlier. Nil for no date or one that
  /// does not parse, which reads everything.
  static func start(of sinceDate: String?) -> Date? {
    guard let sinceDate else { return nil }
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(secondsFromGMT: 0)
    format.dateFormat = "yyyy-MM-dd"
    return format.date(from: sinceDate).map { $0.addingTimeInterval(-86400) }
  }

  /// The offset of the zone a sample was taken in: the zone its metadata
  /// names, else the phone's zone at that time.
  static func offset(of sample: HKSample) -> Int {
    let zone = (sample.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:)) ?? .current
    return zone.secondsFromGMT(for: sample.startDate)
  }
}
