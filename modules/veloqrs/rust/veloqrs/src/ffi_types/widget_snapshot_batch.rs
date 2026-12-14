//! Widget Snapshot Batch Types.

use super::*;
use tracematch::GpsPoint;

/// Everything the home-screen widget snapshot is composed from.
///
/// Widgets run in a separate process and cannot reach the engine, so their
/// content is baked by `widget_snapshot`. This is the single read that feeds it.
#[derive(Debug, Clone, Default)]
pub struct FfiWidgetSnapshotData {
    /// Trailing wellness sparklines, `None` until wellness has synced
    pub sparklines: Option<FfiWellnessSparklines>,
    /// This week and last week, with the trends the widget shows
    pub summary: WidgetSummaryCardData,
    /// The most recent activity, or `None` when there are none
    pub latest: Option<FfiActivityMetrics>,
    /// Whether the latest activity carries a route or section record
    pub latest_is_pr: bool,
    /// What the latest activity is measured against: its route, the sections
    /// it set a record on, and the load it usually carries
    pub latest_comparison: WidgetLatestComparison,
    /// The latest activity's GPS track, empty for indoor activities
    pub latest_gps: Vec<GpsPoint>,
    /// The ramp rate intervals.icu computed, off the newest wellness day that
    /// carries one. `None` before wellness has synced. The widget derived its
    /// own from the fitness sparkline, which is a different number from the
    /// same data.
    pub ramp_rate: Option<f64>,
    /// Strength work over today and the 29 days before it, the strength
    /// screen's 30-day window
    pub strength_last30: WidgetStrengthWindow,
    /// The `sex` of the stored intervals.icu profile, which picks the body the
    /// strength diagram draws
    pub athlete_sex: Option<String>,
    /// Whether form reads as a share of fitness: the athlete's `form_display`
    /// choice, else the stored profile's flag.
    pub form_as_percent: bool,
}

/// One window of strength work, read as the strength screen reads its period.
#[derive(Debug, Clone, Default)]
pub struct WidgetStrengthWindow {
    pub summary: FfiStrengthSummary,
    /// Strength activities in the window whose sets have not been downloaded
    pub owed_count: u32,
    /// The sessions that worked each muscle, by slug
    pub muscle_sessions: std::collections::HashMap<String, u32>,
}

/// What the latest activity is compared against, read from the values the
/// feed card and the route screen already show.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WidgetLatestComparison {
    /// The route the activity rode, when it has at least one other attempt
    pub route: Option<WidgetRouteStanding>,
    /// How many sections the activity holds the record on
    pub section_pr_count: u32,
    /// The median recorded load of the same sport's activities in the four
    /// weeks before it, the load an activity with no route is judged against
    pub typical_load: Option<f64>,
}

/// Where the latest activity stands among the attempts at its route.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WidgetRouteStanding {
    pub route_name: String,
    /// The route screen's rank among comparable attempts, one a strict record
    pub rank: Option<u32>,
    /// Timed comparable attempts in the activity's direction, itself included
    pub attempt_count: u32,
    /// Seconds behind the route record, zero for the record itself
    pub time_delta_seconds: Option<i32>,
    /// Moving time of every other comparable attempt, oldest first
    pub prior_attempt_seconds: Vec<u32>,
}
