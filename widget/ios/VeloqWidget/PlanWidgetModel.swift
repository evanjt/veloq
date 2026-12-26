import Foundation

/// The plan the Plan widget draws: eight days from the day the file was written, today first.
struct WidgetPlan: Codable {
  let days: [WidgetPlanDay]
}

struct WidgetPlanDay: Codable {
  /// The athlete's local day, `YYYY-MM-DD`.
  let date: String
  let entries: [WidgetPlanEntry]
  /// Entries past the ones named.
  let more: Int?

  /// Whole days since 1970-01-01, the count `localDayNumber` keeps, or nil for a date it cannot read.
  var dayNumber: Int? {
    let parts = date.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    var utc = Calendar(identifier: .gregorian)
    utc.timeZone = TimeZone(identifier: "UTC") ?? .current
    guard let wall = utc.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    else { return nil }
    return Int((wall.timeIntervalSince1970 / 86_400).rounded(.down))
  }
}

struct WidgetPlanEntry: Codable {
  let sport: String
  let name: String
  /// The answering activity's time once one answered, else the start time.
  let time: String?

  /// The line a row draws: the name, then the time when there is one.
  var line: String {
    [name.isEmpty ? nil : name, time].compactMap { $0 }.joined(separator: " · ")
  }
}

enum PlanSize {
  case small
  case medium
}

/// Which day a row is to the phone, so the view words it in the phone's calendar.
enum PlanDayWord: Equatable {
  case today
  case tomorrow
  /// A later day, drawn as its weekday's name.
  case weekday(Date)
}

struct PlanRow {
  let date: String
  let day: PlanDayWord
  /// The first entry, or nil when the day holds none.
  let first: WidgetPlanEntry?
  /// The entries past the first, named and counted.
  let rest: Int
  /// Whether the file reaches this day; a day past its last draws no line at all.
  let known: Bool
  let url: URL?
}

struct PlanContent {
  let rows: [PlanRow]
  let demoLabel: String?
}

/// What the Plan widget draws, decided from the snapshot alone. The days are picked by the phone's
/// date, never by when the file was written, so a file written on Thursday puts Friday first on
/// Friday with no rewrite. A file with no plan, one whose days have all passed, and one written
/// before the plan block all draw the empty state.
enum PlanWidgetModel {
  static let tabURL = URL(string: "veloq://plan")

  static func dayURL(_ date: String) -> URL? {
    URL(string: "veloq://plan?day=\(date)")
  }

  static func content(
    _ snapshot: WidgetSnapshot?, size: PlanSize, now: Date = Date(), calendar: Calendar = .current
  ) -> PlanContent? {
    guard !WidgetSnapshot.isEmpty(snapshot), let snapshot, let plan = snapshot.plan else {
      return nil
    }
    let today = localDayNumber(now, calendar: calendar)
    let days = plan.days.sorted { ($0.dayNumber ?? 0) < ($1.dayNumber ?? 0) }
    guard let start = days.firstIndex(where: { $0.dayNumber == today }) else { return nil }
    let count = size == .medium ? 3 : 1
    let rows = (0..<count).map { offset -> PlanRow in
      let held = start + offset < days.count ? days[start + offset] : nil
      let date = calendar.date(byAdding: .day, value: offset, to: now) ?? now
      let iso = held?.date ?? isoDay(date, calendar: calendar)
      let word: PlanDayWord =
        offset == 0 ? .today : offset == 1 ? .tomorrow : .weekday(date)
      return PlanRow(
        date: iso,
        day: word,
        first: held?.entries.first,
        rest: held.map { max(0, $0.entries.count - 1) + max(0, $0.more ?? 0) } ?? 0,
        known: held != nil,
        url: dayURL(iso))
    }
    return PlanContent(rows: rows, demoLabel: snapshot.display.demoLabel)
  }

  private static func isoDay(_ date: Date, calendar: Calendar) -> String {
    let parts = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
  }
}
