import SwiftUI
import WidgetKit

// Resolved palette the views render from. Dynamic colours come from the snapshot's
// theme block (picked by colour scheme); the generated WidgetTheme is the placeholder
// before any snapshot exists and the fallback for fields an older snapshot lacks.
// No colour is hand-typed here.
struct WidgetPalette {
  var background: Color
  var surface: Color
  var textPrimary: Color
  var textSecondary: Color
  var primary: Color
  var gold: Color
  var blue: Color
  var fatigue: Color
  var chartFitness: Color
  var chartFatigue: Color
  var formHighRisk: Color
  var formOptimal: Color
  var formGreyZone: Color
  var formFresh: Color
  var formTransition: Color
  var trendUp: Color
  var trendDown: Color
  var trendFlat: Color
  var warning: Color
  var toneNegative: Color
  var toneCaution: Color
  var tonePositive: Color
  var toneNeutral: Color
  var toneRecord: Color
  var toneInfo: Color
  var toneOpportunity: Color
  var border: Color
  var bodyFill: Color
  /// The strength shades, lightest first.
  var strengthRamp: [Color]

  static func from(_ d: WidgetPaletteData, fallback f: WidgetPalette) -> WidgetPalette {
    WidgetPalette(
      background: Color(hex: d.background),
      surface: Color(hex: d.surface),
      textPrimary: Color(hex: d.textPrimary),
      textSecondary: Color(hex: d.textSecondary),
      primary: Color(hex: d.primary),
      gold: Color(hex: d.gold),
      blue: Color(hex: d.blue),
      fatigue: d.fatigue.map { Color(hex: $0) } ?? f.fatigue,
      chartFitness: d.chartFitness.map { Color(hex: $0) } ?? f.chartFitness,
      chartFatigue: d.chartFatigue.map { Color(hex: $0) } ?? f.chartFatigue,
      formHighRisk: d.formHighRisk.map { Color(hex: $0) } ?? f.formHighRisk,
      formOptimal: d.formOptimal.map { Color(hex: $0) } ?? f.formOptimal,
      formGreyZone: d.formGreyZone.map { Color(hex: $0) } ?? f.formGreyZone,
      formFresh: d.formFresh.map { Color(hex: $0) } ?? f.formFresh,
      formTransition: d.formTransition.map { Color(hex: $0) } ?? f.formTransition,
      trendUp: Color(hex: d.trendUp),
      trendDown: Color(hex: d.trendDown),
      trendFlat: Color(hex: d.trendFlat),
      warning: d.warning.map { Color(hex: $0) } ?? f.warning,
      toneNegative: d.toneNegative.map { Color(hex: $0) } ?? f.toneNegative,
      toneCaution: d.toneCaution.map { Color(hex: $0) } ?? f.toneCaution,
      tonePositive: d.tonePositive.map { Color(hex: $0) } ?? f.tonePositive,
      toneNeutral: d.toneNeutral.map { Color(hex: $0) } ?? f.toneNeutral,
      toneRecord: d.toneRecord.map { Color(hex: $0) } ?? f.toneRecord,
      toneInfo: d.toneInfo.map { Color(hex: $0) } ?? f.toneInfo,
      toneOpportunity: d.toneOpportunity.map { Color(hex: $0) } ?? f.toneOpportunity,
      border: Color(hex: d.border),
      bodyFill: d.bodyFill.map { Color(hex: $0) } ?? f.bodyFill,
      strengthRamp: d.strengthRamp.flatMap { $0.isEmpty ? nil : $0.map { Color(hex: $0) } }
        ?? f.strengthRamp
    )
  }

  static func resolve(_ snapshot: WidgetSnapshot?, _ scheme: ColorScheme) -> WidgetPalette {
    let fallback = scheme == .dark ? darkFallback : lightFallback
    if let theme = snapshot?.theme, let data = scheme == .dark ? theme.dark : theme.light {
      return from(data, fallback: fallback)
    }
    return fallback
  }

  /// The key dot beside a summary entry's value, in its measure's colour: the fitness blue, the
  /// fatigue purple or the fill of the zone form sits in. The value itself is primary text. An
  /// entry with no measure colour, or a form zone this build does not know, draws no dot.
  func keyColor(_ colorKey: String, formZone: String?) -> Color? {
    switch colorKey {
    case "blue": return blue
    case "fatigue": return fatigue
    case "formZone": return formZone.flatMap(zoneFill)
    default: return nil
    }
  }

  /// The fill of a form zone, or nil for a zone this build does not know.
  func zoneFill(_ zone: String) -> Color? {
    switch zone {
    case "highRisk": return formHighRisk
    case "optimal": return formOptimal
    case "greyZone": return formGreyZone
    case "fresh": return formFresh
    case "transition": return formTransition
    default: return nil
    }
  }

  static let lightFallback = WidgetPalette(
    background: WidgetTheme.Light.background, surface: WidgetTheme.Light.surface,
    textPrimary: WidgetTheme.Light.textPrimary, textSecondary: WidgetTheme.Light.textSecondary,
    primary: WidgetTheme.Light.primary, gold: WidgetTheme.Light.gold, blue: WidgetTheme.Light.blue,
    fatigue: WidgetTheme.Light.fatigue,
    chartFitness: WidgetTheme.Light.chartFitness, chartFatigue: WidgetTheme.Light.chartFatigue,
    formHighRisk: WidgetTheme.Light.formHighRisk, formOptimal: WidgetTheme.Light.formOptimal,
    formGreyZone: WidgetTheme.Light.formGreyZone, formFresh: WidgetTheme.Light.formFresh,
    formTransition: WidgetTheme.Light.formTransition,
    trendUp: WidgetTheme.Light.trendUp, trendDown: WidgetTheme.Light.trendDown,
    trendFlat: WidgetTheme.Light.trendFlat, warning: WidgetTheme.Light.warning,
    toneNegative: WidgetTheme.Light.toneNegative, toneCaution: WidgetTheme.Light.toneCaution,
    tonePositive: WidgetTheme.Light.tonePositive, toneNeutral: WidgetTheme.Light.toneNeutral,
    toneRecord: WidgetTheme.Light.toneRecord, toneInfo: WidgetTheme.Light.toneInfo,
    toneOpportunity: WidgetTheme.Light.toneOpportunity,
    border: WidgetTheme.Light.border,
    bodyFill: WidgetTheme.Light.bodyFill, strengthRamp: WidgetTheme.Light.strengthRamp)

  static let darkFallback = WidgetPalette(
    background: WidgetTheme.Dark.background, surface: WidgetTheme.Dark.surface,
    textPrimary: WidgetTheme.Dark.textPrimary, textSecondary: WidgetTheme.Dark.textSecondary,
    primary: WidgetTheme.Dark.primary, gold: WidgetTheme.Dark.gold, blue: WidgetTheme.Dark.blue,
    fatigue: WidgetTheme.Dark.fatigue,
    chartFitness: WidgetTheme.Dark.chartFitness, chartFatigue: WidgetTheme.Dark.chartFatigue,
    formHighRisk: WidgetTheme.Dark.formHighRisk, formOptimal: WidgetTheme.Dark.formOptimal,
    formGreyZone: WidgetTheme.Dark.formGreyZone, formFresh: WidgetTheme.Dark.formFresh,
    formTransition: WidgetTheme.Dark.formTransition,
    trendUp: WidgetTheme.Dark.trendUp, trendDown: WidgetTheme.Dark.trendDown,
    trendFlat: WidgetTheme.Dark.trendFlat, warning: WidgetTheme.Dark.warning,
    toneNegative: WidgetTheme.Dark.toneNegative, toneCaution: WidgetTheme.Dark.toneCaution,
    tonePositive: WidgetTheme.Dark.tonePositive, toneNeutral: WidgetTheme.Dark.toneNeutral,
    toneRecord: WidgetTheme.Dark.toneRecord, toneInfo: WidgetTheme.Dark.toneInfo,
    toneOpportunity: WidgetTheme.Dark.toneOpportunity,
    border: WidgetTheme.Dark.border,
    bodyFill: WidgetTheme.Dark.bodyFill, strengthRamp: WidgetTheme.Dark.strengthRamp)
}

// MARK: - formatting helpers

/// The arrow the engine's trend glyph names, the one the app draws beside the same number: an
/// improvement points up and a decline down whichever way the number went, and a metric with no
/// polarity points the way it moved. Its variant follows the judgement the app made: filled for a
/// change judged better, outlined for one judged worse, bare when flat or unjudged. Flat is drawn as a right arrow rather than left blank,
/// and a direction this build does not know draws flat. A Home Screen that draws the widget in one
/// colour keeps the variant and loses the colour.
func trendSymbol(_ dir: String, _ verdict: String?) -> String {
  let arrow: String
  switch dir {
  case "up": arrow = "arrow.up"
  case "down": arrow = "arrow.down"
  default: arrow = "arrow.right"
  }
  switch verdict {
  case "improved": return arrow + ".circle.fill"
  case "declined": return arrow + ".circle"
  default: return arrow
  }
}

/// Coloured by the judgement the app made, never by the direction the number went, as a second
/// carrier beside the symbol's variant. A snapshot written before verdicts existed carries none
/// and draws flat.
func trendColor(_ verdict: String?, _ p: WidgetPalette) -> Color {
  switch verdict {
  case "improved": return p.trendUp
  case "declined": return p.trendDown
  default: return p.trendFlat
  }
}

// MARK: - trend chart (mirrors the in-app feed summary-card sparkline)

// Plot geometry: a left gutter for axis value labels, and a y domain that is exactly the scale's
// limits, so the gridlines and their labels stand at the ends of the plot.
private struct ChartPlot {
  let left: CGFloat
  let top: CGFloat
  let right: CGFloat
  let bottom: CGFloat
  let domainMin: Double
  let domainMax: Double
  let scale: ChartScale

  /// The axis labels' size, which sets the gutter they stand in.
  let axisFontSize: CGFloat

  /// The plot height from which the midpoint gets a line of its own.
  static let midMinHeight: CGFloat = 64

  init(size: CGSize, scale: ChartScale, axisFontSize: CGFloat) {
    self.scale = scale
    self.axisFontSize = axisFontSize
    let minLabel = String(Int(scale.low.rounded()))
    let maxLabel = String(Int(scale.high.rounded()))
    let chars = CGFloat(max(minLabel.count, maxLabel.count))
    left = chars * (axisFontSize * 0.62) + 4
    // Held in from the edge by the line's half width and the today dot's radius, so neither is cut.
    top = 3
    right = size.width - 3
    bottom = size.height - 3
    domainMin = scale.low
    domainMax = scale.high > scale.low ? scale.high : scale.low + 1
  }

  func yOf(_ v: Double) -> CGFloat {
    top + CGFloat(1 - (v - domainMin) / (domainMax - domainMin)) * (bottom - top)
  }

  func xPositions(_ n: Int) -> [CGFloat] {
    let step = (right - left) / CGFloat(n - 1)
    return (0..<n).map { left + CGFloat($0) * step }
  }
}

// d3-shape curveMonotoneX port, so the widget curve matches the in-app chart.
private func monotonePath(xs: [CGFloat], ys: [CGFloat]) -> Path {
  func sgn(_ x: Double) -> Double { x < 0 ? -1 : 1 }
  func slope3(_ i0: Int, _ i1: Int, _ i2: Int) -> Double {
    let h0 = Double(xs[i1] - xs[i0])
    let h1 = Double(xs[i2] - xs[i1])
    let s0 = Double(ys[i1] - ys[i0]) / (h0 != 0 ? h0 : .leastNonzeroMagnitude)
    let s1 = Double(ys[i2] - ys[i1]) / (h1 != 0 ? h1 : .leastNonzeroMagnitude)
    let p = (s0 * h1 + s1 * h0) / (h0 + h1)
    let m = (sgn(s0) + sgn(s1)) * min(abs(s0), abs(s1), 0.5 * abs(p))
    return m.isFinite ? m : 0
  }
  func slope2(_ i0: Int, _ i1: Int, _ t: Double) -> Double {
    let h = Double(xs[i1] - xs[i0])
    return h != 0 ? (3 * Double(ys[i1] - ys[i0]) / h - t) / 2 : t
  }

  var path = Path()
  let n = xs.count
  path.move(to: CGPoint(x: xs[0], y: ys[0]))
  if n == 2 {
    path.addLine(to: CGPoint(x: xs[1], y: ys[1]))
    return path
  }
  func bezier(_ i0: Int, _ i1: Int, _ t0: Double, _ t1: Double) {
    let dx = Double(xs[i1] - xs[i0]) / 3
    path.addCurve(
      to: CGPoint(x: xs[i1], y: ys[i1]),
      control1: CGPoint(x: Double(xs[i0]) + dx, y: Double(ys[i0]) + dx * t0),
      control2: CGPoint(x: Double(xs[i1]) - dx, y: Double(ys[i1]) - dx * t1))
  }
  var t0: Double = 0
  for i in 2..<n {
    let t1 = slope3(i - 2, i - 1, i)
    bezier(i - 2, i - 1, i == 2 ? slope2(0, 1, t1) : t0, t1)
    t0 = t1
  }
  bezier(n - 2, n - 1, t0, slope2(n - 2, n - 1, t0))
  return path
}

// One chart line, dashed when it must read apart from a solid one without its colour. A line
// holds 3:1 on its own, so it draws no casing under it.
private struct ChartLine: View {
  let values: [Double]
  let plot: ChartPlot
  let color: Color
  let lineWidth: CGFloat
  var dash: [CGFloat] = []

  var body: some View {
    let xs = plot.xPositions(values.count)
    let ys = values.map { plot.yOf($0) }
    monotonePath(xs: xs, ys: ys).stroke(
      color,
      style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round, dash: dash))
  }
}

// Axis rail: gridlines at both limits with their values in the left gutter, and at the midpoint
// from 64 points of plot height when it is a whole number. The top value is held half a line from
// the top, so a chart with less than a line between that and its bottom draws the gridlines alone,
// since the values would overlap or stand above the chart.
private struct ChartAxis: View {
  let plot: ChartPlot
  let palette: WidgetPalette

  var body: some View {
    let scale = plot.scale
    let showsMid = plot.bottom - plot.top >= ChartPlot.midMinHeight
    let marks = [scale.high] + (showsMid ? [scale.mid].compactMap { $0 } : []) + [scale.low]
    let labelled = plot.bottom >= plot.axisFontSize * 1.6
    ForEach(marks.indices, id: \.self) { i in
      let value = marks[i]
      let y = plot.yOf(value)
      Path { p in
        p.move(to: CGPoint(x: plot.left, y: y))
        p.addLine(to: CGPoint(x: plot.right, y: y))
      }
      .stroke(palette.border, lineWidth: 0.5)
      if labelled {
        Text(String(Int(value.rounded())))
          .measuredText("axis value")
          .widgetFont(size: plot.axisFontSize)
          .foregroundColor(palette.textSecondary)
          // Held half a line from the top, so the top label stays inside the chart.
          .position(x: (plot.left - 4) / 2, y: min(max(y, plot.axisFontSize * 0.6), plot.bottom))
      }
    }
  }
}

// One series on the scale the snapshot gives it: the axis rail, the line and a dot on today. No
// fill, since the scale does not start at zero. The system redacts the axis values, which are
// text, but not the line, so a private series draws the axis alone on a locked phone.
struct ScaledTrendChart: View {
  let values: [Double]
  let scale: ChartScale?
  let color: Color
  let palette: WidgetPalette
  var isPrivate = false
  @ScaledMetric(relativeTo: WidgetTheme.TypeStep.caption.style)
  private var axisScaled = WidgetTheme.TypeStep.caption.size
  private var axisFontSize: CGFloat { WidgetTheme.TypeStep.caption.capped(axisScaled) }
  @Environment(\.redactionReasons) private var redactionReasons

  var body: some View {
    GeometryReader { geo in
      if values.count >= 2, let scale {
        let plot = ChartPlot(size: geo.size, scale: scale, axisFontSize: axisFontSize)
        ChartAxis(plot: plot, palette: palette)
        if !(isPrivate && redactionReasons.contains(.privacy)) {
          ChartLine(values: values, plot: plot, color: color, lineWidth: 1.5)
            .widgetAccentable()
          if let last = values.last, let x = plot.xPositions(values.count).last {
            Circle()
              .fill(color)
              .frame(width: 5, height: 5)
              .position(x: x, y: plot.yOf(last))
              .widgetAccentable()
          }
        }
      }
    }
  }
}

// Shown before the app has ever written a snapshot (fresh install, before the first
// background write) so medium/large widgets aren't a blank coloured rectangle. The
// strings are hardcoded English like the metric-label fallbacks above; no snapshot
// means no localized `display` block to read.
struct EmptyWidgetView: View {
  let palette: WidgetPalette

  var body: some View {
    VStack(spacing: 4) {
      Image(systemName: "chart.line.uptrend.xyaxis")
        .widgetFont(.metric, weight: .semibold)
        .foregroundColor(palette.primary)
        .unspoken()
      Text("Open Veloq")
        .measuredText("empty title")
        .widgetProseFont(.value, weight: .semibold, shrinks: true)
        .foregroundColor(palette.textPrimary)
      Text("to see your training")
        .measuredText("empty subtitle")
        .widgetProseFont(.label, shrinks: true)
        .foregroundColor(palette.textSecondary)
        .multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .widgetPadding(WidgetTheme.Layout.padding)
  }
}

/**
 * When the numbers on a snapshot count as old.
 *
 * Past this the age line turns amber and names the time instead of counting up
 * from it, so a widget the app has not refreshed for a day cannot read as
 * current. The same limit is `SnapshotAge.STALE_AFTER_SECONDS` on Android.
 */
enum SnapshotAge {
  static let staleAfter: TimeInterval = 24 * 60 * 60

  /// Past the limit, strictly: a snapshot exactly a day old is not yet stale.
  static func isStale(since seconds: Double, now: Date) -> Bool {
    seconds > 0 && now.timeIntervalSince1970 - seconds > staleAfter
  }

  /// The instant the age line should be judged from: the sync the numbers came
  /// from where the snapshot names one, else when the snapshot was written. A
  /// snapshot with a label and no sync time has no instant, and stays unjudged.
  static func reference(_ snapshot: WidgetSnapshot?) -> Double? {
    guard let snapshot = snapshot, snapshot.display.demoLabel == nil else { return nil }
    if snapshot.display.dataAsOfLabel != nil {
      return snapshot.dataAsOf.flatMap { $0 > 0 ? $0 : nil }
    }
    return snapshot.generatedAt > 0 ? snapshot.generatedAt : nil
  }

  /// How far back the fresh age line counts: now under a minute, then whole
  /// minutes under an hour and whole hours after. It never counts seconds, and
  /// never says "0 minutes ago". The same rule is `SnapshotAge.span` on Android.
  enum Span: Equatable {
    case now
    case minutes(Int)
    case hours(Int)
  }

  /// The fresh age line's span. A snapshot from the future reads as just written.
  static func span(since seconds: Double, now: Date) -> Span {
    let minutes = Int(max(0, now.timeIntervalSince1970 - seconds) / 60)
    if minutes < 1 { return .now }
    if minutes < 60 { return .minutes(minutes) }
    return .hours(minutes / 60)
  }

  /// "now" or "5 min. ago" in the system's short relative phrasing, the
  /// wording `RelativeDateTimeFormatter.Style.SHORT` gives on Android.
  static func text(_ span: Span, locale: Locale) -> String {
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = locale
    formatter.unitsStyle = .short
    switch span {
    case .now:
      formatter.dateTimeStyle = .named
      return formatter.localizedString(from: DateComponents(second: 0))
    case .minutes(let count):
      return formatter.localizedString(from: DateComponents(minute: -count))
    case .hours(let count):
      return formatter.localizedString(from: DateComponents(hour: -count))
    }
  }

  /// The age line as it reads, and as it reads when stale, for the size rule to measure. The stale
  /// words are nil while the line is fresh.
  static func words(_ snapshot: WidgetSnapshot?, now: Date, locale: Locale)
    -> (age: String, stale: String?)
  {
    guard let snapshot else { return ("", nil) }
    if let demo = snapshot.display.demoLabel { return (demo, nil) }
    let label = snapshot.display.dataAsOfLabel
    let seconds = label != nil ? (snapshot.dataAsOf ?? 0) : snapshot.generatedAt
    guard seconds > 0 else { return (label ?? "", nil) }
    let prefix = label.map { $0 + " · " } ?? ""
    if isStale(since: seconds, now: now) {
      let date = Date(timeIntervalSince1970: seconds)
        .formatted(.dateTime.month(.abbreviated).day().hour().minute().locale(locale))
      return (prefix + date, prefix + date)
    }
    return (prefix + text(span(since: seconds, now: now), locale: locale), nil)
  }

  /// Every moment strictly between `start` and `end` at which the age line's
  /// words change: each minute of the first hour, each hour after, and the
  /// moment the snapshot turns stale. The timeline carries an entry at each,
  /// so the line moves on between reloads without counting seconds.
  static func changes(_ snapshot: WidgetSnapshot?, after start: Date, before end: Date) -> [Date] {
    guard let seconds = reference(snapshot) else { return [] }
    let minutes = (1..<60).map { seconds + Double($0) * 60 }
    let hours = (1...Int(staleAfter / 3600)).map { seconds + Double($0) * 3600 }
    return (minutes + hours + [seconds + staleAfter + 1])
      .map { Date(timeIntervalSince1970: $0) }
      .filter { $0 > start && $0 < end }
  }
}

private struct SnapshotNowKey: EnvironmentKey {
  static let defaultValue: Date? = nil
}

extension EnvironmentValues {
  /// The date of the timeline entry being drawn. WidgetKit draws an entry ahead
  /// of its date, so the age line is judged against this and not the clock.
  var snapshotNow: Date? {
    get { self[SnapshotNowKey.self] }
    set { self[SnapshotNowKey.self] = newValue }
  }
}

/**
 * How old the numbers on the widget are.
 *
 * The widget is stale exactly for the athlete whose app has not run, and the
 * numbers give no clue how old they are. The line says now, then minutes ago,
 * then hours ago, judged against the timeline entry being drawn, and the
 * timeline carries an entry at each change (`SnapshotAge.changes`), so the line
 * stays honest between refreshes without counting seconds. Past
 * `SnapshotAge.staleAfter` the line is amber and names the time.
 *
 * A snapshot the app wrote shows when it was written. A snapshot a background
 * refresh redrew from stored rows, because its pull did not land, carries the
 * words "as of the last sync" and the time of that sync, since the time of the
 * redraw would say the numbers are current. With no sync time known, the words
 * stand alone.
 *
 * A snapshot from before the field carries zero and shows nothing rather than
 * a date in 1970.
 */
struct SnapshotAgeLine: View {
  @Environment(\.snapshotNow) private var snapshotNow
  @Environment(\.locale) private var locale
  let snapshot: WidgetSnapshot?
  let palette: WidgetPalette
  /// The lines a long stale date may take before it is fitted: one, or two where the size rule
  /// gave the age two.
  var lines = 1

  private func when(_ seconds: Double) -> some View {
    let now = snapshotNow ?? Date()
    return Group {
      if SnapshotAge.isStale(since: seconds, now: now) {
        Text(
          Date(timeIntervalSince1970: seconds),
          format: .dateTime.month(.abbreviated).day().hour().minute()
        )
        .measuredText("age")
        .foregroundColor(palette.warning)
      } else {
        Text(verbatim: SnapshotAge.text(SnapshotAge.span(since: seconds, now: now), locale: locale))
          .measuredText("age")
      }
    }
  }

  var body: some View {
    if let demo = snapshot?.display.demoLabel {
      // The sample library is composed afresh for every write, so it has no age
      // to report and the line carries the words that say it is not the
      // athlete's own.
      Text(demo).measuredText("demo label").modifier(AgeLineStyle(palette: palette, lines: lines))
    } else if let label = snapshot?.display.dataAsOfLabel {
      if let seconds = snapshot?.dataAsOf, seconds > 0 {
        HStack(spacing: 0) {
          Text(label)
            .measuredText("age label")
          Text(verbatim: " · ")
            .measuredText("age separator")
          when(seconds)
        }
        .modifier(AgeLineStyle(palette: palette, lines: lines))
      } else {
        Text(label).measuredText("age label").modifier(AgeLineStyle(palette: palette, lines: lines))
      }
    } else if let seconds = snapshot?.generatedAt, seconds > 0 {
      when(seconds).modifier(AgeLineStyle(palette: palette, lines: lines))
    }
  }
}

/// A caption on one line, fitted to the column down to the floor: a stale date with a 12-hour
/// clock is wider than a small widget at the largest text sizes.
private struct AgeLineStyle: ViewModifier {
  let palette: WidgetPalette
  var lines = 1

  func body(content: Content) -> some View {
    content
      .widgetFont(.caption, shrinks: true)
      .foregroundColor(palette.textSecondary)
      .lineLimit(lines)
  }
}

// MARK: - Summary widget

extension WidgetPalette {
  /// The fill of a form zone's band on the large chart.
  func formFill(_ zone: String) -> Color {
    zoneFill(zone) ?? formTransition
  }
}

/// The dot beside a value that says which measure it is in that measure's colour, so the value
/// stays primary text. The value's own words say what it is, so the dot is not spoken.
struct KeyDot: View {
  let color: Color

  var body: some View {
    Circle().fill(color).frame(width: 6, height: 6)
      .unspoken()
  }
}

/// The in-app summary card at one size. Every height comes from `SummarySizeRule` for the box
/// the widget is drawn in: the headline with its name on a line of its own and its change beside
/// the number, the plots each drawn at exactly the height the rule gives them, and at Medium and
/// Large the list of rows beside them. The latest activity and its impact belong to the Last
/// activity widget and are not drawn here.
struct SummaryWidgetView: View {
  @Environment(\.snapshotNow) private var snapshotNow
  @Environment(\.locale) private var locale
  @ScaledMetric(relativeTo: WidgetTheme.TypeStep.caption.style) private var textProbe: CGFloat = 10
  let snapshot: WidgetSnapshot?
  let palette: WidgetPalette
  let size: SummarySize
  let placement: SummaryPlacement

  /// The reader's text size as a multiple of the default, held to the cap the figures follow.
  private var textScale: Double {
    min(Double(textProbe) / 10, Double(WidgetTheme.maxTextScale))
  }

  var body: some View {
    if let snapshot, !WidgetSnapshot.isEmpty(snapshot) {
      let content = SummaryWidgetModel.content(snapshot, placement: placement, size: size)
      GeometryReader { box in
        card(content, snapshot, box.size)
          .frame(width: box.size.width, height: box.size.height, alignment: .topLeading)
      }
      .widgetPadding(WidgetTheme.Layout.padding)
    } else {
      EmptyWidgetView(palette: palette)
    }
  }

  /// The box the size rule reads is the widget's own: the room inside the margin, and the margin.
  @ViewBuilder
  private func card(_ content: SummaryContent, _ snapshot: WidgetSnapshot, _ inner: CGSize)
    -> some View
  {
    let margin = Double(2 * WidgetTheme.Layout.padding)
    let age = SnapshotAge.words(snapshot, now: snapshotNow ?? Date(), locale: locale)
    let g = SummaryWidgetModel.geometry(
      content, width: Double(inner.width) + margin, height: Double(inner.height) + margin,
      fontScale: textScale, age: age.age, stale: age.stale)
    let parts = SummaryParts(
      content: content, snapshot: snapshot, palette: palette, geometry: g, scale: textScale)
    switch size {
    case .small: parts.square
    case .medium: parts.wide
    case .large: parts.large
    }
  }
}

/// The pieces of the Summary card for one box, drawn at the heights its geometry gives.
private struct SummaryParts {
  let content: SummaryContent
  let snapshot: WidgetSnapshot
  let palette: WidgetPalette
  let geometry: SummaryGeometry
  let scale: Double

  private var g: SummaryGeometry { geometry }
  private var gap: CGFloat { CGFloat(SummarySizeRule.gap) }
  private var formZone: String? { snapshot.metrics.form.zone }
  private func points(_ value: Double) -> CGFloat { CGFloat(value) }

  // MARK: sizes

  /// The square: name, number with its change, the plot, then the age.
  @ViewBuilder
  var square: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top, spacing: 8) {
        VStack(alignment: .leading, spacing: 0) {
          nameLine(withAge: g.ageUp, lines: g.ageLines)
          headline
        }
        if g.formBeside, let form = content.row("form") {
          Spacer(minLength: 0)
          FormBeside(row: form, palette: palette, formZone: formZone)
        }
      }
      if g.plot > 0 {
        heroPlot(height: g.plot).padding(.top, gap)
      }
      switch g.fatigue {
      case .plot:
        fatiguePlot(height: g.fatiguePlot).padding(.top, gap)
      case .row:
        fatigueNumber(height: 15 * scale).padding(.top, gap)
      default:
        EmptyView()
      }
      Spacer(minLength: 0)
      if !g.ageUp {
        HStack(alignment: .top, spacing: 8) {
          SnapshotAgeLine(snapshot: snapshot, palette: palette, lines: g.ageLines)
          if g.fatigue == .foot {
            Spacer(minLength: 0)
            fatigueNumber(height: 15 * scale)
          }
        }
        .padding(.top, gap)
      }
    }
  }

  /// The wide row: the headline and its plot on the left, the list on the right.
  @ViewBuilder
  var wide: some View {
    if g.plot == 0 && content.chart == .none {
      VStack(alignment: .leading, spacing: gap) {
        HStack(alignment: .top, spacing: 8) {
          VStack(alignment: .leading, spacing: 0) {
            nameLine(withAge: false, lines: 1)
            headline
          }
          Spacer(minLength: 0)
          actions
        }
        HStack(alignment: .top, spacing: points(g.gap == 0 ? 14 : g.gap)) {
          list(g.rows, width: points(g.left))
          list(g.rowsRight, width: points(g.left))
        }
        Spacer(minLength: 0)
      }
    } else {
      HStack(alignment: .top, spacing: points(g.gap)) {
        VStack(alignment: .leading, spacing: 0) {
          nameLine(withAge: false, lines: 1)
          headline
          if g.plot > 0 {
            heroPlot(height: g.plot).padding(.top, gap)
          }
          Spacer(minLength: 0)
        }
        .frame(width: points(g.left), alignment: .topLeading)
        VStack(alignment: .leading, spacing: 0) {
          if g.fatigue == .plot {
            fatiguePlot(height: g.fatiguePlot).padding(.bottom, gap)
          }
          list(g.rows, width: points(g.right))
          Spacer(minLength: 0)
          actions.frame(height: points(SummarySizeRule.actionsHeight))
        }
        .frame(width: points(g.right), alignment: .topLeading)
      }
    }
  }

  /// The large card: fitness's plot over fatigue's, and on the right the figures, form's row and
  /// six weeks of form over its zones, with the age and the record button along the bottom.
  @ViewBuilder
  var large: some View {
    VStack(alignment: .leading, spacing: gap) {
      if g.oneColumn {
        oneColumn
      } else {
        HStack(alignment: .top, spacing: points(g.gap)) {
          VStack(alignment: .leading, spacing: 0) {
            nameLine(withAge: false, lines: 1)
            headline
            if g.plot > 0 {
              heroPlot(height: g.plot).padding(.top, gap)
            }
            if g.fatigue == .plot {
              fatiguePlot(height: g.fatiguePlot).padding(.top, gap)
            } else {
              fatigueNumber(height: 15 * scale)
            }
            Spacer(minLength: 0)
          }
          .frame(width: points(g.left), alignment: .topLeading)
          VStack(alignment: .leading, spacing: 0) {
            list((0..<g.figures).map { "fig\($0)" }, width: points(g.right))
            formRow
            if g.formChart > 0, let zones = content.formZones {
              FormZoneChartView(chart: zones, palette: palette)
                .frame(height: points(g.formChart))
                .padding(.top, gap)
                .spoken("form chart", snapshot.display.chartLabels?.form)
              if let span = snapshot.display.chartSpans?.form, !span.isEmpty {
                Text(span)
                  .measuredText("chart span")
                  .widgetFont(.caption, shrinks: true)
                  .foregroundColor(palette.textSecondary)
                  .lineLimit(1)
                  .frame(maxWidth: .infinity, alignment: .trailing)
                  .frame(height: 14 * scale)
              }
            }
            Spacer(minLength: 0)
          }
          .frame(width: points(g.right), alignment: .topLeading)
        }
      }
      Spacer(minLength: 0)
      actions.frame(height: points(SummarySizeRule.actionsHeight))
    }
  }

  /// The one-column large layout, for a box under 300 wide. No iPhone or iPad gives the family
  /// one, so it is drawn plainly.
  @ViewBuilder
  private var oneColumn: some View {
    VStack(alignment: .leading, spacing: 0) {
      nameLine(withAge: false, lines: 1)
      headline
      if g.plot > 0 {
        heroPlot(height: g.plot).padding(.top, gap)
      }
      fatigueNumber(height: 15 * scale)
      list((0..<g.figures).map { "fig\($0)" }, width: nil)
      formRow
      if g.formChart > 0, let zones = content.formZones {
        FormZoneChartView(chart: zones, palette: palette)
          .frame(height: points(g.formChart))
          .spoken("form chart", snapshot.display.chartLabels?.form)
      }
    }
  }

  // MARK: headline

  /// The name on a line of its own, with the age beside it where the size rule moved it up.
  private func nameLine(withAge: Bool, lines: Int) -> some View {
    HStack(spacing: 8) {
      Text(content.heroName.uppercased())
        .measuredText("hero label")
        .widgetFont(.label, shrinks: true)
        .foregroundColor(palette.textSecondary)
        .lineLimit(1)
      if withAge {
        Spacer(minLength: 0)
        SnapshotAgeLine(snapshot: snapshot, palette: palette, lines: lines)
      }
    }
    .frame(height: 15 * scale, alignment: .leading)
  }

  /// The number at a fixed 32 points, with its change beside it in the snapshot's words, or under
  /// it where there is no room beside. No arrow: the change over the plot's days says which way.
  private var headline: some View {
    let hero = content.hero
    let isPrivate = SummaryWidgetModel.isPrivate(hero.id)
    return VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .center, spacing: 8) {
        Text(hero.value)
          .measuredText("hero value")
          .widgetFont(size: 32, weight: .bold)
          .foregroundColor(palette.textPrimary)
          .lineLimit(1)
          .privacySensitive(isPrivate)
          .widgetAccentable()
        if g.changeBeside, let change = content.change {
          VStack(alignment: .leading, spacing: 0) {
            Text(change.short)
              .measuredText("hero change")
              .widgetFont(.label, weight: .bold, shrinks: true)
              .foregroundColor(palette.textPrimary)
              .lineLimit(1)
              .privacySensitive(isPrivate)
            if g.period, let period = content.period {
              Text(period)
                .measuredText("hero period")
                .widgetFont(.caption, shrinks: true)
                .foregroundColor(palette.textSecondary)
                .lineLimit(1)
            }
          }
        }
      }
      .frame(height: points(g.numberLine), alignment: .leading)
      if !g.changeBeside, let change = content.change {
        Text(change.words)
          .measuredText("hero change")
          .widgetFont(.label, weight: .semibold, shrinks: true)
          .foregroundColor(palette.textPrimary)
          .lineLimit(1)
          .frame(height: 15 * scale, alignment: .leading)
          .privacySensitive(isPrivate)
      }
    }
    .spoken("hero", SummaryWidgetModel.heroSpoken(content), otherwise: .combine)
  }

  // MARK: plots

  /// The headline's plot at exactly its height. Where the snapshot carries no change, the days it
  /// spans are printed near it.
  @ViewBuilder
  private func heroPlot(height: Double) -> some View {
    let labels = snapshot.display.metricLabels
    switch content.chart {
    case .none:
      EmptyView()
    case .fitness:
      plotFrame(height) {
        ScaledTrendChart(
          values: content.chartLine, scale: content.chartScale, color: palette.chartFitness,
          palette: palette)
      }
      .spoken("chart", limits(labels.fitness) ?? snapshot.display.chartLabels?.fitness)
    case .hrv:
      plotFrame(height) {
        ScaledTrendChart(
          values: content.chartLine, scale: content.chartScale, color: palette.primary,
          palette: palette, isPrivate: true)
          .privacySensitive()
      }
      .spoken("chart", limits(labels.hrv) ?? snapshot.display.chartLabels?.hrv)
    case .form:
      if let zones = content.heroZones {
        plotFrame(height) { FormZoneChartView(chart: zones, palette: palette) }
          .spoken("chart", snapshot.display.chartLabels?.form)
      }
    }
  }

  private func limits(_ metric: String) -> String? {
    content.chartScale.map { SummaryWidgetModel.plotSpoken(metric, $0) }
  }

  private func plotFrame(_ height: Double, @ViewBuilder _ plot: () -> some View) -> some View {
    plot()
      .frame(height: points(height))
      .overlay(alignment: .topTrailing) {
        if let span = content.spanNearPlot, !span.isEmpty {
          Text(span)
            .measuredText("chart span")
            .widgetFont(.caption, shrinks: true)
            .foregroundColor(palette.textSecondary)
            .lineLimit(1)
        }
      }
  }

  /// Fatigue's plot, labelled with its name and number, on its own scale with both limits printed.
  @ViewBuilder
  private func fatiguePlot(height: Double) -> some View {
    if let fatigue = content.fatigue {
      VStack(alignment: .leading, spacing: 0) {
        fatigueNumber(height: 15 * scale)
        ScaledTrendChart(
          values: fatigue.line, scale: fatigue.scale, color: palette.chartFatigue, palette: palette
        )
        .frame(height: points(height))
        .spoken("fatigue chart", SummaryWidgetModel.plotSpoken(content.fatigueLabel, fatigue.scale))
      }
    }
  }

  /// Fatigue's name and number on one line.
  private func fatigueNumber(height: Double) -> some View {
    HStack(spacing: 4) {
      KeyDot(color: palette.fatigue)
      Text(content.fatigueLabel)
        .measuredText("fatigue label")
        .widgetFont(.caption, shrinks: true)
        .foregroundColor(palette.textSecondary)
        .lineLimit(1)
      Text(content.fatigueValue)
        .measuredText("fatigue value")
        .widgetFont(.label, weight: .semibold, shrinks: true)
        .foregroundColor(palette.textPrimary)
        .lineLimit(1)
    }
    .frame(height: points(height), alignment: .leading)
    .spoken("fatigue", "\(content.fatigueLabel) \(content.fatigueValue)", otherwise: .combine)
  }

  // MARK: list

  /// The rows by id in the order the rule gives them, at the height it gives a plain row.
  @ViewBuilder
  private func list(_ ids: [String], width: CGFloat?) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(ids.enumerated()), id: \.offset) { _, id in
        if let row = content.row(id) {
          SummaryListRow(
            row: row, palette: palette, formZone: formZone, big: g.bigRows,
            height: points(g.row), zonedHeight: 29 * scale)
        }
      }
    }
    .frame(width: width, alignment: .topLeading)
  }

  /// Form's row at the head of the large card's right column, which a form headline draws from
  /// its own reading.
  @ViewBuilder
  private var formRow: some View {
    let row =
      content.row("form")
      ?? SummaryRow(id: "form", entry: content.hero, caption: content.heroLine)
    if content.hero.id == "form" || content.row("form") != nil {
      SummaryListRow(
        row: row, palette: palette, formZone: formZone, big: g.bigRows,
        height: points(g.row), zonedHeight: 29 * scale)
    }
  }

  /// The age, with refresh, and the record button.
  private var actions: some View {
    HStack(spacing: 4) {
      SnapshotAgeRow(snapshot: snapshot, palette: palette, hasRoom: true, oneLine: true)
      if let record = content.record {
        Spacer(minLength: 0)
        SummaryRecordButton(url: record, label: snapshot.display.recordLabel)
      }
    }
  }
}

/// The record button at the end of the age row: the record glyph in the recording tone, opening
/// recording on the sport the link names.
private struct SummaryRecordButton: View {
  @Environment(\.colorScheme) private var colorScheme
  let url: URL
  let label: String?

  /// The glyph, drawn over the caption's line and inside the 44 point target.
  private let glyph: CGFloat = 16

  var body: some View {
    let tone = WidgetTheme.Record.accent(colorScheme)
    Link(destination: url) {
      ZStack {
        Circle().stroke(tone, lineWidth: 2)
        Circle().fill(tone).padding(4)
      }
      .frame(width: glyph, height: glyph)
      .widgetAccentable()
      .frame(minWidth: WidgetRefreshLink.target, minHeight: WidgetRefreshLink.target)
      .contentShape(Rectangle())
      .spoken("record button", label)
    }
    // The target stays 44 points tall while the row keeps the height of its caption, as the
    // refresh control's does.
    .padding(.vertical, -(WidgetRefreshLink.target - WidgetTheme.TypeScale.caption) / 2)
  }
}

/// One row of the list beside the plot: the measure's label and its value on a line, with its key
/// dot and its arrow, and form's zone in words under it. A translated label gives way before the
/// value does.
private struct SummaryListRow: View {
  let row: SummaryRow
  let palette: WidgetPalette
  let formZone: String?
  /// Rows draw their value at the value step rather than the label step.
  let big: Bool
  /// A plain row's height, and the height of a row with its zone under it.
  let height: CGFloat
  let zonedHeight: CGFloat

  var body: some View {
    let entry = row.entry
    let key = palette.keyColor(entry.colorKey, formZone: formZone)
    let caption = row.caption.flatMap { $0.isEmpty ? nil : $0 }
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        if let key {
          KeyDot(color: key)
        }
        Text(entry.label)
          .measuredText("metric label")
          .widgetFont(.caption, shrinks: true)
          .foregroundColor(palette.textSecondary)
          .lineLimit(1)
        Spacer(minLength: 4)
        Text(entry.value)
          .measuredText("metric value")
          .widgetFont(big ? .value : .label, weight: .semibold, shrinks: true)
          .foregroundColor(palette.textPrimary)
          .lineLimit(1)
          .privacySensitive(SummaryWidgetModel.isPrivate(entry.id))
        Image(systemName: trendSymbol(entry.trendDir, entry.verdict))
          .widgetFont(.caption, weight: .bold)
          .foregroundColor(trendColor(entry.verdict, palette))
          .unspoken()
          .privacySensitive(SummaryWidgetModel.isPrivate(entry.id))
      }
      .frame(height: height)
      // The caption is the form zone in words, which the metric's spoken label leaves out, so it
      // stays a text of its own.
      if let caption {
        Text(caption)
          .measuredText("metric caption")
          .widgetFont(.caption, weight: .semibold, shrinks: true)
          .foregroundColor(palette.textPrimary)
          .lineLimit(1)
          .frame(height: max(0, zonedHeight - height), alignment: .topLeading)
      }
    }
    .spoken("metric", entry.spoken, otherwise: .combine)
  }
}

/// Form and its zone at the right of the square's headline, where the box is wide enough.
private struct FormBeside: View {
  let row: SummaryRow
  let palette: WidgetPalette
  let formZone: String?

  var body: some View {
    let entry = row.entry
    VStack(alignment: .leading, spacing: 0) {
      Text(entry.label)
        .measuredText("metric label")
        .widgetFont(.label, shrinks: true)
        .foregroundColor(palette.textSecondary)
        .lineLimit(1)
      HStack(spacing: 3) {
        if let key = palette.keyColor(entry.colorKey, formZone: formZone) {
          KeyDot(color: key)
        }
        Text(entry.value)
          .measuredText("metric value")
          .widgetFont(.value, weight: .semibold, shrinks: true)
          .foregroundColor(palette.textPrimary)
          .lineLimit(1)
      }
      .frame(height: 24)
      if let caption = row.caption, !caption.isEmpty {
        Text(caption)
          .measuredText("metric caption")
          .widgetFont(.caption, weight: .semibold, shrinks: true)
          .foregroundColor(palette.textPrimary)
          .lineLimit(1)
      }
    }
    .spoken("metric", entry.spoken, otherwise: .combine)
  }
}

private extension FormZoneChart {
  func y(_ value: Double, height: CGFloat) -> CGFloat {
    CGFloat((max - value) / (max - min)) * height
  }
}

/// Form over six weeks against its five zone bands, each bound labelled in the left gutter. A
/// day with no value breaks the line.
///
/// A line marks each boundary between two bands in every mode. Drawn in one colour the bands
/// would all take one tint at one alpha, so there they alternate between two alphas instead.
private struct FormZoneChartView: View {
  @Environment(\.widgetRenderingMode) private var renderingMode
  let chart: FormZoneChart
  let palette: WidgetPalette
  @ScaledMetric(relativeTo: WidgetTheme.TypeStep.caption.style)
  private var axisScaled = WidgetTheme.TypeStep.caption.size
  private var axisFontSize: CGFloat { WidgetTheme.TypeStep.caption.capped(axisScaled) }

  /// The four values where one zone meets the next, low to high.
  private var bounds: [Double] { chart.bands.dropFirst().map(\.from) }

  /// The gutter the bound labels stand in, sized as the hero chart's axis gutter is.
  private var gutter: CGFloat {
    let chars = bounds.map { String(Int($0.rounded())).count }.max() ?? 0
    return CGFloat(chars) * (axisFontSize * 0.62) + 4
  }

  private func bandOpacity(_ index: Int) -> Double {
    guard renderingMode == .accented else { return WidgetTheme.Chart.bandOpacity }
    let alphas = WidgetTheme.Chart.bandAccentedOpacities
    return alphas[index % alphas.count]
  }

  var body: some View {
    GeometryReader { geo in
      let left = gutter
      let width = max(geo.size.width - left, 1)
      let height = geo.size.height
      ZStack(alignment: .topLeading) {
        ForEach(Array(chart.bands.enumerated()), id: \.element.zone) { index, band in
          Rectangle()
            .fill(palette.formFill(band.zone).opacity(bandOpacity(index)))
            .frame(
              width: width,
              height: chart.y(band.from, height: height) - chart.y(band.to, height: height)
            )
            .offset(x: left, y: chart.y(band.to, height: height))
        }
        boundaries(left: left, width: width, height: height)
          .stroke(palette.textSecondary, lineWidth: WidgetTheme.Chart.bandBoundary)
        line(left: left, width: width, height: height)
          .stroke(
            palette.textPrimary,
            style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
        ForEach(bounds.indices, id: \.self) { i in
          Text(String(Int(bounds[i].rounded())))
            .measuredText("zone bound")
            .widgetFont(size: axisFontSize)
            .foregroundColor(palette.textSecondary)
            .position(
              x: (left - 4) / 2,
              // Held half a line inside, so a bound near the floor or ceiling stays in the chart.
              y: min(
                max(chart.y(bounds[i], height: height), axisFontSize * 0.6),
                height - axisFontSize * 0.6))
        }
      }
    }
  }

  /// Every edge two bands share, which leaves out the chart's floor and ceiling.
  private func boundaries(left: CGFloat, width: CGFloat, height: CGFloat) -> Path {
    var path = Path()
    for bound in bounds {
      let y = chart.y(bound, height: height)
      path.move(to: CGPoint(x: left, y: y))
      path.addLine(to: CGPoint(x: left + width, y: y))
    }
    return path
  }

  private func line(left: CGFloat, width: CGFloat, height: CGFloat) -> Path {
    var path = Path()
    var open = false
    let last = max(chart.values.count - 1, 1)
    for (i, value) in chart.values.enumerated() {
      guard let value else {
        open = false
        continue
      }
      let point = CGPoint(
        x: left + width * CGFloat(i) / CGFloat(last), y: chart.y(value, height: height))
      if open {
        path.addLine(to: point)
      } else {
        path.move(to: point)
        open = true
      }
    }
    return path
  }
}
