import Foundation
import HealthKit

/// A session in the shape the engine's health session reader takes: camelCase
/// keys, every series as the store holds it with times in Unix milliseconds, and
/// a series the workout lacks empty. The engine joins the series by
/// time and works out each lap's distance.
struct HealthSessionPayload: Encodable {
  let recordId: String
  let kind: String
  let startUnix: Int64
  let endUnix: Int64?
  let utcOffsetSecs: Int64?
  let writingApp: String?
  let device: HealthDevicePayload?
  let route: [HealthRoutePointPayload]
  let heartRate: [HealthReadingPayload]
  let power: [HealthReadingPayload]
  let speed: [HealthReadingPayload]
  let cadence: [HealthCadencePayload]
  let distance: [HealthDistancePayload]
  let laps: [HealthLapPayload]
}

/// The device the store names as the workout's recorder.
struct HealthDevicePayload: Encodable, Equatable {
  let manufacturer: String?
  let model: String?
  let kind: String?
}

/// One location of a route, as the store holds it. A negative accuracy, speed
/// or course is sent as it is: the engine decides what it makes invalid.
struct HealthRoutePointPayload: Encodable, Equatable {
  let timeMs: Int64
  let lat: Double
  let lon: Double
  let altitude: Double?
  let horizontalAccuracy: Double?
  let verticalAccuracy: Double?
  let speed: Double?
  let course: Double?
  let speedAccuracy: Double?
  let courseAccuracy: Double?
}

/// One reading of a rate series, over the interval the store gave it.
struct HealthReadingPayload: Encodable, Equatable {
  let startMs: Int64
  let endMs: Int64
  let value: Double
}

/// One cadence reading and the store's type it came from.
struct HealthCadencePayload: Encodable, Equatable {
  let startMs: Int64
  let endMs: Int64
  let value: Double
  let recordType: String
}

/// Metres covered over an interval.
struct HealthDistancePayload: Encodable, Equatable {
  let startMs: Int64
  let endMs: Int64
  let metres: Double
}

struct HealthLapPayload: Encodable, Equatable {
  let startUnix: Int64
  let elapsedSecs: Double
  let startMs: Int64
  let endMs: Int64
}

/// What a quantity series measures once it is in a sample.
enum HealthChannel: Hashable {
  case heartRate
  case power
  case speed
  case cadence
  /// Metres covered over the reading's interval.
  case distance
}

/// One reading of a series: the interval it covers, in Unix seconds, its value
/// and the store's type it was read from.
struct HealthReading {
  let start: Double
  let end: Double
  let value: Double
  let type: String
}

/// A stretch of the workout, a lap or a leg, in Unix seconds.
struct HealthInterval {
  let start: Double
  let end: Double
}

/// Decides which workout owns a reading and what laps a workout's events
/// describe. Nothing here touches the health store.
enum HealthJoin {
  /// Indices of `spans` grouped so that no two in a group overlap: every span
  /// that overlaps none of the others in one group, first, then each that does
  /// in a group of its own. Touching ends are not an overlap.
  static func groups(_ spans: [HealthInterval]) -> [[Int]] {
    let clashing = spans.indices.filter { i in
      spans.indices.contains { j in
        j != i && spans[i].start < spans[j].end && spans[j].start < spans[i].end
      }
    }
    let calm = spans.indices.filter { !clashing.contains($0) }
    return (calm.isEmpty ? [] : [calm]) + clashing.map { [$0] }
  }

  /// The laps a workout's events describe. Events that each span an interval
  /// are laps as they stand; events that are points in time mark the
  /// boundaries between laps, the first lap starting with the workout and the
  /// last ending with it.
  static func laps(events: [HealthInterval], workout: HealthInterval) -> [HealthLapPayload] {
    guard !events.isEmpty else { return [] }
    let spans: [HealthInterval]
    if events.allSatisfy({ $0.end > $0.start }) {
      spans = events.sorted { $0.start < $1.start }
    } else {
      let marks = events.map(\.start).filter { $0 > workout.start && $0 < workout.end }.sorted()
      let edges = [workout.start] + marks + [workout.end]
      spans = zip(edges, edges.dropFirst())
        .filter { $1 > $0 }
        .map { HealthInterval(start: $0, end: $1) }
    }
    return spans.map(lap)
  }

  /// The legs of a multisport workout as laps, one per activity.
  static func legs(_ activities: [HealthInterval]) -> [HealthLapPayload] {
    activities
      .filter { $0.end > $0.start }
      .sorted { $0.start < $1.start }
      .map(lap)
  }

  private static func lap(of span: HealthInterval) -> HealthLapPayload {
    HealthLapPayload(
      startUnix: Int64(span.start.rounded(.down)),
      elapsedSecs: span.end - span.start,
      startMs: milliseconds(span.start),
      endMs: milliseconds(span.end)
    )
  }

  /// Whether a series query's error means the series holds nothing for the
  /// workouts: no data, or a type the athlete was never asked about, which a
  /// system newer than the one that showed the sheet adds. Any other error fails
  /// the page.
  static func isEmptySeries(_ code: HKError.Code?) -> Bool {
    code == .errorNoData || code == .errorAuthorizationNotDetermined
  }

  /// Unix seconds as whole milliseconds, floored.
  static func milliseconds(_ seconds: Double) -> Int64 {
    Int64((seconds * 1000).rounded(.down))
  }
}
