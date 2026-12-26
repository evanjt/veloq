import XCTest

@testable import VeloqWidget

/// Scenario: the Summary widget draws a verdict and a form zone on a Home Screen that may draw
/// it in one colour.
///
/// Expected behaviour: the verdict changes the trend symbol and not only its colour, so a rise
/// judged worse reads apart from a rise judged better; and the Form entry on the supporting row
/// carries its zone in words.
final class SummaryWidgetModelTests: XCTestCase {
  private func snapshot(_ fixture: String) throws -> WidgetSnapshot {
    let url = try XCTUnwrap(
      Bundle.module.url(forResource: fixture, withExtension: "json", subdirectory: "fixtures"))
    return try JSONDecoder().decode(WidgetSnapshot.self, from: Data(contentsOf: url))
  }

  func testTheVerdictChangesTheSymbolWhateverTheDirection() {
    for dir in ["up", "down", "flat"] {
      let symbols = ["improved", "declined", "flat"].map { trendSymbol(dir, $0) }
      XCTAssertEqual(Set(symbols).count, 3, "\(dir): \(symbols)")
    }
  }

  func testTheDirectionStillChangesTheSymbol() {
    for verdict in ["improved", "declined", "flat"] {
      let symbols = ["up", "down", "flat"].map { trendSymbol($0, verdict) }
      XCTAssertEqual(Set(symbols).count, 3, "\(verdict): \(symbols)")
    }
  }

  func testNoVerdictAndAnUnknownVerdictDrawAsFlat() {
    XCTAssertEqual(trendSymbol("up", nil), trendSymbol("up", "flat"))
    XCTAssertEqual(trendSymbol("up", "moved"), trendSymbol("up", "flat"))
  }

  func testTheFormEntryOnTheRowCarriesItsZoneWord() throws {
    let snapshot = try self.snapshot("demo")
    let content = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "fitness"), size: .medium)
    let form = try XCTUnwrap(content.supporting.first { $0.entry.id == "form" })
    XCTAssertEqual(form.caption, snapshot.display.formZone)
    XCTAssertNotNil(form.caption)
    for other in content.supporting where other.entry.id != "form" {
      XCTAssertNil(other.caption, other.entry.id)
    }
  }

  func testAFormHeroKeepsItsZoneOnTheHeroLineAndTheRowCarriesNone() throws {
    let snapshot = try self.snapshot("demo")
    let content = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .large)
    XCTAssertEqual(content.hero.id, "form")
    XCTAssertEqual(content.heroLine, snapshot.display.formZone)
    XCTAssertTrue(content.supporting.allSatisfy { $0.caption == nil })
  }

  /// Scenario: a widget is set to lead with the week's time.
  ///
  /// Expected behaviour: the headline is the week and no plot is drawn, at every size.
  func testAWeekHeroDrawsNoPlot() throws {
    let snapshot = try self.snapshot("demo")
    XCTAssertTrue((snapshot.summaryHeroes ?? []).contains("weekHours"))
    for size in [SummarySize.small, .medium, .large] {
      let content = SummaryWidgetModel.content(
        snapshot, placement: SummaryPlacement(hero: "weekHours", sparkline: true), size: size)
      XCTAssertEqual(content.hero.id, "weekHours")
      XCTAssertEqual(content.chart, .none)
    }
  }

  /// Scenario: the hero is one of fitness, fatigue and form, and the list beside its plot names
  /// what the hero leaves of training load.
  ///
  /// Expected behaviour: the list leads with fatigue and form, which names its zone in words, for
  /// a fitness hero; with fitness and fatigue for a form hero; and with the chosen figures alone
  /// for an HRV hero. Small draws no list.
  func testTheListLeadsWithWhatTheHeroLeavesToIt() throws {
    let snapshot = try self.snapshot("demo")
    let form = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .medium)
    XCTAssertEqual(form.hero.id, "form")
    XCTAssertEqual(form.rows.prefix(2).map(\.id), ["fitness", "fatigue"])
    let fitness = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "fitness"), size: .large)
    XCTAssertEqual(fitness.rows.prefix(2).map(\.id), ["fatigue", "form"])
    XCTAssertEqual(fitness.row("fatigue")?.entry.colorKey, "fatigue")
    XCTAssertNil(fitness.row("fatigue")?.caption)
    XCTAssertEqual(fitness.row("form")?.entry.colorKey, "formZone")
    XCTAssertEqual(fitness.row("form")?.caption, snapshot.display.formZone)
    let hrv = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "hrv"), size: .large)
    XCTAssertEqual(hrv.rows.prefix(2).map(\.id), ["fatigue", "form"])
    XCTAssertEqual(hrv.row("form")?.caption, snapshot.display.formZone)
    let hrvMedium = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "hrv"), size: .medium)
    XCTAssertTrue(hrvMedium.rows.allSatisfy { $0.id.hasPrefix("fig") })
    let small = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .small)
    XCTAssertTrue(small.rows.isEmpty)
  }

  /// Scenario: the chart beside the hero draws one measure and the large size draws form over its
  /// zones, neither of which says on its own how many days it spans.
  ///
  /// Expected behaviour: a fitness headline draws fitness alone and a form headline draws form
  /// over its zones for the same 30 days. A snapshot with no change words prints the days near
  /// the plot, and the large form chart names itself, today's zone and its span, in the
  /// snapshot's words.
  func testTheChartsNameTheirSeriesSpanAndZone() throws {
    let snapshot = try self.snapshot("demo")
    let labels = snapshot.display.metricLabels
    for size in [SummarySize.medium, .large] {
      let fitness = SummaryWidgetModel.content(
        snapshot, placement: SummaryPlacement(hero: "fitness"), size: size)
      XCTAssertEqual(fitness.chart, .fitness)
      XCTAssertEqual(fitness.spanNearPlot, "30 days")
      let form = SummaryWidgetModel.content(snapshot, placement: .followCard, size: size)
      XCTAssertEqual(form.chart, .form)
      XCTAssertEqual(form.heroZones?.values.count, 30)
    }
    let large = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .large)
    let zone = try XCTUnwrap(snapshot.display.formZone)
    XCTAssertEqual(
      large.formCaption,
      FormChartCaption(title: labels.form, zone: zone, span: "42 days"))
  }

  /// The demo snapshot with its fitness and fatigue series replaced, as the snapshot's JSON.
  private func snapshot(fitness: [Double], fatigue: [Double]) throws -> WidgetSnapshot {
    let url = try XCTUnwrap(
      Bundle.module.url(forResource: "demo", withExtension: "json", subdirectory: "fixtures"))
    var json = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    var sparklines = try XCTUnwrap(json["sparklines"] as? [String: Any])
    sparklines["fitness"] = fitness
    sparklines["fatigue"] = fatigue
    json["sparklines"] = sparklines
    return try JSONDecoder().decode(
      WidgetSnapshot.self, from: JSONSerialization.data(withJSONObject: json))
  }

  /// Scenario: fitness moves 30 to 36 over the month while fatigue moves 17 to 61. The chart
  /// beside the hero took the extremes of both as its range, so fitness drew as a flat line.
  ///
  /// Expected behaviour: the chart is fitness alone on a scale taken from fitness, no wider than
  /// 10 points and well inside fatigue's range, whatever fatigue does.
  func testTheChartDrawsFitnessAloneOnItsOwnScale() throws {
    let fitness = (0..<30).map { 30 + Double($0 % 7) }
    let fatigue = (0..<30).map { 17 + Double($0) * 1.5 }
    let snapshot = try self.snapshot(fitness: fitness, fatigue: fatigue)
    let content = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "fitness"), size: .medium)
    XCTAssertEqual(content.chart, .fitness)
    let scale = try XCTUnwrap(content.chartScale)
    XCTAssertEqual(scale.high - scale.low, 10)
    XCTAssertGreaterThanOrEqual(scale.low, 27)
    XCTAssertLessThanOrEqual(scale.low, 30)
    XCTAssertGreaterThanOrEqual(scale.high, 36)
    XCTAssertLessThanOrEqual(scale.high, 38)
  }

  /// Scenario: a snapshot carries no scale, so the widget works one out from the series.
  ///
  /// Expected behaviour: the bounds round outward to whole numbers, widen to the least span with
  /// any odd point on top, never go below zero, and name a midpoint only when it is whole.
  func testTheFallbackScaleRoundsOutwardAndKeepsItsLeastSpan() {
    let rule = SummaryWidgetModel.scale
    XCTAssertEqual(rule([30, 36], 10), ChartScale(low: 28, high: 38, mid: 33))
    XCTAssertEqual(rule([30.4, 35.2], 10), ChartScale(low: 28, high: 38, mid: 33))
    XCTAssertEqual(rule([30.4, 35.0], 10), ChartScale(low: 28, high: 38, mid: 33))
    XCTAssertEqual(rule([61.4, 62.9], 10), ChartScale(low: 57, high: 67, mid: 62))
    XCTAssertEqual(rule([17, 61], 10), ChartScale(low: 17, high: 61, mid: nil))
    XCTAssertEqual(rule([20.2, 31], 10), ChartScale(low: 20, high: 31, mid: nil))
    XCTAssertEqual(rule([1, 3], 10), ChartScale(low: 0, high: 10, mid: 5))
    XCTAssertEqual(rule([62, 58], 20), ChartScale(low: 50, high: 70, mid: 60))
    XCTAssertNil(rule([], 10))
  }

  func testMediumHasNoFormChartAndAnHrvChartPrintsItsSpanNearIt() throws {
    let snapshot = try self.snapshot("demo")
    let medium = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .medium)
    XCTAssertNil(medium.formCaption)
    XCTAssertNil(medium.formZones)
    let content = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "hrv"), size: .medium)
    XCTAssertEqual(content.chart, .hrv)
    XCTAssertEqual(content.spanNearPlot, "30 days")
  }

  func testNoChartPrintsNoSpan() throws {
    let snapshot = try self.snapshot("demo")
    let content = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(sparkline: false), size: .medium)
    XCTAssertEqual(content.chart, .none)
    XCTAssertNil(content.spanNearPlot)
  }

  func testMediumAndLargeCarryTheRecordLinkForTheLastSportAndSmallNone() throws {
    let snapshot = try self.snapshot("demo")
    let ride = URL(string: "veloq://record?type=Ride")
    for size in [SummarySize.medium, .large] {
      let content = SummaryWidgetModel.content(snapshot, placement: .followCard, size: size)
      XCTAssertEqual(content.record, ride, "\(size)")
    }
    let small = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .small)
    XCTAssertNil(small.record)
  }

  func testWithNoSportRecordedTheRecordLinkOpensThePicker() throws {
    let snapshot = try self.snapshot("no-wellness")
    let content = SummaryWidgetModel.content(snapshot, placement: .followCard, size: .medium)
    XCTAssertEqual(content.record, RecordDeepLink.picker)
  }

  /// Scenario: the person has chosen to hide sensitive widget data on a locked phone, and the
  /// system redacts the readings the widget marks private.
  ///
  /// Expected behaviour: the private metrics are HRV, resting heart rate and weight, and the
  /// training load, eFTP, the week and the counts are not private.
  func testOnlyTheBodyMeasuresArePrivate() {
    let ids = ["hrv", "rhr", "weight", "fitness", "fatigue", "form", "ftp", "weekHours"]
    XCTAssertEqual(ids.filter(SummaryWidgetModel.isPrivate), ["hrv", "rhr", "weight"])
  }

  // MARK: - the redrawn layouts

  /// The demo snapshot with the plots the engine writes: fitness and fatigue over 30 days with
  /// their limits, fitness with its change in words, and the card on its month.
  private func snapshotWithPlots(change: Bool = true) throws -> WidgetSnapshot {
    let url = try XCTUnwrap(
      Bundle.module.url(forResource: "demo", withExtension: "json", subdirectory: "fixtures"))
    var json = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let window: [String: Any] = [
      "days": 30, "span": "30 days", "scale": ["low": 27, "high": 37, "mid": 32],
    ]
    var fitness: [String: Any] = [
      "line": (0..<30).map { 30.2 + Double($0) * 0.2 },
      "periods": ["1m": window],
    ]
    if change {
      var withChange = window
      withChange["change"] = [
        "short": "+6", "words": "+6 in 30 days", "spoken": "Fitness +6 over 30 days",
      ]
      fitness["periods"] = ["1m": withChange]
    }
    let fatigue: [String: Any] = [
      "line": (0..<30).map { 17 + Double($0) * 1.5 },
      "periods": ["1m": ["days": 30, "scale": ["low": 17, "high": 61]]],
    ]
    let plots: [String: Any] = ["fitness": fitness, "fatigue": fatigue]
    json["plots"] = plots
    json["summaryPeriod"] = "1m"
    var display = try XCTUnwrap(json["display"] as? [String: Any])
    let labels: [[String: Any]] = [["id": "1m", "short": "1M", "long": "30 days"]]
    display["periodLabels"] = labels
    json["display"] = display
    return try JSONDecoder().decode(
      WidgetSnapshot.self, from: JSONSerialization.data(withJSONObject: json))
  }

  /// Scenario: the snapshot carries each plot's change in words, and the hero used to carry an
  /// arrow for the day before, which said something else.
  ///
  /// Expected behaviour: the hero takes the change in the snapshot's words with its period and
  /// its spoken sentence, and the plot is drawn on the snapshot's own limits. A snapshot with no
  /// change words has no change, and prints the span near the plot instead.
  func testTheHeroTakesTheChangeInTheSnapshotsWords() throws {
    let placement = SummaryPlacement(hero: "fitness")
    let content = SummaryWidgetModel.content(
      try snapshotWithPlots(), placement: placement, size: .medium)
    XCTAssertEqual(
      content.change,
      SummaryChange(short: "+6", words: "+6 in 30 days", spoken: "Fitness +6 over 30 days"))
    XCTAssertEqual(content.period, "30 days")
    XCTAssertNil(content.spanNearPlot)
    XCTAssertEqual(content.chartScale, ChartScale(low: 27, high: 37, mid: 32))
    XCTAssertTrue(SummaryWidgetModel.heroSpoken(content).contains("Fitness +6 over 30 days"))

    let older = SummaryWidgetModel.content(
      try snapshotWithPlots(change: false), placement: placement, size: .medium)
    XCTAssertNil(older.change)
    XCTAssertNil(older.period)
    XCTAssertEqual(older.spanNearPlot, "30 days")
    let demo = SummaryWidgetModel.content(
      try snapshot("demo"), placement: placement, size: .medium)
    XCTAssertNil(demo.change)
    XCTAssertEqual(demo.spanNearPlot, "30 days")
  }

  /// Scenario: a year of wellness with the card on three months and form as the headline, whose
  /// plot carries its days in values with no line; and a fitness headline over three weeks.
  ///
  /// Expected behaviour: the line under the change is the window's own span, "3 months" for form
  /// and "21 days" where the library holds less than the period.
  func testTheChangeNamesTheWindowsOwnSpanForFormAndForAShortLibrary() throws {
    let url = try XCTUnwrap(
      Bundle.module.url(forResource: "demo", withExtension: "json", subdirectory: "fixtures"))
    var json = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let change: [String: Any] = ["short": "+6", "words": "+6 in 3 months"]
    let form: [String: Any] = [
      "values": (0..<90).map { $0 },
      "periods": ["3m": ["days": 90, "span": "3 months", "change": change]],
    ]
    let fitness: [String: Any] = [
      "line": (0..<21).map { 30.0 + Double($0) },
      "periods": ["3m": ["days": 21, "span": "21 days", "change": change]],
    ]
    json["plots"] = ["form": form, "fitness": fitness] as [String: Any]
    json["summaryPeriod"] = "3m"
    let snapshot = try JSONDecoder().decode(
      WidgetSnapshot.self, from: JSONSerialization.data(withJSONObject: json))
    let formHero = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "form"), size: .medium)
    XCTAssertEqual(formHero.period, "3 months")
    let fitnessHero = SummaryWidgetModel.content(
      snapshot, placement: SummaryPlacement(hero: "fitness"), size: .medium)
    XCTAssertEqual(fitnessHero.period, "21 days")
  }

  /// Scenario: a large widget with a form headline and fitness among the chosen figures.
  ///
  /// Expected behaviour: the large size leads with fatigue and form's own rows, so fitness is
  /// drawn as a figure and form is not drawn twice.
  func testTheLargeSizeKeepsFitnessAsAFigureUnderAFormHeadline() throws {
    let placement = SummaryPlacement(hero: "form", supporting: ["fitness", "hrv"])
    let large = SummaryWidgetModel.content(
      try snapshot("demo"), placement: placement, size: .large)
    XCTAssertEqual(large.rows.map(\.id), ["fatigue", "form", "fig0", "fig1"])
    XCTAssertEqual(large.row("fig0")?.entry.id, "fitness")
  }

  /// A snapshot whose plots are not the shape this build reads costs those plots and nothing else.
  func testPlotsThisBuildCannotReadCostOnlyThePlots() throws {
    let url = try XCTUnwrap(
      Bundle.module.url(forResource: "demo", withExtension: "json", subdirectory: "fixtures"))
    var json = try XCTUnwrap(
      JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let plots: [String: Any] = ["fitness": "not a plot", "fatigue": ["line": [1, 2]]]
    json["plots"] = plots
    let snapshot = try JSONDecoder().decode(
      WidgetSnapshot.self, from: JSONSerialization.data(withJSONObject: json))
    XCTAssertNil(snapshot.plots?.fitness)
    XCTAssertEqual(snapshot.plots?.fatigue?.at(nil).line, [1, 2])
  }

  private let words = SummaryWords(
    value: "36", change: "+6", period: "30 days", name: "Fitness", age: "now",
    fatigueName: "Fatigue", fatigueValue: "43", formName: "Form", formZone: "Grey zone")

  /// Scenario: the smallest boxes the Home Screen gives the small family, with the age line at
  /// its longest and at large text.
  ///
  /// Expected behaviour: a plot of at least 40 points at 141 x 141, at 148 x 148 with a two-line
  /// stale age, which falls to one line, and at 148 x 148 at 1.3 text.
  func testTheSmallBoxesKeepAPlotOfAtLeast40Points() {
    func geometry(_ side: Double, scale: Double = 1, stale: String? = nil) -> SummaryGeometry {
      var words = self.words
      words.stale = stale
      return SummarySizeRule.geometry(side, side, SummaryAsk(fontScale: scale), words)
    }
    XCTAssertGreaterThanOrEqual(geometry(141).plot, 40)
    let stale = geometry(148, stale: "Offline · 21 Dec 2026, 6:40 pm")
    XCTAssertEqual(stale.ageLines, 1)
    XCTAssertEqual(stale.plot, 41)
    XCTAssertGreaterThanOrEqual(geometry(148, scale: 1.3).plot, 40)
    XCTAssertGreaterThanOrEqual(geometry(170).plot, 40)
    XCTAssertGreaterThanOrEqual(geometry(188).plot, 40)
  }

  /// Scenario: the smallest medium box, an iPad's, beside the plot.
  ///
  /// Expected behaviour: the list holds three rows, fatigue, form and the first chosen figure.
  func testTheSmallestMediumListsThreeRows() {
    let g = SummarySizeRule.geometry(305.5, 141, SummaryAsk(figures: 2), words)
    XCTAssertEqual(g.layout, .wide)
    XCTAssertEqual(g.rows, ["fatigue", "form", "fig0"])
  }

  /// Scenario: the card's fatigue line is off, the default, and then a widget is set to On.
  ///
  /// Expected behaviour: a default placement draws no fatigue plot at small or medium. Set to On
  /// it draws one at least 32 points tall, and fitness's plot keeps its 40 points and its limits.
  func testFatigueHasItsOwnPlotOnlyWhereTheWidgetAsksForIt() throws {
    let snapshot = try snapshotWithPlots()
    let boxes: [(SummarySize, Double, Double, Bool)] = [
      (.small, 158, 248, false), (.medium, 364, 170, true),
    ]
    for (size, width, height, ios) in boxes {
      let off = SummaryWidgetModel.content(
        snapshot, placement: SummaryPlacement(hero: "fitness"), size: size)
      let on = SummaryWidgetModel.content(
        snapshot, placement: SummaryPlacement(hero: "fitness", fatigueLine: true), size: size)
      XCTAssertFalse(off.fatigueLine)
      XCTAssertTrue(on.fatigueLine)
      let none = SummaryWidgetModel.geometry(off, width: width, height: height, ios: ios)
      XCTAssertNotEqual(none.fatigue, .plot, "\(size)")
      XCTAssertEqual(none.fatiguePlot, 0)
      let drawn = SummaryWidgetModel.geometry(on, width: width, height: height, ios: ios)
      XCTAssertEqual(drawn.fatigue, .plot, "\(size)")
      XCTAssertGreaterThanOrEqual(drawn.fatiguePlot, 32, "\(size)")
      XCTAssertGreaterThanOrEqual(drawn.plot, 40, "\(size)")
      XCTAssertEqual(on.chartScale, off.chartScale)
      XCTAssertEqual(on.fatigue?.scale, ChartScale(low: 17, high: 61, mid: nil))
    }
    // The card on, and a placement set off.
    let card = try snapshotWithPlots()
    XCTAssertFalse(
      SummaryWidgetModel.content(
        card, placement: SummaryPlacement(fatigueLine: false), size: .medium
      ).fatigueLine)
  }

  /// Scenario: the Edit Widget sheet gains the fatigue line beside the sparkline.
  ///
  /// Expected behaviour: the default follows the card, so a widget placed before it keeps its
  /// other choices, and On and Off set the placement.
  func testTheFatigueChoiceFollowsTheCardUnlessSet() {
    guard #available(iOS 17.0, *) else { return }
    XCTAssertNil(SummaryFatigueChoice.summary.setting)
    XCTAssertEqual(SummaryFatigueChoice.on.setting, true)
    XCTAssertEqual(SummaryFatigueChoice.off.setting, false)
    var intent = SelectMetricIntent()
    XCTAssertNil(intent.placement.fatigueLine)
    intent.fatigueLine = .on
    XCTAssertEqual(intent.placement.fatigueLine, true)
  }

  /// Scenario: the Android widget and this one draw by one rule, from the box, the text size and
  /// the words alone.
  ///
  /// Expected behaviour: on the boxes the two share, 141 x 158, 240 x 280 and 437 x 184, the
  /// heights and the rows are the ones Android's tests pin.
  func testTheSizeRuleAgreesWithAndroidOnTheSharedBoxes() {
    let android = SummaryAsk(ios: false)
    for scale in [1.0, 1.3, 1.5] {
      var ask = android
      ask.fontScale = scale
      XCTAssertGreaterThanOrEqual(SummarySizeRule.geometry(141, 158, ask, words).plot, 40)
    }
    XCTAssertEqual(SummarySizeRule.geometry(141, 158, android, words).plot, 61)

    var four = android
    four.figures = 4
    let large = SummarySizeRule.geometry(240, 280, four, words)
    XCTAssertEqual(large.layout, .large)
    XCTAssertEqual(large.fatigue, .number)
    XCTAssertEqual(large.figures, 4)
    XCTAssertEqual(large.plot, 54)
    XCTAssertGreaterThanOrEqual(large.formChart, SummarySizeRule.formChartMin(1))

    let wide = SummarySizeRule.geometry(437, 184, android, words)
    XCTAssertEqual(wide.layout, .wide)
    XCTAssertGreaterThanOrEqual(wide.plot, 90)
    XCTAssertEqual(wide.rows, ["fatigue", "form", "fig0", "fig1"])
    XCTAssertEqual(wide.fatigue, .number)
    XCTAssertEqual(
      SummarySizeRule.geometry(437, 184, four, words).rows,
      ["fatigue", "form", "fig0", "fig1", "fig2", "fig3"])
    XCTAssertEqual(SummarySizeRule.geometry(375, 110, four, words).rows, ["fatigue", "form"])
  }

  /// Scenario: the large card on the Home Screen's boxes at default and at large text.
  ///
  /// Expected behaviour: all three plots are drawn, fitness's at 40 points or more, fatigue's at
  /// 32 or more, and the form chart keeps its floor.
  func testTheLargeBoxesDrawAllThreePlots() {
    for (width, height) in [(321.0, 324.0), (364, 382), (305.5, 305.5), (412, 412)] {
      for scale in [1.0, 1.3] {
        let g = SummarySizeRule.geometry(
          width, height, SummaryAsk(fontScale: scale, figures: 2), words)
        XCTAssertEqual(g.layout, .large)
        XCTAssertEqual(g.fatigue, .plot, "\(width) x \(height) at \(scale)")
        XCTAssertGreaterThanOrEqual(g.plot, 40)
        XCTAssertGreaterThanOrEqual(g.fatiguePlot, 32)
        XCTAssertGreaterThanOrEqual(g.formChart, SummarySizeRule.formChartMin(scale))
      }
    }
  }
}
