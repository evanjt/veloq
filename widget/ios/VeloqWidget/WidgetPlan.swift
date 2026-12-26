import SwiftUI
import WidgetKit

// Plan widget: today's first entry on Small, and today with the next two days on Medium, each row
// opening Plan on its day. Entry names and times are the engine's words from the shared snapshot.
// The day words are drawn here from the phone's calendar, since the day each row is changes at
// midnight with no new snapshot.

struct PlanEntry: TimelineEntry {
  let date: Date
  let snapshot: WidgetSnapshot?
}

struct PlanProvider: TimelineProvider {
  static func placeholderEntry() -> PlanEntry {
    PlanEntry(date: Date(), snapshot: WidgetSample.snapshot)
  }

  func placeholder(in context: Context) -> PlanEntry {
    Self.placeholderEntry()
  }

  func getSnapshot(in context: Context, completion: @escaping (PlanEntry) -> Void) {
    let snapshot = WidgetSample.snapshot(
      stored: WidgetSnapshotStore.load(), isPreview: context.isPreview)
    completion(PlanEntry(date: Date(), snapshot: snapshot))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<PlanEntry>) -> Void) {
    completion(Self.timeline(PlanEntry(date: Date(), snapshot: WidgetSnapshotStore.load())))
  }

  /// The entry now and one at the next local midnight, where every row moves on a day, so the
  /// widget turns over with no reload and no new snapshot.
  static func timeline(_ entry: PlanEntry, calendar: Calendar = .current) -> Timeline<PlanEntry> {
    var entries = [entry]
    if let midnight = calendar.nextDate(
      after: entry.date, matching: DateComponents(hour: 0, minute: 0, second: 0),
      matchingPolicy: .nextTime)
    {
      entries.append(PlanEntry(date: midnight, snapshot: entry.snapshot))
    }
    return Timeline(entries: entries, policy: .after(nextRefreshDate()))
  }
}

/// One day: its name, its first entry and how many more. A day past the file's last draws its
/// name alone, since the file cannot say whether anything is planned there.
struct PlanRowView: View {
  let row: PlanRow
  let palette: WidgetPalette
  let lines: Int

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      dayText
        .widgetFont(.caption)
        .foregroundColor(palette.textSecondary)
        .lineLimit(1)
      HStack(spacing: WidgetTheme.Layout.gap) {
        if row.known {
          entryText
            .widgetProseFont(.label, weight: .semibold, shrinks: true)
            .foregroundColor(row.first == nil ? palette.textSecondary : palette.textPrimary)
            .privacySensitive()
            .lineLimit(lines)
        }
        Spacer(minLength: 0)
        if row.rest > 0 {
          Text(verbatim: moreText(row.rest))
            .measuredText("plan more")
            .widgetFont(.caption, weight: .semibold)
            .foregroundColor(palette.primary)
            .lineLimit(1)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    // The day and what it holds are one thing to a screen reader.
    .accessibilityElement(children: .combine)
  }

  private func moreText(_ count: Int) -> String {
    NSLocalizedString("+{{rest}} more", comment: "")
      .replacingOccurrences(of: "{{rest}}", with: String(count))
  }

  // The probe sits on each Text here, as a measured text cannot be chained after a Text value.
  @ViewBuilder private var dayText: some View {
    switch row.day {
    case .today: Text("Today").measuredText("plan day")
    case .tomorrow: Text("Tomorrow").measuredText("plan day")
    case .weekday(let date):
      Text(date, format: .dateTime.weekday(.wide)).measuredText("plan day")
    }
  }

  @ViewBuilder private var entryText: some View {
    if let first = row.first {
      Text(first.line).measuredText("plan entry")
    } else {
      Text("Nothing planned").measuredText("plan entry")
    }
  }
}

struct PlanWidgetView: View {
  @Environment(\.colorScheme) private var colorScheme
  let entry: PlanEntry
  let family: WidgetFamily

  private var size: PlanSize { family == .systemSmall ? .small : .medium }

  var body: some View {
    let palette = WidgetPalette.resolve(entry.snapshot, colorScheme)
    let content = PlanWidgetModel.content(entry.snapshot, size: size, now: entry.date)
    Group {
      if let content {
        rows(content, palette)
      } else {
        EmptyWidgetView(palette: palette)
      }
    }
    .widgetURL(url(content))
    .widgetBackground(
      LinearGradient(
        colors: [palette.surface, palette.background],
        startPoint: .top, endPoint: .bottom))
  }

  /// Small has one tap target, so it opens today; Medium opens Plan around the rows' own links.
  /// No library opens the app, and a library with nothing to draw opens Plan.
  private func url(_ content: PlanContent?) -> URL? {
    if WidgetSnapshot.isEmpty(entry.snapshot) { return URL(string: "veloq://") }
    if size == .small, let today = content?.rows.first?.url { return today }
    return PlanWidgetModel.tabURL
  }

  /// Every row takes an equal share of the height whatever it holds, so a day with nothing planned
  /// never moves the others.
  @ViewBuilder
  private func rows(_ content: PlanContent, _ palette: WidgetPalette) -> some View {
    VStack(alignment: .leading, spacing: WidgetTheme.Layout.gap) {
      ForEach(Array(content.rows.enumerated()), id: \.offset) { _, row in
        if size == .small {
          PlanRowView(row: row, palette: palette, lines: 3)
        } else if let url = row.url {
          Link(destination: url) {
            PlanRowView(row: row, palette: palette, lines: 1)
          }
        } else {
          PlanRowView(row: row, palette: palette, lines: 1)
        }
      }
      if let demo = content.demoLabel {
        Text(demo)
          .measuredText("demo label")
          .widgetFont(.caption)
          .foregroundColor(palette.textSecondary)
          .lineLimit(1)
      }
    }
    .widgetPadding(size == .small ? WidgetTheme.Layout.gap : WidgetTheme.Layout.padding)
  }
}

// The Plan widget on every iOS version, with nothing to edit.
struct VeloqPlanWidget: Widget {
  let kind = "VeloqPlanWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: PlanProvider()) { entry in
      WidgetFamilyReader { PlanWidgetView(entry: entry, family: $0) }
        .snapshotLocale(entry.snapshot)
    }
    .configurationDisplayName("Plan")
    .description("Today and the next two days of your plan.")
    .supportedFamilies([.systemMedium, .systemSmall])
  }
}
