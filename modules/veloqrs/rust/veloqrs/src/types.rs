//! App-layer types for persistence and FFI.
//!
//! These types are data containers used by the persistence layer and FFI boundary.
//! They were moved out of tracematch because they are not produced or consumed
//! by any tracematch algorithm - they exist solely for the app's storage and UI.

use serde::{Deserialize, Serialize};

// ============================================================================
// Whole numbers at the boundary
// ============================================================================

/// An `i64` a record carries across the FFI as an `f64`, so the record can
/// derive `uniffi::Record` itself rather than keep an `Ffi` copy. It goes out
/// as `value as f64` and comes in through [`crate::ffi_types::int_from_wire`],
/// the rule every export follows.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct WholeNumber(pub i64);

uniffi::custom_type!(WholeNumber, f64, {
    lower: |n| n.0 as f64,
    try_lift: |f| Ok(WholeNumber(crate::ffi_types::int_from_wire(f))),
});

impl From<i64> for WholeNumber {
    fn from(n: i64) -> Self {
        Self(n)
    }
}

impl From<WholeNumber> for i64 {
    fn from(n: WholeNumber) -> Self {
        n.0
    }
}

impl rusqlite::types::FromSql for WholeNumber {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> rusqlite::types::FromSqlResult<Self> {
        i64::column_result(value).map(Self)
    }
}

impl rusqlite::types::ToSql for WholeNumber {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        Ok(self.0.into())
    }
}

// ============================================================================
// Activity Metrics
// ============================================================================

/// Stores the non-GPS data needed for performance comparison.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityMetrics {
    pub activity_id: String,
    pub name: String,
    /// Unix timestamp (seconds since epoch)
    pub date: i64,
    /// Distance in meters
    pub distance: f64,
    /// Moving time in seconds
    pub moving_time: u32,
    /// Elapsed time in seconds
    pub elapsed_time: u32,
    /// Total elevation gain in meters
    pub elevation_gain: f64,
    /// Average heart rate (optional)
    pub avg_hr: Option<u16>,
    /// Average power in watts (optional)
    pub avg_power: Option<u16>,
    /// Sport type (e.g., "Ride", "Run")
    pub sport_type: String,
    /// Training load / TSS (optional)
    pub training_load: Option<f64>,
    /// FTP used for this activity (optional)
    pub ftp: Option<u16>,
    /// Power zone times in seconds per zone (optional)
    pub power_zone_times: Option<Vec<u32>>,
    /// HR zone times in seconds per zone (optional)
    pub hr_zone_times: Option<Vec<u32>>,
}

// ============================================================================
// Route Performance Types
// ============================================================================

/// A single performance point for route comparison.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiRoutePerformance")]
pub struct RoutePerformance {
    pub activity_id: String,
    pub name: String,
    /// Unix timestamp
    pub date: WholeNumber,
    /// Speed in m/s (distance / moving_time)
    /// Unit: metre_per_second.
    pub speed: f64,
    /// Elapsed time in seconds
    /// Unit: second.
    pub duration: u32,
    /// Moving time in seconds
    /// Unit: second.
    pub moving_time: u32,
    /// Distance in meters
    /// Unit: metre.
    pub distance: f64,
    /// Elevation gain in meters
    /// Unit: metre.
    pub elevation_gain: f64,
    /// Average heart rate (optional)
    /// Unit: beat_per_minute.
    pub avg_hr: Option<u16>,
    /// Average power in watts (optional)
    /// Unit: watt.
    pub avg_power: Option<u16>,
    /// Is this the current activity being viewed
    pub is_current: bool,
    /// Match direction: "same", "reverse", or "partial"
    pub direction: String,
    /// Match percentage (0-100), None if no match data available
    /// Unit: percent.
    pub match_percentage: Option<f64>,
    /// True when the recorded distance sits outside the band around the
    /// route's usual distance, so the attempt holds no record and is not
    /// counted in the rank.
    pub outside_distance_band: bool,
    /// True when this attempt strictly beats every other counted attempt in
    /// its sport and direction, under the one record rule.
    pub is_record: bool,
    /// The place this attempt takes among the other outings over the route in
    /// its sport and direction: first only for a strict record, a tie for first
    /// showing second. `None` for an attempt that is not counted (partial,
    /// untimed, outside the band) and for one with no other outing to place against.
    /// Unit: index.
    pub rank: Option<u32>,
    /// Seconds behind the fastest counted attempt in its sport and direction, 0
    /// for that attempt. `None` for an attempt that is not counted.
    /// Unit: second.
    pub gap: Option<u32>,
    /// `speed` as pace text for a sport read as a pace.
    #[serde(default)]
    pub pace_text: Option<crate::FfiPaceText>,
}

/// Route performance result for FFI.
/// Complete performance data for a route group across all activities.
/// Replaces the JSON-returning `persistent_engine_get_route_performances_json()`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiRoutePerformanceResult")]
pub struct RoutePerformanceResult {
    /// Performances sorted by date (oldest first)
    pub performances: Vec<RoutePerformance>,
    /// Activity metrics for all activities in the route (inlined to avoid duplicate FFI call)
    pub activity_metrics: Vec<crate::FfiActivityMetrics>,
    /// Fastest forward performance, or fastest reverse when none ran forward.
    pub best: Option<RoutePerformance>,
    /// Best performance in forward/same direction
    pub best_forward: Option<RoutePerformance>,
    /// Best performance in reverse direction
    pub best_reverse: Option<RoutePerformance>,
    /// Best performance in the current activity's direction.
    pub current_direction_best: Option<RoutePerformance>,
    /// Summary stats for forward/same direction
    pub forward_stats: Option<DirectionStats>,
    /// Summary stats for reverse direction
    pub reverse_stats: Option<DirectionStats>,
    /// Current activity's standing, with rank one reserved for a strict record.
    /// Unit: index.
    pub current_rank: Option<u32>,
    /// Timed comparable attempts in the current direction.
    /// Unit: count.
    pub attempt_count: u32,
    /// Share of those attempts slower than the current one, 0 to 100.
    /// `None` for a lone attempt or an activity that is not on the route.
    /// Unit: percent.
    pub percentile_rank: Option<f64>,
    /// The trend curve and band over the counted attempts, for the scatter
    /// chart: the same smoother a section's chart uses.
    pub trend_curves: crate::FfiSectionTrendCurves,
    /// The histogram of those attempts' elapsed times, per direction.
    pub histograms: crate::FfiAttemptHistograms,
}

// ============================================================================
// Section Performance Types
// ============================================================================

/// A single lap of a section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSectionLap")]
pub struct SectionLap {
    pub id: String,
    #[serde(alias = "activity_id")]
    pub activity_id: String,
    /// Lap time in seconds
    /// Unit: second.
    pub time: f64,
    /// Pace in m/s
    /// Unit: metre_per_second.
    pub pace: f64,
    /// Distance in meters
    /// Unit: metre.
    pub distance: f64,
    /// Direction: "same", "reverse" or "partial"
    pub direction: String,
    /// Start index in the activity's GPS track
    /// Unit: index.
    #[serde(alias = "start_index")]
    pub start_index: u32,
    /// End index in the activity's GPS track
    /// Unit: index.
    #[serde(alias = "end_index")]
    pub end_index: u32,
    /// Mean heart rate over the lap, when the activity carried a stream.
    /// Unit: beat_per_minute.
    #[serde(default, alias = "avg_hr")]
    pub avg_hr: Option<f64>,
    /// Mean watts over the lap, when the activity carried a power stream.
    /// Unit: watt.
    #[serde(default, alias = "avg_power")]
    pub avg_power: Option<f64>,
    /// Share of the section this lap spans, `None` until it is measured.
    /// Unit: ratio.
    #[serde(default)]
    pub coverage: Option<f64>,
    /// The athlete excluded this traversal. Only a read that asked for
    /// excluded rows carries one, and it never counts.
    #[serde(default)]
    pub excluded: bool,
    /// A route attempt whose distance sits outside the band around the
    /// route's usual distance: drawn, never counted. Always false for a
    /// section lap.
    #[serde(default)]
    pub outside_distance_band: bool,
    /// How much of the route a route attempt matched, 0 to 100. `None` for a
    /// section lap.
    /// Unit: percent.
    #[serde(default)]
    pub match_percentage: Option<f64>,
    /// This lap holds the section's record in its direction. Set by the
    /// section read, false everywhere else.
    #[serde(default)]
    pub is_record: bool,
    /// `is_record`, and the record's outing started no more than the recent
    /// record window before now. Never true when `is_record` is false.
    #[serde(default)]
    pub is_recent_record: bool,
    /// The lap's time was projected to a gate over ground the recording did
    /// not cover, far enough that it is an estimate. It is charted and ranked,
    /// and never the record while a lap timed on the ground stands.
    #[serde(default)]
    pub estimated: bool,
    /// Climb rate over the lap, from the elevation the device or phone
    /// recorded: net gain over the lap's index range per hour of its time.
    /// `None` on a flat or descending lap, an estimated lap, a lift, a track
    /// without recorded elevation, and a range the best windows would refuse.
    /// Unit: metre_per_hour.
    #[serde(default)]
    pub vam_m_per_h: Option<f64>,
    /// Vertical power per kilogram at that climb rate, present with it.
    /// Unit: watt_per_kilogram.
    #[serde(default)]
    pub vertical_w_per_kg: Option<f64>,
    /// `pace` as pace text for a sport read as a pace.
    #[serde(default)]
    pub pace_text: Option<crate::FfiPaceText>,
}

impl SectionLap {
    /// Whether this lap may stand for its ground's record and its counted
    /// figures: it covers enough of the ground, and a route attempt sits
    /// inside the route's distance band.
    pub(crate) fn counts_for_record(&self, section_distance: f64) -> bool {
        !self.outside_distance_band
            && crate::persistence::records::covers_enough_for_record(
                self.coverage,
                self.distance,
                section_distance,
            )
    }
}

/// Section performance record for an activity.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSectionPerformanceRecord")]
pub struct SectionPerformanceRecord {
    #[serde(alias = "activity_id")]
    pub activity_id: String,
    #[serde(alias = "activity_name")]
    pub activity_name: String,
    /// Unix timestamp
    #[serde(alias = "activity_date")]
    pub activity_date: WholeNumber,
    /// All laps for this activity on this section
    pub laps: Vec<SectionLap>,
    /// Number of times this section was traversed
    /// Unit: count.
    #[serde(alias = "lap_count")]
    pub lap_count: u32,
    /// Best (fastest) lap time in seconds
    /// Unit: second.
    #[serde(alias = "best_time")]
    pub best_time: f64,
    /// Best pace in m/s
    /// Unit: metre_per_second.
    #[serde(alias = "best_pace")]
    pub best_pace: f64,
    /// `best_pace` as pace text for a sport read as a pace.
    #[serde(default)]
    pub best_pace_text: Option<crate::FfiPaceText>,
    /// Best eligible forward lap time.
    /// Unit: second.
    #[serde(default)]
    pub best_forward_time: Option<f64>,
    /// Best eligible reverse lap time.
    /// Unit: second.
    #[serde(default)]
    pub best_reverse_time: Option<f64>,
    /// `best_time` is an estimate: every eligible lap of the direction it was
    /// taken from was projected to a gate.
    #[serde(default)]
    pub best_estimated: bool,
    /// Average lap time in seconds
    /// Unit: second.
    #[serde(alias = "avg_time")]
    pub avg_time: f64,
    /// Average pace in m/s
    /// Unit: metre_per_second.
    #[serde(alias = "avg_pace")]
    pub avg_pace: f64,
    /// `avg_pace` as pace text for a sport read as a pace.
    #[serde(default)]
    pub avg_pace_text: Option<crate::FfiPaceText>,
    /// Primary direction: "same" or "reverse"
    pub direction: String,
    /// Section distance in meters
    /// Unit: metre.
    #[serde(alias = "section_distance")]
    pub section_distance: f64,
}

/// Per-direction summary statistics.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiDirectionStats")]
pub struct DirectionStats {
    /// Average time across counted traversals in this direction (seconds)
    /// Unit: second.
    pub avg_time: Option<f64>,
    /// Unix timestamp of most recent traversal in this direction
    pub last_activity: Option<WholeNumber>,
    /// Number of traversals in this direction
    /// Unit: count.
    pub count: u32,
    /// Counted distance over counted time in this direction (m/s).
    /// Unit: metre_per_second.
    #[serde(default)]
    pub avg_speed: Option<f64>,
    /// `avg_speed` as pace text for a sport read as a pace.
    #[serde(default)]
    pub avg_pace_text: Option<crate::FfiPaceText>,
    /// Timed route attempts outside the distance band, absent from the averages.
    /// Unit: count.
    #[serde(default)]
    pub outside_band_count: u32,
}

/// Section performance result for FFI.
/// Complete performance data for a section across all activities.
/// Replaces the JSON-returning `persistent_engine_get_section_performances_json()`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiSectionPerformanceResult")]
pub struct SectionPerformanceResult {
    /// Performance records sorted by date (oldest first)
    pub records: Vec<SectionPerformanceRecord>,
    /// Best record in forward/same direction
    #[serde(alias = "best_forward_record")]
    pub best_forward_record: Option<SectionPerformanceRecord>,
    /// Best record in reverse direction
    #[serde(alias = "best_reverse_record")]
    pub best_reverse_record: Option<SectionPerformanceRecord>,
    /// Whether the forward best strictly beats another forward outing.
    pub best_forward_is_pr: bool,
    /// Whether the reverse best strictly beats another reverse outing.
    pub best_reverse_is_pr: bool,
    /// Summary stats for forward/same direction
    #[serde(alias = "forward_stats")]
    pub forward_stats: Option<DirectionStats>,
    /// Summary stats for reverse direction
    #[serde(alias = "reverse_stats")]
    pub reverse_stats: Option<DirectionStats>,
    /// The records that are copies of another record's outing, each with the
    /// activity naming that outing. A record judgement takes a copy for the
    /// outing it copies, never for a rival.
    #[serde(default, alias = "outing_copies")]
    pub outing_copies: Vec<OutingCopy>,
}

/// An activity that is a second copy of one outing, and the activity that
/// names the outing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiOutingCopy")]
pub struct OutingCopy {
    #[serde(alias = "activity_id")]
    pub activity_id: String,
    #[serde(alias = "outing_id")]
    pub outing_id: String,
}

// ============================================================================
// Section Performance Bucket Types
// ============================================================================

// ============================================================================
// Calendar Summary Types
// ============================================================================

/// Best performance in one direction for a calendar period.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiCalendarDirectionBest")]
pub struct CalendarDirectionBest {
    /// Number of traversals in this direction
    /// Unit: count.
    pub count: u32,
    /// Best time in seconds
    /// Unit: second.
    pub best_time: f64,
    /// Best pace in m/s
    /// Unit: metre_per_second.
    pub best_pace: f64,
    /// `best_pace` as pace text for a sport read as a pace.
    #[serde(default)]
    pub best_pace_text: Option<crate::FfiPaceText>,
    /// Activity ID of best traversal
    pub best_activity_id: String,
    /// Name of best activity
    pub best_activity_name: String,
}

/// Best performance in a calendar month, split by direction.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiCalendarMonthSummary")]
pub struct CalendarMonthSummary {
    /// Month number (1-12)
    /// Unit: month.
    pub month: u32,
    /// Total traversals in this month (both directions), one per lap
    /// Unit: count.
    pub traversal_count: u32,
    /// Distinct activities those traversals came from
    /// Unit: count.
    #[serde(default)]
    pub activity_count: u32,
    /// Best forward/same direction performance (None if no forward traversals)
    pub forward: Option<CalendarDirectionBest>,
    /// Best reverse direction performance (None if no reverse traversals)
    pub reverse: Option<CalendarDirectionBest>,
}

/// Best performance in a calendar year, with monthly breakdown.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiCalendarYearSummary")]
pub struct CalendarYearSummary {
    /// Calendar year
    /// Unit: year.
    pub year: i32,
    /// Total traversals in this year, one per lap
    /// Unit: count.
    pub traversal_count: u32,
    /// Distinct activities those traversals came from
    /// Unit: count.
    #[serde(default)]
    pub activity_count: u32,
    /// Best forward/same direction performance this year
    pub forward: Option<CalendarDirectionBest>,
    /// Best reverse direction performance this year
    pub reverse: Option<CalendarDirectionBest>,
    /// Monthly breakdowns (only months with traversals, sorted 1-12)
    pub months: Vec<CalendarMonthSummary>,
}

/// Calendar-aligned performance summary for a section.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiCalendarSummary")]
pub struct CalendarSummary {
    /// Year summaries (newest first)
    pub years: Vec<CalendarYearSummary>,
    /// The forward record's outing, absent when no outing holds the record
    pub forward_pr: Option<CalendarDirectionBest>,
    /// The forward record's outing started no more than the recent record window
    /// before now. Never true when `forward_pr` is absent.
    #[serde(default)]
    pub forward_pr_is_recent: bool,
    /// The reverse record's outing started no more than the recent record window
    /// before now. Never true when `reverse_pr` is absent.
    #[serde(default)]
    pub reverse_pr_is_recent: bool,
    /// The reverse record's outing, absent when no outing holds the record
    pub reverse_pr: Option<CalendarDirectionBest>,
    /// Section distance in meters
    /// Unit: metre.
    pub section_distance: f64,
}
