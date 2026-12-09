import Foundation

/// A session in the shape the engine's health session reader takes: camelCase
/// keys, times in Unix seconds, distance in metres from the start, and a
/// series the workout lacks left out rather than written as zero.
struct HealthSessionPayload: Encodable {
  let recordId: String
  let kind: String
  let startUnix: Int64
  let endUnix: Int64?
  let utcOffsetSecs: Int64?
  let samples: [HealthSamplePayload]
  let laps: [HealthLapPayload]
}

/// The readings of one second.
struct HealthSamplePayload: Encodable, Equatable {
  let unix: Int64
  var lat: Double?
  var lon: Double?
  var altitude: Double?
  var heartRate: Double?
  var power: Double?
  var speed: Double?
  var cadence: Double?
  var distance: Double?
}

struct HealthLapPayload: Encodable, Equatable {
  let startUnix: Int64
  let elapsedSecs: Double
  let distance: Double?
}

/// What a quantity series measures once it is in a sample.
enum HealthChannel: Hashable {
  case heartRate
  case power
  case speed
  case cadence
  /// Metres covered over the reading's interval, summed into distance from the start.
  case distance
}

/// One reading of a series: the interval it covers, in Unix seconds, and its value.
struct HealthReading {
  let start: Double
  let end: Double
  let value: Double
}

/// One point of a route.
struct HealthFix {
  let time: Double
  let lat: Double
  let lon: Double
  let altitude: Double?
  /// Metres per second, negative when the location carried none.
  let speed: Double
}

/// A stretch of the workout, a lap or a leg, in Unix seconds.
struct HealthInterval {
  let start: Double
  let end: Double
}

/// Joins a workout's series and route by time into the samples and laps the
/// engine reads. Nothing here touches the health store, so the join is the
/// same whichever query produced its inputs.
enum HealthJoin {
  /// One sample a second, in time order. A rate (heart rate, power, speed,
  /// cadence) lands on the second its reading starts; a distance reading is
  /// an increment, so the running sum lands on the second it ends. A route
  /// point gives the position and altitude, and its speed only where no speed
  /// series covers that second. A value that is not finite is left out.
  static func samples(
    series: [HealthChannel: [HealthReading]],
    fixes: [HealthFix]
  ) -> [HealthSamplePayload] {
    var bySecond: [Int64: HealthSamplePayload] = [:]
    func edit(_ time: Double, _ change: (inout HealthSamplePayload) -> Void) {
      guard time.isFinite else { return }
      let second = Int64(time.rounded(.down))
      var sample = bySecond[second] ?? HealthSamplePayload(unix: second)
      change(&sample)
      bySecond[second] = sample
    }
    let finite: (Double) -> Double? = { $0.isFinite ? $0 : nil }

    for (channel, readings) in series {
      if channel == .distance {
        var covered = 0.0
        for reading in readings.sorted(by: { $0.end < $1.end }) {
          guard reading.value.isFinite, reading.value >= 0 else { continue }
          covered += reading.value
          let total = covered
          edit(reading.end) { $0.distance = total }
        }
        continue
      }
      for reading in readings.sorted(by: { $0.start < $1.start }) {
        guard let value = finite(reading.value) else { continue }
        edit(reading.start) { sample in
          switch channel {
          case .heartRate: sample.heartRate = value
          case .power: sample.power = value
          case .speed: sample.speed = value
          case .cadence: sample.cadence = value
          case .distance: break
          }
        }
      }
    }

    for fix in fixes {
      guard fix.lat.isFinite, fix.lon.isFinite else { continue }
      edit(fix.time) { sample in
        sample.lat = fix.lat
        sample.lon = fix.lon
        sample.altitude = fix.altitude.flatMap(finite)
        if sample.speed == nil, fix.speed >= 0, let speed = finite(fix.speed) {
          sample.speed = speed
        }
      }
    }
    return bySecond.values.sorted { $0.unix < $1.unix }
  }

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
  /// last ending with it. A lap's distance is what the samples covered across
  /// it, when they carry distance.
  static func laps(
    events: [HealthInterval],
    workout: HealthInterval,
    samples: [HealthSamplePayload]
  ) -> [HealthLapPayload] {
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
    return spans.map { lap(of: $0, samples: samples) }
  }

  /// The legs of a multisport workout as laps, one per activity.
  static func legs(_ activities: [HealthInterval], samples: [HealthSamplePayload]) -> [HealthLapPayload] {
    activities
      .filter { $0.end > $0.start }
      .sorted { $0.start < $1.start }
      .map { lap(of: $0, samples: samples) }
  }

  private static func lap(of span: HealthInterval, samples: [HealthSamplePayload]) -> HealthLapPayload {
    let covered = distance(at: span.end, in: samples).map { end in
      end - (distance(at: span.start, in: samples) ?? 0)
    }
    return HealthLapPayload(
      startUnix: Int64(span.start.rounded(.down)),
      elapsedSecs: span.end - span.start,
      distance: covered.flatMap { $0 >= 0 ? $0 : nil }
    )
  }

  /// The distance from the start at `time`: the last running sum at or before it.
  private static func distance(at time: Double, in samples: [HealthSamplePayload]) -> Double? {
    samples.last { Double($0.unix) <= time && $0.distance != nil }?.distance
  }
}
