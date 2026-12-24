import Foundation

/// One day of steps: the day's date, the instants it starts and ends at, and the
/// offset from UTC it was cut by.
struct HealthStepWindow: Equatable {
  let date: String
  let start: Date
  let end: Date
  let utcOffsetSecs: Int

  var length: TimeInterval { end.timeIntervalSince(start) }
  /// A day of exactly 24 hours, which a store sums with a fixed interval.
  var isRegular: Bool { length == 86400 }
}

/// The one owner of what a day of steps covers and how a day is written.
enum HealthStepDays {
  /// The proleptic Gregorian calendar in `zone`, whatever calendar the phone
  /// shows its owner.
  static func calendar(in zone: TimeZone) -> Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return calendar
  }

  /// A day as `YYYY-MM-DD`, always Gregorian, from a date's parts.
  static func text(year: Int, month: Int, day: Int) -> String {
    String(format: "%04ld-%02ld-%02ld", year, month, day)
  }

  /// The local day `instant` falls on in `zone`, as `YYYY-MM-DD`.
  static func text(of instant: Date, in zone: TimeZone) -> String {
    let parts = calendar(in: zone).dateComponents([.year, .month, .day], from: instant)
    return text(year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1)
  }

  /// The windows of the days `first` to `last` (YYYY-MM-DD, both included).
  /// A day `held` names starts at its midnight at the held offset; any other
  /// starts at its midnight in `zone`. Each window ends where the next begins,
  /// so after a change of zone the day before it is the length of the change
  /// and no instant belongs to two days or to none.
  static func windows(
    from first: String, through last: String, held: [WellnessZoneRun], zone: TimeZone
  ) -> [HealthStepWindow] {
    var utc = Calendar(identifier: .gregorian)
    utc.timeZone = TimeZone(secondsFromGMT: 0)!
    guard let firstDay = utcMidnight(first, utc), let lastDay = utcMidnight(last, utc),
      firstDay <= lastDay
    else { return [] }
    let local = calendar(in: zone)
    let dayCount = Int(lastDay.timeIntervalSince(firstDay) / 86400) + 1

    func offset(of date: String) -> Int? {
      held.first { $0.from <= date && date <= $0.to }?.utcOffsetSecs
    }
    func start(of index: Int) -> (date: String, instant: Date, offset: Int)? {
      guard let midnight = utc.date(byAdding: .day, value: index, to: firstDay) else { return nil }
      let parts = utc.dateComponents([.year, .month, .day], from: midnight)
      let date = text(year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1)
      if let held = offset(of: date) {
        return (date, midnight.addingTimeInterval(-TimeInterval(held)), held)
      }
      guard let instant = local.date(from: parts) else { return nil }
      return (date, instant, zone.secondsFromGMT(for: instant))
    }

    var found: [HealthStepWindow] = []
    for index in 0..<dayCount {
      guard let open = start(of: index), let close = start(of: index + 1) else { continue }
      found.append(
        HealthStepWindow(
          date: open.date, start: open.instant, end: close.instant, utcOffsetSecs: open.offset)
      )
    }
    return found
  }

  /// The windows split so a store can sum each stretch in one query: a run of
  /// consecutive 24-hour windows together, every other window alone.
  static func stretches(_ windows: [HealthStepWindow]) -> [[HealthStepWindow]] {
    var out: [[HealthStepWindow]] = []
    for window in windows {
      if window.isRegular, let last = out.last, last[0].isRegular,
        last.last?.end == window.start
      {
        out[out.count - 1].append(window)
      } else {
        out.append([window])
      }
    }
    return out
  }

  static func utcMidnight(_ date: String, _ utc: Calendar) -> Date? {
    let parts = date.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return utc.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
  }
}
