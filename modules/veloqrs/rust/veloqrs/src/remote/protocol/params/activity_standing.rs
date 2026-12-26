use super::*;

/// What a method that reads one activity is asked.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityAsk {
    pub id: String,
}

/// What the route and section export methods are asked: the route or section, and the sport its
/// line is written under, as the phone's own screen passes it.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkCourseAsk {
    pub id: String,
    #[serde(default)]
    pub sport: Option<String>,
}

/// What `activity.streams` is asked: the activity and the series the chart
/// draws, in any order.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkStreamsAsk {
    pub id: String,
    pub types: Vec<String>,
    /// Answer each series but the track in the store's quantised encoding, which
    /// records its sample count and scale, instead of as float runs. Protocol 4.
    #[serde(default)]
    pub packed: bool,
}

/// What `activity.range` is asked: the activity and an inclusive pair of sample indices.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRangeAsk {
    pub id: String,
    pub from: u32,
    pub to: u32,
}

/// What `activity.range` answers: the figures of the part, or none when the
/// activity has no samples there.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityRange {
    pub range: Option<crate::persistence::fitness::activity_range::FfiActivityRange>,
}

/// What `activity.record` answers: the stored body typed as the detail screen
/// reads it, or none when nothing is stored.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityRecord {
    pub record: Option<crate::FfiActivityRecord>,
}

/// What `activity.neighbours` answers: the activities either side of the one
/// asked, in the feed's order. Each is none at an end of the feed, and both
/// are none for an activity the library does not hold.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityNeighbours {
    /// The row above it in the feed, which is the next newer activity.
    pub newer: Option<String>,
    /// The row below it in the feed, which is the next older activity.
    pub older: Option<String>,
}

/// What `activity.intervals` answers: the laps, or none when the body was
/// never fetched or will not parse.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityIntervals {
    pub intervals: Option<crate::persistence::intervals::FfiActivityIntervals>,
}

/// What `activity.sections` answers: the visible custom sections that name
/// the activity.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivitySections {
    pub sections: Vec<crate::FfiSection>,
}

/// What `route.detail` and `route.attempts` are asked about, and what
/// `route.attempts` narrows by: the route, the activity being viewed and a sport.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteAttemptsAsk {
    pub id: String,
    #[serde(default)]
    pub current_activity_id: Option<String>,
    #[serde(default)]
    pub sport_type_filter: Option<String>,
}

/// What `route.performance` and `section.performance` are asked: the route or
/// section, how many days back the range reaches and where it ends, the sport
/// and the activity to mark.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPerformanceAsk {
    pub id: String,
    /// Unit: day.
    pub time_range_days: u32,
    /// Where the range ends, epoch seconds on the activity dates' wall clock,
    /// inclusive. Absent, the range ends now. A float so TypeScript reads a
    /// number, and whole seconds stay exact to 2^53.
    /// Unit: epoch_second.
    #[serde(default)]
    pub time_range_end: Option<f64>,
    #[serde(default)]
    pub sport_filter: Option<String>,
    #[serde(default)]
    pub highlight_activity_id: Option<String>,
}

/// One lap a series read is asked for.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSeriesLap {
    pub activity_id: String,
    /// Unit: index.
    pub start_index: u32,
}

/// What `section.series` and `route.series` are asked: the section or route,
/// the sport its laps are read under, the laps (at most ten) and the streams
/// to read for each. A route's attempt is the lap at start index 0.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSeriesAsk {
    pub id: String,
    #[serde(default)]
    pub sport_type: Option<String>,
    pub laps: Vec<FfiLinkSeriesLap>,
    pub series: Vec<crate::FfiLapSeriesKind>,
}

/// What `section.standing` is asked: the section, how many days back the
/// trend and the attempts reach and where they end, the sport, and how many recent attempts to
/// return (at most one page).
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionStandingAsk {
    pub id: String,
    /// Unit: day.
    pub time_range_days: u32,
    /// Where the range ends, epoch seconds on the activity dates' wall clock,
    /// inclusive. Absent, the range ends now. A float so TypeScript reads a
    /// number, and whole seconds stay exact to 2^53.
    /// Unit: epoch_second.
    #[serde(default)]
    pub time_range_end: Option<f64>,
    #[serde(default)]
    pub sport_filter: Option<String>,
    /// Unit: count.
    #[serde(default)]
    pub recent_limit: Option<u32>,
}

/// One attempt on a section: the activity, when it was ridden, its time and
/// which way it ran.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionAttempt {
    pub activity_id: String,
    pub activity_name: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// Unit: second.
    pub time_secs: f64,
    /// Metres per second.
    /// Unit: metre_per_second.
    pub speed: f64,
    /// "same" or "reverse".
    pub direction: String,
}

/// The quickest attempt in each direction over the range.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionBests {
    pub forward: Option<FfiLinkSectionBest>,
    pub reverse: Option<FfiLinkSectionBest>,
}

/// A best time with the activity and date that set it. `is_record` is the
/// section's record: the best over the whole included history.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionBest {
    pub activity_id: String,
    pub activity_name: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// Unit: second.
    pub time_secs: f64,
    pub is_record: bool,
}

/// How one direction's counted attempts in the window have moved: how many,
/// their mean time, and the trend curve's first and last times.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionDirectionTrend {
    /// Unit: count.
    pub count: u32,
    /// Unit: second.
    pub avg_time_secs: Option<f64>,
    /// The trend curve's time at the window's first attempt.
    /// Unit: second.
    pub trend_start_secs: Option<f64>,
    /// The trend curve's time at the window's last attempt.
    /// Unit: second.
    pub trend_end_secs: Option<f64>,
}

/// The trend of each direction over the window.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionTrend {
    /// Unit: day.
    pub window_days: u32,
    pub forward: Option<FfiLinkSectionDirectionTrend>,
    pub reverse: Option<FfiLinkSectionDirectionTrend>,
}

/// What `section.standing` answers: where one section stands, in a few
/// kilobytes.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionStanding {
    pub id: String,
    pub name: Option<String>,
    /// The sport the answer is for.
    pub sport_type: Option<String>,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: metre.
    pub elevation_gain_m: Option<f64>,
    /// Counted traversals over the whole record, whatever the window.
    /// Unit: count.
    pub traversal_count: u32,
    pub best: FfiLinkSectionBests,
    /// Attempts inside the window, newest first, at most one page.
    pub recent: Vec<FfiLinkSectionAttempt>,
    pub trend: FfiLinkSectionTrend,
}

/// What `route.standing` answers: where one route stands, in a few kilobytes.
/// `attempts` counts the outings the best and the trend are read over; `recent`
/// holds the newest of them, one by default.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkRouteStanding {
    pub id: String,
    pub name: Option<String>,
    /// The sport the answer is for.
    pub sport_type: Option<String>,
    /// The representative activity's distance.
    /// Unit: metre.
    pub distance_meters: Option<f64>,
    /// Outings over the window.
    /// Unit: count.
    pub attempts: u32,
    pub best: FfiLinkSectionBests,
    /// Attempts inside the window, newest first, at most `recent_limit`.
    pub recent: Vec<FfiLinkSectionAttempt>,
    pub trend: FfiLinkSectionTrend,
}

/// A section an activity ran, with its time and whether it is the record.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPreviewSection {
    pub id: String,
    pub name: String,
    /// "same" or "reverse".
    pub direction: String,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: second.
    pub lap_time_secs: f64,
    pub is_record: bool,
}

/// The route an activity belongs to and where it ranks by moving time among
/// the route's outings, 1 the quickest. `rank` is absent for an activity the
/// route leaves out, or one with no other outing to rank against.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkPreviewRoute {
    pub id: String,
    pub name: Option<String>,
    /// Unit: index.
    pub rank: Option<u32>,
    /// Unit: count.
    pub attempts: u32,
    /// Whether the athlete has left this activity out of the route.
    pub excluded: bool,
}

/// What `activity.preview` answers: enough of one activity to draw a hover
/// card, in one read.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkActivityPreview {
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// Unix seconds.
    pub date: crate::WholeNumber,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: second.
    pub moving_time_secs: f64,
    /// Unit: metre.
    pub elevation_gain_m: f64,
    /// Unit: beat_per_minute.
    pub avg_hr: Option<u16>,
    /// Unit: watt.
    pub avg_power: Option<u16>,
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// The stored track thinned to at most `PREVIEW_TRACK_POINTS` points, in
    /// the engine's track encoding. Empty without a track.
    /// Whether the GPX export has a track to write.
    pub has_gps_track: bool,
    /// Whether the FIT export has timed samples or strength sets to write.
    pub has_samples: bool,
    /// Where the FIT file comes from, `None` when the export hands out no file.
    pub fit_source: Option<crate::persistence::export::FitSource>,
    /// The source the kept original came from, set exactly when `fit_source` is `kept`.
    pub fit_kept_from: Option<crate::persistence::SourceKind>,
    #[serde(with = "crate::remote::bytes")]
    pub track: Vec<u8>,
    /// Elevation along the track, at most `PREVIEW_PROFILE_POINTS` values.
    /// Empty when the track carries none.
    /// Unit: metre.
    pub profile: Vec<f64>,
    pub sections: Vec<FfiLinkPreviewSection>,
    pub route: Option<FfiLinkPreviewRoute>,
}

/// What `section.excluded` answers: the activities whose every traversal of
/// the section is excluded.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionExcluded {
    pub activity_ids: Vec<String>,
}

/// What `section.history` answers: the change ledger, oldest first, the
/// stored geometry versions with the pinned one flagged, and the names of the
/// activities the ledger's chips draw, so the page asks once.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionHistory {
    pub history: Vec<crate::FfiSectionHistoryEvent>,
    pub geometry_versions: Vec<crate::FfiSectionGeometryVersion>,
    /// Unit: identifier.
    pub pinned_version: Option<f64>,
    pub names: Vec<crate::FfiActivityName>,
}

/// What `section.extensionTrack` answers: the activity the section is cut from, that
/// activity's whole stored track, and the inclusive indices where the section's line runs on it.
#[derive(Debug, Clone, Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLinkSectionExtension {
    pub activity_id: String,
    #[serde(with = "crate::remote::bytes")]
    pub encoded_track: Vec<u8>,
    /// Unit: index.
    pub section_start_idx: u32,
    /// Unit: index.
    pub section_end_idx: u32,
}

/// How many activities of one ledger row get a name. The history panel draws
/// this many chips per row, so the names it is never going to draw are not read.
pub(in crate::remote::protocol) const LEDGER_CHIPS_PER_ROW: usize = 3;
