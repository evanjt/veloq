import XCTest

@testable import VeloqPushExtension

/// Scenario: a ride's first run posted a highlight, and the second run's ladder finds nothing, so
/// the engine answers the plain entry marked `replace`. The tray still holds the highlight beside
/// the plain entry, so the extension clears that ride's entries before it posts.
///
/// Expected behaviour: a `replace` answer asks for the clear, and only the delivered entries whose
/// payload names this activity are identified for removal.
final class TrayReplacementTests: XCTestCase {
  private func delivered(_ identifier: String, activity: String?) -> DeliveredEntry {
    var body: [String: Any] = ["event_type": "ACTIVITY_ANALYZED", "athlete_id": "i42"]
    if let activity {
      body["activity_id"] = activity
    }
    return DeliveredEntry(identifier: identifier, userInfo: ["body": body])
  }

  func testAReplaceAnswerAsksForTheClear() {
    XCTAssertTrue(
      TrayReplacement.requested(
        by: #"{"title":"Activity Recorded","body":"Harbour Loop","replace":true}"#))
  }

  func testAnAnswerThatPostsOrWithholdsAsksForNothing() {
    XCTAssertFalse(
      TrayReplacement.requested(by: #"{"title":"Lantern Loop record","body":"4 min faster"}"#))
    XCTAssertFalse(
      TrayReplacement.requested(
        by: #"{"title":"Activity Recorded","body":"Harbour Loop","repeat":true}"#))
    XCTAssertFalse(TrayReplacement.requested(by: "not json"))
  }

  func testOnlyThisActivitysEntryIsRemoved() {
    let tray = [
      delivered("ride-a1-highlight", activity: "a1"),
      delivered("ride-a2-highlight", activity: "a2"),
    ]
    XCTAssertEqual(
      TrayReplacement.identifiers(naming: "a1", among: tray), ["ride-a1-highlight"])
  }

  func testEveryEntryOfThisActivityIsRemoved() {
    let tray = [
      delivered("first", activity: "a1"),
      delivered("second", activity: "a1"),
      delivered("other", activity: "a2"),
    ]
    XCTAssertEqual(TrayReplacement.identifiers(naming: "a1", among: tray), ["first", "second"])
  }

  func testAnEntryNamingNoActivityIsKept() {
    let tray = [delivered("wellness", activity: nil), delivered("other", activity: "a2")]
    XCTAssertEqual(TrayReplacement.identifiers(naming: "a1", among: tray), [])
  }

  func testAPayloadWithTheFieldsAtTheRootIsRead() {
    let root = DeliveredEntry(
      identifier: "root", userInfo: ["event_type": "ACTIVITY_UPLOADED", "activity_id": "a1"])
    XCTAssertEqual(TrayReplacement.identifiers(naming: "a1", among: [root]), ["root"])
  }

  func testAnEmptyTrayRemovesNothing() {
    XCTAssertEqual(TrayReplacement.identifiers(naming: "a1", among: []), [])
  }

  func testAMissingAthleteIsSignedOutAndAnUnreadableKeychainIsNot() {
    func kind(_ reading: VeloqCredentials.Reading) -> String {
      switch reading {
      case .signedIn: return "signedIn"
      case .signedOut: return "signedOut"
      case .unreadable: return "unreadable"
      }
    }
    let secret = VeloqKeychain.Lookup.found("secret")
    XCTAssertEqual(
      kind(VeloqCredentials.reading(athleteId: .notFound, accessToken: .notFound, apiKey: .notFound)),
      "signedOut")
    XCTAssertEqual(
      kind(VeloqCredentials.reading(athleteId: .found("i42"), accessToken: .notFound, apiKey: .notFound)),
      "signedOut")
    XCTAssertEqual(
      kind(VeloqCredentials.reading(athleteId: .unreadable, accessToken: .unreadable, apiKey: .unreadable)),
      "unreadable")
    XCTAssertEqual(
      kind(VeloqCredentials.reading(athleteId: .found("i42"), accessToken: .unreadable, apiKey: .notFound)),
      "unreadable")
    XCTAssertEqual(
      kind(VeloqCredentials.reading(athleteId: .found("i42"), accessToken: .notFound, apiKey: secret)),
      "signedIn")
  }

  func testASignedOutPostCarriesNoActivityRoute() {
    let pushed: [AnyHashable: Any] = [
      "body": [
        "event_type": "ACTIVITY_UPLOADED", "activity_id": "a1", "activityId": "a1",
        "route": "/activity/a1", "athlete_id": "i42",
      ],
      "route": "/activity/a1",
    ]
    let stripped = VeloqPushPayload.userInfo(withoutActivityRoute: pushed)
    let body = stripped["body"] as? [String: Any]
    XCTAssertNil(body?["activity_id"])
    XCTAssertNil(body?["activityId"])
    XCTAssertNil(body?["route"])
    XCTAssertNil(stripped["route"])
    XCTAssertEqual(body?["event_type"] as? String, "ACTIVITY_UPLOADED")
    XCTAssertNil(VeloqPushPayload.activityId(userInfo: stripped))
  }
}
