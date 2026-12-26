import Foundation

// What the Summary widget draws, decided from the snapshot alone. It imports no UI framework, so
// the choices are plain values: which card a placement shows, which entries each size lists,
// which chart the hero draws.
//
// The card is the in-app summary card the snapshot carries. A placement may choose a hero among
// the card's own heroes, a sparkline setting and a supporting row among the metrics the snapshot
// carries; anything it leaves unset follows the card.

/// A tap anywhere on the widget opens the Fitness tab.
enum SummaryDeepLink {
  static let fitness = URL(string: "veloq://fitness")!
}

enum SummarySize {
  case small
  case medium
  case large
}

/// What one placed widget was configured with. Every field unset follows the app's card, so a
/// widget placed before the picker existed, and one whose picker was dismissed, keeps the card.
struct SummaryPlacement: Equatable {
  /// A hero id from the card's list, or nil to follow the card.
  var hero: String?
  /// True shows the hero's chart, false hides it, nil follows the card.
  var sparkline: Bool?
  /// Metric ids in order, at most four. Empty follows the card.
  var supporting: [String]
  /// True gives fatigue a plot of its own where it fits, false never, nil follows the card.
  var fatigueLine: Bool?

  init(
    hero: String? = nil, sparkline: Bool? = nil, supporting: [String] = [], fatigueLine: Bool? = nil
  ) {
    self.hero = hero
    self.sparkline = sparkline
    self.supporting = supporting
    self.fatigueLine = fatigueLine
  }

  static let followCard = SummaryPlacement()
}

/// What the hero's trend image draws.
enum SummaryChartKind: Equatable {
  case none
  /// Fitness alone.
  case fitness
  /// HRV alone.
  case hrv
  /// Form over its zones, the plot a form headline draws.
  case form
}

/// The limits a plot is drawn between, in the series' unit. `mid` is the midpoint where it is a
/// whole number, and nil where it is not.
struct ChartScale: Equatable {
  let low: Double
  let high: Double
  let mid: Double?
}

/// One form zone of the large chart: where it starts and ends in the chart's unit.
struct FormBand: Equatable {
  let zone: String
  let from: Double
  let to: Double
}

/// Six weeks of form over its five zones. The bands run from the chart's floor to its ceiling,
/// which hold every value and every zone, so a run of days inside one zone still shows the rest.
struct FormZoneChart: Equatable {
  let values: [Double?]
  let bands: [FormBand]
  let min: Double
  let max: Double
}

/// The words drawn over the form chart: its name, the zone the latest day sits in, and the days
/// it spans.
struct FormChartCaption: Equatable {
  let title: String
  let zone: String?
  let span: String?
}

/// One entry of the supporting row or of the hero's line, with the words drawn under its value.
struct SummarySupporting {
  let entry: WidgetSummaryEntry
  /// The form zone under the Form entry's value, which its colour alone would carry; nil on
  /// every other entry.
  let caption: String?
}

/// The change over the plot's days, as the snapshot words it.
struct SummaryChange: Equatable {
  /// "+6", beside the number.
  let short: String
  /// "+6 in 30 days", the change with its period on one line.
  let words: String
  /// The change as a screen reader says it.
  let spoken: String?
}

/// Fatigue's own plot: its line, on its own scale over the same days as fitness's.
struct SummaryFatiguePlot {
  let line: [Double]
  let scale: ChartScale
}

/// One row of the list the medium and large sizes draw beside the plot: its id as the size rule
/// names it ("fatigue", "form", "fitness" or "fig0" to "fig3"), the entry, and for form the zone
/// in words under its value.
struct SummaryRow {
  let id: String
  let entry: WidgetSummaryEntry
  let caption: String?
}

struct SummaryContent {
  let hero: WidgetSummaryEntry
  /// The name on the line of its own over the number: the hero's label, and for form the zone it
  /// sits in.
  let heroName: String
  /// The line under the hero's value: the form zone where the hero is form, nil otherwise.
  let heroLine: String?
  /// The change over the plot's days in the snapshot's words. Nil on a snapshot with none, which
  /// draws no change and no arrow, and prints the span near the plot instead.
  let change: SummaryChange?
  /// The period's name under the short change, "30 days". Nil with no change.
  let period: String?
  /// The days the plot spans, printed near it where the snapshot carries no change.
  let spanNearPlot: String?
  let chart: SummaryChartKind
  /// The days the hero's chart draws, oldest first. Empty with no chart or a form chart.
  let chartLine: [Double]
  /// The limits the chart's one series is drawn between. Nil with no chart.
  let chartScale: ChartScale?
  /// The hero's chart over form's zones, for a form headline.
  let heroZones: FormZoneChart?
  /// Whether fatigue gets a plot of its own where the box has room: the placement's choice, else
  /// the card's.
  let fatigueLine: Bool
  /// Fatigue's plot, present whether or not the setting asks for it: the large size draws it
  /// from 300 tall either way. Nil with under two days.
  let fatigue: SummaryFatiguePlot?
  let fatigueLabel: String
  let fatigueValue: String
  let formLabel: String
  /// Empty on Small, up to four otherwise.
  let supporting: [SummarySupporting]
  /// The list beside the plot: the rows the hero leaves to it, then the chosen figures.
  let rows: [SummaryRow]
  /// Large only, and only with two measured days and the four zone bounds.
  let formZones: FormZoneChart?
  /// Present with `formZones`.
  let formCaption: FormChartCaption?
  /// Where the record button goes: the last sport recorded, else the picker. Nil on Small, whose
  /// one tap is the whole widget and whose value has no room beside it.
  let record: URL?

  /// The row the size rule names by id.
  func row(_ id: String) -> SummaryRow? {
    rows.first { $0.id == id }
  }
}

enum SummaryWidgetModel {
  static let supportingMax = 4

  /// The metrics every snapshot carries a reading for, whatever its card or metric list holds.
  static let headlineIds = ["form", "fitness", "fatigue", "hrv", "rhr"]

  /// Whether a metric's readings are private, so the system hides them on a locked phone when the
  /// person has chosen to. The body measures are private; training load and the week are not.
  static func isPrivate(_ id: String) -> Bool {
    ["hrv", "rhr", "weight"].contains(id)
  }

  private static let formZoneOrder = ["highRisk", "optimal", "greyZone", "fresh", "transition"]

  static func content(
    _ snapshot: WidgetSnapshot, placement: SummaryPlacement, size: SummarySize
  ) -> SummaryContent {
    let card = snapshot.summaryCard ?? fallbackCard(snapshot)
    // A hero the card no longer offers, or one a snapshot before the list cannot vouch for,
    // follows the card.
    let offered = snapshot.summaryHeroes ?? []
    let hero =
      placement.hero
      .flatMap { offered.contains($0) && $0 != card.hero.id ? entry(snapshot, card, $0) : nil }
      ?? card.hero

    let supporting: [WidgetSummaryEntry]
    if size == .small {
      supporting = []
    } else if placement.supporting.isEmpty {
      // A different hero takes its place in the card's row, so the card's own hero is not lost.
      supporting = Array(
        ([card.hero] + card.entries).filter { $0.id != hero.id }.prefix(supportingMax))
    } else {
      var seen = Set<String>()
      supporting = Array(
        placement.supporting.filter { seen.insert($0).inserted }
          .compactMap { entry(snapshot, card, $0) }.prefix(supportingMax))
    }

    let period = snapshot.summaryPeriod
    let shows = placement.sparkline ?? (card.sparkline != "none")
    let zones = size == .large ? formZones(snapshot) : nil
    let heroZones = hero.id == "form" ? periodZones(snapshot, period) : nil
    let chart = shows ? chartKind(snapshot, hero, period, heroZones: heroZones) : .none
    let line = chartLine(snapshot, chart, period)
    let heroPlot = plot(snapshot, hero.id)?.at(period)
    let change = heroPlot?.change.map {
      SummaryChange(short: $0.short, words: $0.words ?? $0.short, spoken: $0.spoken)
    }
    let span = periodSpan(snapshot, hero.id, period)
    let labels = snapshot.display.metricLabels
    let formWords = snapshot.display.formZone.flatMap { $0.isEmpty ? nil : $0 }

    // The list's rows: what the headline leaves of training load, with form's zone in words, then
    // the chosen figures the list does not already lead with.
    // The large size draws fatigue and form's own rows whatever the headline, so those are its
    // lead; fitness under a form headline is a chosen figure there like any other.
    let lead = size == .large ? ["fatigue", "form"] : leadIds(hero.id)
    let figures = supporting.filter { !lead.contains($0.id) && $0.id != hero.id }
    var rows: [SummaryRow] = []
    if size != .small {
      for id in lead {
        if let e = entry(snapshot, card, id) {
          rows.append(SummaryRow(id: id, entry: e, caption: id == "form" ? formWords : nil))
        }
      }
      for (i, e) in figures.enumerated() {
        rows.append(SummaryRow(id: "fig\(i)", entry: e, caption: nil))
      }
    }

    let heroName: String
    if hero.id == "form", let words = formWords {
      heroName = "\(hero.label) · \(words)"
    } else {
      heroName = hero.label
    }
    return SummaryContent(
      hero: hero,
      heroName: heroName,
      heroLine: hero.id == "form" ? snapshot.display.formZone : nil,
      change: change,
      period: change == nil ? nil : span,
      spanNearPlot: change == nil && chart != .none ? span : nil,
      chart: chart,
      chartLine: line,
      chartScale: chartScale(snapshot, chart, line, period),
      heroZones: chart == .form ? heroZones : nil,
      fatigueLine: placement.fatigueLine ?? card.fatigueLine ?? false,
      fatigue: fatiguePlot(snapshot, period),
      fatigueLabel: labels.fatigue,
      fatigueValue: metricEntry(snapshot, "fatigue").value,
      formLabel: labels.form,
      supporting: supporting.map { supportingEntry(snapshot, $0) },
      rows: rows,
      formZones: zones,
      formCaption: zones == nil ? nil : formCaption(snapshot),
      record: size == .small ? nil : RecordDeepLink.url(for: snapshot))
  }

  /// The list's leading rows: fatigue and form with its zone unless the headline is one of them,
  /// where a form headline leads with fitness and fatigue and an HRV headline with nothing.
  static func leadIds(_ hero: String) -> [String] {
    switch hero {
    case "form": return ["fitness", "fatigue"]
    case "hrv": return []
    default: return ["fatigue", "form"]
    }
  }

  private static func plot(_ snapshot: WidgetSnapshot, _ id: String) -> WidgetPlot? {
    switch id {
    case "fitness": return snapshot.plots?.fitness
    case "form": return snapshot.plots?.form
    case "hrv": return snapshot.plots?.hrv
    default: return nil
    }
  }

  /// What the window over the period covers, in the engine's words: the period's long name where
  /// the library covers it, else the days held. A snapshot that names no period, or whose plot
  /// carries no windows, uses the days its chart spans.
  private static func periodSpan(_ snapshot: WidgetSnapshot, _ hero: String, _ period: String?)
    -> String?
  {
    if period != nil, let drawn = plot(snapshot, hero), drawn.periods?.isEmpty == false {
      return drawn.at(period).span
    }
    let spans = snapshot.display.chartSpans
    return hero == "hrv" ? spans?.hrv : spans?.fitness
  }

  /// Fatigue's plot, on its own scale over the same days as fitness's.
  private static func fatiguePlot(_ snapshot: WidgetSnapshot, _ period: String?)
    -> SummaryFatiguePlot?
  {
    let drawn = snapshot.plots?.fatigue?.at(period)
    let fromPlot = (drawn?.line.count ?? 0) >= 2
    let line = fromPlot ? (drawn?.line ?? []) : (snapshot.sparklines.fatigue ?? [])
    guard line.count >= 2 else { return nil }
    guard let limits = (fromPlot ? drawn?.scale : nil) ?? scale(line, fitnessMinSpan) else {
      return nil
    }
    return SummaryFatiguePlot(line: line, scale: limits)
  }

  /// An entry with the form zone under its value where it is Form, which its colour alone would
  /// carry.
  private static func supportingEntry(_ snapshot: WidgetSnapshot, _ entry: WidgetSummaryEntry)
    -> SummarySupporting
  {
    SummarySupporting(entry: entry, caption: entry.id == "form" ? snapshot.display.formZone : nil)
  }

  /// The form chart's name, today's zone and its span.
  static func formCaption(_ snapshot: WidgetSnapshot) -> FormChartCaption {
    let zone = snapshot.display.formZone.flatMap { $0.isEmpty ? nil : $0 }
    return FormChartCaption(
      title: snapshot.display.metricLabels.form, zone: zone, span: snapshot.display.chartSpans?.form)
  }

  /// A chart the snapshot holds a series for. HRV has its own, a form headline draws form over its
  /// zones, and every other hero shows fitness alone.
  private static func chartKind(
    _ snapshot: WidgetSnapshot, _ hero: WidgetSummaryEntry, _ period: String?,
    heroZones: FormZoneChart?
  ) -> SummaryChartKind {
    // The week's time has no plot of its own.
    if hero.id == "weekHours" { return .none }
    if hero.id == "hrv" {
      return hrvLine(snapshot, period).count >= 2 ? .hrv : .none
    }
    if hero.id == "form", heroZones != nil { return .form }
    return fitnessLine(snapshot, period).count >= 2 ? .fitness : .none
  }

  private static func fitnessLine(_ snapshot: WidgetSnapshot, _ period: String?) -> [Double] {
    let drawn = snapshot.plots?.fitness?.at(period).line ?? []
    return drawn.count >= 2 ? drawn : snapshot.sparklines.fitness
  }

  private static func hrvLine(_ snapshot: WidgetSnapshot, _ period: String?) -> [Double] {
    let drawn = snapshot.plots?.hrv?.at(period).line ?? []
    return drawn.count >= 2 ? drawn : snapshot.sparklines.hrv
  }

  private static func chartLine(
    _ snapshot: WidgetSnapshot, _ kind: SummaryChartKind, _ period: String?
  ) -> [Double] {
    switch kind {
    case .fitness: return fitnessLine(snapshot, period)
    case .hrv: return hrvLine(snapshot, period)
    case .none, .form: return []
    }
  }

  /// The least span of a plot's scale, in the series' unit.
  private static let fitnessMinSpan = 10.0
  private static let hrvMinSpan = 20.0

  /// The scale the chart's one series is drawn on: the snapshot's own where the plot it came from
  /// is the one drawn, else one worked out from that series alone.
  static func chartScale(
    _ snapshot: WidgetSnapshot, _ kind: SummaryChartKind, _ line: [Double], _ period: String?
  ) -> ChartScale? {
    switch kind {
    case .none, .form:
      return nil
    case .fitness:
      let drawn = snapshot.plots?.fitness?.at(period)
      return (drawn?.line == line ? drawn?.scale : nil) ?? scale(line, fitnessMinSpan)
    case .hrv:
      let drawn = snapshot.plots?.hrv?.at(period)
      return (drawn?.line == line ? drawn?.scale : nil) ?? scale(line, hrvMinSpan)
    }
  }

  /// Form over its zones for the period's days, from the plot's own values where it carries them.
  private static func periodZones(_ snapshot: WidgetSnapshot, _ period: String?) -> FormZoneChart? {
    let values = snapshot.plots?.form?.at(period).values ?? []
    if period != nil, values.count >= 2 { return formZones(snapshot, given: values) }
    return formZones(snapshot, days: 30)
  }

  /// The lowest and highest value rounded outward to whole numbers, widened to `minSpan` with any
  /// odd point on top, and never below zero. The midpoint is named only when it is whole.
  static func scale(_ values: [Double], _ minSpan: Double) -> ChartScale? {
    guard let lowest = values.min(), let highest = values.max() else { return nil }
    var low = lowest.rounded(.down)
    var high = highest.rounded(.up)
    if high - low < minSpan {
      let spare = minSpan - (high - low)
      let below = (spare / 2).rounded(.down)
      low -= below
      high += spare - below
    }
    if low < 0 {
      high -= low
      low = 0
    }
    let mid = (low + high) / 2
    return ChartScale(low: low, high: high, mid: mid == mid.rounded() ? mid : nil)
  }

  /// A snapshot with no card (disabled in the app, or written before it) still has form and four
  /// metrics.
  private static func fallbackCard(_ snapshot: WidgetSnapshot) -> WidgetSummaryCard {
    WidgetSummaryCard(
      hero: metricEntry(snapshot, "form"),
      entries: ["fitness", "fatigue", "hrv", "rhr"].map { metricEntry(snapshot, $0) },
      sparkline: "fitnessForm")
  }

  /// One metric by id: the snapshot's list of every summary metric first, then what the card
  /// already holds, then the headline metrics every snapshot carries.
  private static func entry(_ snapshot: WidgetSnapshot, _ card: WidgetSummaryCard, _ id: String)
    -> WidgetSummaryEntry?
  {
    if let found = snapshot.summaryMetrics?.first(where: { $0.id == id }) { return found }
    if let found = ([card.hero] + card.entries).first(where: { $0.id == id }) { return found }
    return headlineIds.contains(id) ? metricEntry(snapshot, id) : nil
  }

  private static func metricEntry(_ snapshot: WidgetSnapshot, _ id: String) -> WidgetSummaryEntry {
    let m: SnapshotMetric
    let label: String
    let colorKey: String
    let labels = snapshot.display.metricLabels
    switch id {
    case "form":
      (m, label, colorKey) = (snapshot.metrics.form, labels.form, "formZone")
    case "fitness":
      (m, label, colorKey) = (snapshot.metrics.fitness, labels.fitness, "blue")
    case "fatigue":
      (m, label, colorKey) = (snapshot.metrics.fatigue, labels.fatigue, "fatigue")
    case "hrv":
      (m, label, colorKey) = (snapshot.metrics.hrv, labels.hrv, "default")
    default:
      (m, label, colorKey) = (snapshot.metrics.rhr, labels.rhr, "default")
    }
    return WidgetSummaryEntry(
      id: id, label: label, value: m.text ?? String(Int(m.value.rounded())),
      trendDir: m.trendDir, verdict: m.verdict, colorKey: colorKey, spoken: m.spoken)
  }

  /// The large chart, absent without two measured days or without the four zone bounds.
  static func formZones(
    _ snapshot: WidgetSnapshot, days: Int? = nil, given: [Double?]? = nil
  ) -> FormZoneChart? {
    guard let history = snapshot.formHistory else { return nil }
    let values = given ?? (days.map { Array(history.values.suffix($0)) } ?? history.values)
    let measured = values.compactMap { $0 }
    guard measured.count >= 2, history.zoneBounds.count == formZoneOrder.count - 1,
      let lowest = measured.min(), let highest = measured.max(),
      let firstBound = history.zoneBounds.first, let lastBound = history.zoneBounds.last
    else { return nil }

    let bounds = history.zoneBounds
    let low = Swift.min(lowest, firstBound)
    let high = Swift.max(highest, lastBound)
    let pad = Swift.max((high - low) * 0.08, 2)
    let floor = low - pad
    let ceiling = high + pad

    let edges = [floor] + bounds + [ceiling]
    return FormZoneChart(
      values: values,
      bands: formZoneOrder.enumerated().map { i, zone in
        FormBand(zone: zone, from: edges[i], to: edges[i + 1])
      },
      min: floor, max: ceiling)
  }
}

// MARK: - plots

/// A plot over one period: its days of the line, its limits and its change.
struct SummaryPlot {
  let line: [Double]
  let values: [Double?]
  let scale: ChartScale?
  let change: WidgetPlotChange?
  /// What the window covers, in the engine's words. Nil where the snapshot carries none.
  let span: String?
}

extension WidgetPlot {
  /// The plot over `period`, or the month where the period is absent or unknown. A snapshot that
  /// carries every period holds a year of the line once and each period's days, limits and
  /// change, so a period is the tail of the line it names; an older one carries the month alone.
  func at(_ period: String?) -> SummaryPlot {
    let window = periods?[period ?? ""] ?? periods?["1m"]
    let all = line ?? []
    let days = max(0, window?.days ?? all.count)
    let source = window.map { ($0.scale, $0.change) } ?? (scale, change)
    return SummaryPlot(
      line: Array(all.suffix(days)),
      values: Array((values ?? []).suffix(days)),
      scale: source.0.map { ChartScale(low: $0.low, high: $0.high, mid: $0.mid) },
      change: source.1,
      span: window?.span)
  }
}

// MARK: - the size rule

/// The words the size rule measures, so each box is sized from what it prints.
struct SummaryWords: Equatable {
  var value: String
  /// The short change, "+6", or nil where none is drawn.
  var change: String? = nil
  /// The period under the short change, "30 days".
  var period: String? = nil
  var name: String
  /// The age line when fresh.
  var age = ""
  /// The age line when stale, which may take two lines.
  var stale: String? = nil
  var fatigueName = ""
  var fatigueValue = ""
  var formName = ""
  var formZone = ""
}

/// What a placement asks of the size rule beyond its box.
struct SummaryAsk: Equatable {
  /// The reader's text size as a multiple of the default, held to the widgets' cap.
  var fontScale = 1.0
  /// The headline's id: a form or HRV headline changes which rows the list leads with.
  var hero = "fitness"
  /// The card hides the plot, so the layouts with no plot are drawn.
  var chartHidden = false
  /// Fatigue's own plot on the square and wide sizes, where it fits.
  var fatiguePlot = false
  /// The chosen figures the list may hold.
  var figures = 2
  /// Draws with the iPhone's 16 point margins and 36 point actions, else the Android box's 8.
  var ios = true
}

/// How fatigue is drawn: not at all, as a number, as its own plot, a row over the age, or beside it.
enum FatigueShown: Equatable {
  case none
  case number
  case plot
  case row
  case foot
}

enum SummaryLayout: Equatable {
  case short
  case square
  case wide
  case large
}

/// Every height and choice a box draws with, in points, from the box, the text scale and the words
/// alone. Each plot's image is drawn at exactly its height, and the room left over stays blank.
struct SummaryGeometry: Equatable {
  var layout: SummaryLayout
  /// The headline's plot, 0 where none is drawn.
  var plot = 0.0
  var plotWidth = 0.0
  var fatigue = FatigueShown.none
  var fatiguePlot = 0.0
  var fatiguePlotWidth = 0.0
  /// The form chart on the large size, 0 where none is drawn.
  var formChart = 0.0
  var formChartWidth = 0.0
  /// The list's rows in order: "fatigue", "form", "fitness" or "fig0" to "fig3".
  var rows: [String] = []
  /// On the wide size with no plot, the rows of the list's second column.
  var rowsRight: [String] = []
  /// A plain row's height; a zoned row takes two lines.
  var row = 0.0
  /// Rows draw their values at 18 rather than 11.
  var bigRows = false
  /// The chosen figures drawn, on the large size.
  var figures = 0
  /// The one-column large size's cells across, which no iPhone or iPad box reaches.
  var across = 0
  var oneColumn = false
  /// The short change beside the number, else the full words under it.
  var changeBeside = true
  /// The period under the short change.
  var period = true
  /// The number's line, which tightens where nothing two-line stands beside it.
  var numberLine = SummarySizeRule.numberLine
  /// The age on the name's line.
  var ageUp = false
  var ageLines = 1
  /// Form with its zone beside the headline on the square.
  var formBeside = false
  /// The age, refresh and record.
  var actions = false
  /// The two columns' widths and the gap between them, on the wide and large sizes.
  var left = 0.0
  var right = 0.0
  var gap = 0.0
}

/// The size rule the Summary widget draws by. It is the one function behind every height, and it
/// agrees with the Android widget's on the boxes the two share.
enum SummarySizeRule {
  static let minPlot = 40.0
  static let minFatiguePlot = 32.0
  static let gap = 4.0
  static let actionsHeight = 40.0
  static let buttonHeight = 48.0

  /// The number's line holds a two-line change beside it. Digits have no descenders, so with
  /// nothing two-line beside it the line tightens to the number's own height.
  static let numberLine = 44.0
  static let numberLineTight = 38.0

  /// The width from which a box is wide, the width and height from which it is large, and the
  /// height under which it is one row.
  static let wideFrom = 300.0
  static let largeFrom = 200.0
  static let shortBelow = 100.0

  /// The form chart's floor on the large size, which grows with text up to 1.3.
  static func formChartMin(_ scale: Double) -> Double {
    (48 * min(scale, 1.3)).rounded()
  }

  static func layout(_ width: Double, _ height: Double) -> SummaryLayout {
    if height < shortBelow { return .short }
    if width >= largeFrom && height >= largeFrom { return .large }
    if width >= wideFrom { return .wide }
    return .square
  }

  private struct Lines {
    let name: Double
    let caption: Double
    let row: Double
    let zoned: Double
    let cell: Double

    init(_ s: Double) {
      name = 15 * s
      caption = 14 * s
      row = 15 * s
      zoned = 29 * s
      cell = 29 * s
    }
  }

  /// The width `text` takes at `px`, from the face's advance widths in em rather than a measured
  /// font, so the rule runs anywhere and gives the same answer on every device.
  static func textWidth(_ text: String?, _ px: Double, bold: Bool = false) -> Double {
    guard let text else { return 0 }
    var em = 0.0
    for scalar in text.unicodeScalars {
      let c = scalar.value
      if c >= 0x2e80 {
        em += 1
      } else if c >= 0x30 && c <= 0x39 {
        em += bold ? 0.6 : 0.57
      } else if c == 0x20 || c == 0xa0 {
        em += 0.26
      } else if c >= 0x41 && c <= 0x5a {
        em += 0.66
      } else if ".,:;·|il()".unicodeScalars.contains(scalar) {
        em += 0.28
      } else {
        em += bold ? 0.56 : 0.52
      }
    }
    return em * px
  }

  /// The layout and every height a box draws with.
  static func geometry(
    _ width: Double, _ height: Double, _ ask: SummaryAsk, _ words: SummaryWords
  ) -> SummaryGeometry {
    switch layout(width, height) {
    case .short: return short(width, height)
    case .square: return square(width, height, ask, words)
    case .wide: return wide(width, height, ask)
    case .large: return large(width, height, ask, words)
    }
  }

  /// One row: the headline and its change, refresh from 200 wide and a small plot from 300.
  private static func short(_ w: Double, _ h: Double) -> SummaryGeometry {
    let inner = h - 8
    let plotWidth = w >= 300 ? w - 32 - 48 - 8 - 92 - 8 : 0
    var g = SummaryGeometry(layout: .short)
    g.plot = plotWidth > 0 ? min(inner - 6, 60).rounded() : 0
    g.plotWidth = plotWidth.rounded()
    g.numberLine = h >= 68 ? numberLine : (inner - 16).rounded()
    g.actions = w >= 200
    return g
  }

  private struct SquareState {
    var ageLines: Int
    var beside: Bool
    var period: Bool
    var ageUp: Bool
  }

  /// Under 300 wide and under 200 tall, or under 200 wide. Before the plot goes under `minPlot`,
  /// lines give way in a fixed order: a stale age falls to one line, the change joins the number's
  /// line, the age joins the name's line where it fits there, then the period caption goes. Lines
  /// give way only when that saves the plot.
  private static func square(
    _ w: Double, _ h: Double, _ ask: SummaryAsk, _ t: SummaryWords
  ) -> SummaryGeometry {
    let s = ask.fontScale
    let l = Lines(s)
    let pv = ask.ios ? 16.0 : 8.0
    let iw = w - 32
    let ih = h - 2 * pv
    let none = ask.chartHidden
    let btn = w >= 200
    let tall = h >= 148
    let act = btn && tall ? (ask.ios ? 36.0 : actionsHeight) : 0.0
    let dig = t.value.count > 2 ? 20.0 : 0.0
    let form = !none && w >= 182 + dig && s < 1.2 && ask.hero != "form" && (!btn || tall)
    let lw =
      form
      ? iw - 14 - max(textWidth(t.formName, 11 * s) + 10, textWidth(t.formZone, 10 * s)) : iw
    let numW = textWidth(t.value, 32, bold: true)
    func fits(_ period: Bool) -> Bool {
      guard let change = t.change else { return false }
      let pair = max(
        textWidth(change, 11 * s, bold: true), period ? textWidth(t.period, 10 * s) : 0)
      return numW + 8 + pair <= lw
    }
    let nameW = textWidth(t.name, 11 * s) + 10
    let age = t.stale ?? t.age
    let ageLong = t.stale != nil && textWidth(t.stale, 10 * s) > iw ? 2 : 1
    let formH = form ? l.name + 24 + 12.3 * s + 2 : 0
    let blockH = none && ask.hero != "form" ? l.name + 24 + 12.3 * s + gap : 0

    func lineHeight(_ st: SquareState) -> Double {
      let pair = st.period ? 28.7 * s : 15 * s
      guard st.beside else { return numberLineTight }
      return max(st.period ? numberLine : numberLineTight, pair)
    }
    func plotHeight(_ st: SquareState) -> Double {
      let head = max(
        l.name + lineHeight(st) + (st.beside || t.change == nil ? 0 : l.row), formH)
      let foot = act > 0 ? act : (st.ageUp ? 0 : Double(st.ageLines) * l.caption + gap)
      return ih - head - gap - foot - blockH
    }

    let first = SquareState(ageLines: ageLong, beside: fits(true), period: true, ageUp: false)
    var st = first
    // The two-row box under 148 tall keeps its own head, with refresh beside it.
    let keepsHead = none || (btn && !tall)
    func changed(_ edit: (inout SquareState) -> Void) -> SquareState {
      var next = st
      edit(&next)
      return next
    }
    func step(_ ok: Bool, _ next: SquareState) {
      if plotHeight(st) >= minPlot || keepsHead || !ok { return }
      st = next
    }
    step(st.ageLines == 2, changed { $0.ageLines = 1 })
    step(!st.beside && fits(true), changed { $0.beside = true })
    step(act == 0 && nameW + 8 + textWidth(age, 10 * s) <= iw, changed { $0.ageUp = true })
    step(
      fits(false) && (st.period || !st.beside),
      changed {
        $0.beside = true
        $0.period = false
      })
    if plotHeight(st) < minPlot { st = first }

    var p: Double
    if none {
      p = 0
    } else if btn && !tall {
      p = ih - 62 * max(1, s * 0.95) - 4
    } else {
      p = plotHeight(st)
    }
    if p < minPlot { p = 0 }
    var fatigue = FatigueShown.none
    var f = 0.0
    if ask.fatiguePlot && p > 0 && !(btn && !tall) {
      let free = p - minPlot - gap - l.row
      if free >= minFatiguePlot {
        f = max(minFatiguePlot, (free * 0.45).rounded())
        p -= gap + l.row + f
        fatigue = .plot
      } else if act == 0 && !st.ageUp
        && textWidth(age, 10 * s) + 12 + textWidth(t.fatigueName + " " + t.fatigueValue, 11 * s)
          + 10 <= iw
      {
        fatigue = .foot
      } else if p - l.row - gap >= minPlot {
        p -= l.row + gap
        fatigue = .row
      }
    }
    var g = SummaryGeometry(layout: .square)
    g.plot = p.rounded()
    g.plotWidth = iw.rounded()
    g.fatigue = fatigue
    g.fatiguePlot = f.rounded()
    g.fatiguePlotWidth = iw.rounded()
    g.changeBeside = st.beside
    g.period = st.period
    g.numberLine = lineHeight(st).rounded()
    g.ageUp = st.ageUp
    g.ageLines = st.ageLines
    g.formBeside = form
    g.actions = btn
    return g
  }

  private struct Columns {
    let inner: Double
    let wide: Bool
    let gap: Double
    let left: Double
    let right: Double

    init(_ w: Double) {
      inner = w - 32
      wide = w >= 372
      gap = wide ? 20 : 14
      left = ((inner - gap) * (wide ? 0.5 : 0.43)).rounded()
      right = inner - gap - left
    }
  }

  private struct Row {
    let id: String
    let zoned: Bool
  }

  /// The list's rows: fatigue and form with its zone lead unless the headline is one of them.
  private static func listItems(_ hero: String, _ figures: Int) -> [Row] {
    let lead: [String]
    switch hero {
    case "form": lead = ["fitness", "fatigue"]
    case "hrv": lead = []
    default: lead = ["fatigue", "form"]
    }
    return lead.map { Row(id: $0, zoned: $0 == "form") }
      + (0..<max(0, figures)).map { Row(id: "fig\($0)", zoned: false) }
  }

  private struct Fit {
    let rows: [Row]
    let row: Double
    let big: Bool
  }

  /// The rows a list of `room` holds: a zoned row is two lines, the rest one, the last go first.
  /// Rows grow to 30 at 18 where the column is wide enough.
  private static func listFit(_ room: Double, _ column: Double, _ s: Double, _ items: [Row]) -> Fit {
    let l = Lines(s)
    let zoned = items.contains { $0.zoned } ? 1.0 : 0.0
    let n = max(0, min(items.count, Int(((room - zoned * l.zoned) / l.row + zoned + 0.001).rounded(.down))))
    let plain = n - (zoned == 1 && n > 0 ? 1 : 0)
    let rest = plain > 0 ? (room - zoned * l.zoned) / Double(plain) : 0
    let big = rest >= 24 * s && column >= 156 * s
    let row = plain > 0 ? min(big ? 30 : 20 * s, rest) : 0
    return Fit(rows: Array(items.prefix(n)), row: row, big: big)
  }

  /// From 300 wide, 100 to 199 tall: the headline and its plot on the left, the list on the right.
  private static func wide(_ w: Double, _ h: Double, _ ask: SummaryAsk) -> SummaryGeometry {
    let s = ask.fontScale
    let l = Lines(s)
    let k = Columns(w)
    let pv = ask.ios ? 16.0 : 8.0
    let ih = h - 2 * pv
    let items = listItems(ask.hero, ask.figures)
    var g = SummaryGeometry(layout: .wide)
    g.left = k.left
    g.right = k.right
    g.gap = k.gap
    g.changeBeside = !k.wide
    g.actions = true
    if ask.chartHidden {
      // No plot: the headline and the actions share the top, the list runs in two columns under it.
      let room = ih - (l.name + numberLine) - gap
      let cw = (k.inner - k.gap) / 2
      let a = listFit(room, cw, s, Array(items.prefix((items.count + 1) / 2)))
      let b = listFit(
        room, cw, s, items.dropFirst(a.rows.count).map { Row(id: $0.id, zoned: false) })
      g.fatigue = .number
      g.rows = a.rows.map(\.id)
      g.rowsRight = b.rows.map(\.id)
      g.row = b.row > 0 ? min(a.row, b.row) : a.row
      g.bigRows = a.big && b.big
      g.left = cw.rounded()
      return g
    }
    let p = ih - l.name - numberLine - gap
    let room = ih - actionsHeight
    if ask.fatiguePlot && ask.hero != "form" {
      let rest = items.filter { $0.id != "fatigue" }
      let zoned = rest.contains { $0.zoned } ? l.zoned : 0
      let avail = room - zoned - l.row - gap
      if avail >= minFatiguePlot {
        let shown = min(ask.figures, max(0, Int(((avail - minFatiguePlot) / l.row).rounded(.down))))
        g.plot = p.rounded()
        g.plotWidth = k.left.rounded()
        g.fatigue = .plot
        g.fatiguePlot = (avail - Double(shown) * l.row).rounded(.down)
        g.fatiguePlotWidth = k.right.rounded()
        g.rows = rest.prefix(max(0, rest.count - ask.figures + shown)).map(\.id)
        g.row = l.row
        return g
      }
    }
    let fit = listFit(room, k.right, s, items)
    g.plot = p >= 28 ? p.rounded() : 0
    g.plotWidth = k.left.rounded()
    g.fatigue = fit.rows.contains { $0.id == "fatigue" } ? .number : .none
    g.rows = fit.rows.map(\.id)
    g.row = fit.row
    g.bigRows = fit.big
    return g
  }

  /// From 200 by 200: one column under 300 wide, with refresh and record beside the headline, and
  /// two columns from 300. Each keeps fatigue's number, the chosen figures and six weeks of form
  /// over its zones. Fatigue's own plot joins from 300 tall where the form chart keeps its floor.
  private static func large(
    _ w: Double, _ h: Double, _ ask: SummaryAsk, _ t: SummaryWords
  ) -> SummaryGeometry {
    let s = ask.fontScale
    let l = Lines(s)
    let pv = ask.ios ? 16.0 : 8.0
    let iw = w - 32
    let ih = h - 2 * pv
    let formMin = formChartMin(s)
    var g = SummaryGeometry(layout: .large)
    g.actions = true
    if w < 300 {
      let numW = textWidth(t.value, 32, bold: true)
      let pairW =
        t.change == nil
        ? 0 : max(textWidth(t.change, 11 * s, bold: true), textWidth(t.period, 10 * s))
      // Refresh and record stay beside the headline. A change with no room beside them goes
      // under the number.
      let beside = numW + 8 + pairW + 8 + 2 * buttonHeight <= iw
      let headH = max(l.name + numberLine + (beside ? 0 : l.row), buttonHeight + l.caption)
      let across = max(1, min(4, Int((iw / (64 * s)).rounded(.down))))
      let fixed = headH + gap * 3 + l.row + 2
      func cellsH(_ m: Int) -> Double {
        let lines = (Double(m) / Double(across)).rounded(.up)
        return lines * l.cell + (lines - 1) * 2
      }
      var n = ask.figures + 1
      while n > 1 && ih - fixed - cellsH(n) < minPlot + formMin { n -= 1 }
      let spare = ih - fixed - cellsH(n)
      let formChart = spare >= minPlot + formMin
      let p = formChart ? minPlot + ((spare - minPlot - formMin) * 0.55).rounded() : max(0, spare)
      g.oneColumn = true
      g.plot = p.rounded()
      g.plotWidth = iw.rounded()
      g.fatigue = .number
      g.formChart = formChart ? (spare - p).rounded() : 0
      g.formChartWidth = iw.rounded()
      g.figures = n - 1
      g.across = across
      g.changeBeside = beside
      return g
    }
    let k = Columns(w)
    let body = ih - actionsHeight - gap
    let left0 = l.name + numberLine + gap
    // The right column: the figures, form's row, its chart and its span.
    func right(_ figures: Int, _ row: Double) -> Double {
      body - Double(figures) * row - 17 - l.zoned - l.caption
    }
    var figures = ask.figures
    var row = max(l.row, min(30, body * 0.42 / Double(max(1, figures))))
    while figures > 0 && right(figures, row) < formMin {
      if row > l.row {
        row = max(l.row, row - 1)
      } else {
        figures -= 1
      }
    }
    let formH = right(figures, row)
    var p = body - left0 - gap - l.row
    var p2 = 0.0
    if h >= 300 && formH >= formMin {
      let both = body - left0 - gap - l.row - l.caption - gap
      let p1 = (both * 0.52).rounded()
      if p1 >= minPlot && both - p1 >= minFatiguePlot {
        p = p1
        p2 = both - p1
      }
    }
    g.plot = p.rounded()
    g.plotWidth = k.left.rounded()
    g.fatigue = p2 > 0 ? .plot : .number
    g.fatiguePlot = p2.rounded()
    g.fatiguePlotWidth = k.left.rounded()
    g.formChart = formH >= formMin ? formH.rounded() : 0
    g.formChartWidth = k.right.rounded()
    g.figures = figures
    g.row = row
    g.bigRows = row >= 24 * s && k.right >= 156 * s
    g.changeBeside = !k.wide
    g.left = k.left
    g.right = k.right
    g.gap = k.gap
    return g
  }
}

// MARK: - what a placement asks of the rule

extension SummaryWidgetModel {
  /// The words the size rule measures for a placement, with the age line as it reads.
  static func words(_ content: SummaryContent, age: String = "", stale: String? = nil)
    -> SummaryWords
  {
    SummaryWords(
      value: content.hero.value,
      change: content.change?.short,
      period: content.period,
      // The name is drawn in capitals, which are wider.
      name: content.heroName.uppercased(),
      age: age,
      stale: stale,
      fatigueName: content.fatigueLabel,
      fatigueValue: content.fatigueValue,
      formName: content.formLabel,
      formZone: content.row("form")?.caption ?? "")
  }

  /// What a placement asks of the size rule: its headline, its plots and its figures.
  static func ask(_ content: SummaryContent, fontScale: Double = 1, ios: Bool = true)
    -> SummaryAsk
  {
    SummaryAsk(
      fontScale: fontScale,
      hero: content.hero.id,
      chartHidden: content.chart == .none,
      fatiguePlot: content.fatigueLine && content.fatigue != nil,
      figures: content.rows.filter { $0.id.hasPrefix("fig") }.count,
      ios: ios)
  }

  /// The box a widget is drawn in, from the size its content is laid out in.
  static func geometry(
    _ content: SummaryContent, width: Double, height: Double, fontScale: Double = 1,
    age: String = "", stale: String? = nil, ios: Bool = true
  ) -> SummaryGeometry {
    SummarySizeRule.geometry(
      width, height, ask(content, fontScale: fontScale, ios: ios),
      words(content, age: age, stale: stale))
  }

  /// A plot's limits as a screen reader says them, for the plot of `metric`. The phrase is the
  /// app's own translation, keyed by its English words, with its three slots filled in.
  static func plotSpoken(_ metric: String, _ scale: ChartScale) -> String {
    NSLocalizedString("{{metric}} plotted from {{low}} to {{high}}", comment: "")
      .replacingOccurrences(of: "{{metric}}", with: metric)
      .replacingOccurrences(of: "{{low}}", with: String(Int(scale.low.rounded())))
      .replacingOccurrences(of: "{{high}}", with: String(Int(scale.high.rounded())))
  }

  /// What a screen reader says for the headline: its name and value, then its change with its
  /// period. The plot says its own limits.
  static func heroSpoken(_ content: SummaryContent) -> String {
    [content.hero.spoken ?? "\(content.hero.label) \(content.hero.value)",
      content.change.map { $0.spoken ?? $0.words }]
      .compactMap { $0 }.joined(separator: ". ")
  }
}
