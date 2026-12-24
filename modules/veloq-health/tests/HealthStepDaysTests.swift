import XCTest

@testable import VeloqHealth

final class HealthStepDaysTests: XCTestCase {
  private let newYork = TimeZone(identifier: "America/New_York")!
  private let london = TimeZone(identifier: "Europe/London")!

  func testBuddhistCalendarStillWritesGregorianYear() {
    var buddhist = Calendar(identifier: .buddhist)
    buddhist.timeZone = TimeZone(secondsFromGMT: 0)!
    let instant = Date(timeIntervalSince1970: 1_798_070_400)  // 2026-12-24T00:00:00Z
    XCTAssertEqual(buddhist.component(.year, from: instant), 2569)
    XCTAssertEqual(HealthStepDays.text(of: instant, in: TimeZone(secondsFromGMT: 0)!), "2026-12-24")
  }

  func testWestwardFlightLeavesNoGapBetweenHeldDayAndNextDay() {
    // Day D held at offset 0, the phone now five hours behind.
    let held = [WellnessZoneRun(from: "2026-01-10", to: "2026-01-10", utcOffsetSecs: 0)]
    let days = HealthStepDays.windows(
      from: "2026-01-10", through: "2026-01-11", held: held, zone: newYork)
    XCTAssertEqual(days[0].end, days[1].start)
    XCTAssertEqual(days[0].length, 29 * 3600)
  }

  func testEastwardFlightCountsNoInstantTwice() {
    // Day D held at -5 h, the phone now at 0.
    let held = [WellnessZoneRun(from: "2026-01-10", to: "2026-01-10", utcOffsetSecs: -5 * 3600)]
    let days = HealthStepDays.windows(
      from: "2026-01-10", through: "2026-01-11", held: held, zone: london)
    XCTAssertEqual(days[0].end, days[1].start)
    XCTAssertEqual(days[0].length, 19 * 3600)
  }

  func testStretchesGroupRegularDaysAndIsolateIrregularOnes() {
    let days = HealthStepDays.windows(
      from: "2026-03-05", through: "2026-03-10", held: [], zone: newYork)  // DST begins 03-08
    let lengths = HealthStepDays.stretches(days).map(\.count)
    XCTAssertEqual(lengths, [3, 1, 2])
  }
}
