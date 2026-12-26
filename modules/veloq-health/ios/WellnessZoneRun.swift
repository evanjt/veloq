import Foundation

/// Days already read and cut by one zone: every day from `from` to `to`
/// (YYYY-MM-DD), both included.
struct WellnessZoneRun {
  let from: String
  let to: String
  let utcOffsetSecs: Int
}
