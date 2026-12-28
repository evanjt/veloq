//! Activity Detail Batch Types.

use super::*;

/// One activity's portion of a single section, delta+varint encoded.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionTrace {
    /// Section the trace belongs to
    pub section_id: String,
    /// Delta+varint encoded coordinates of the activity's portion
    #[serde(with = "crate::remote::bytes")]
    pub encoded_coords: Vec<u8>,
}

/// A route or section an activity matched, and whether the athlete excluded
/// the activity from it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityMembership {
    /// `"route"` or `"section"`.
    pub kind: String,
    pub id: String,
    /// The name it is shown under, `None` while it has none.
    pub name: Option<String>,
    /// For a route, the match row's flag. For a section, whether no counted
    /// pass remains: an activity with only some laps excluded is not
    /// excluded, that state is per lap.
    pub excluded: bool,
}

/// Where an activity's stored weather came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiWeatherSource {
    /// The weather series intervals.icu holds for the activity.
    IntervalsIcu,
}

/// The bounds of an activity's stored weather series. Each figure is `None`
/// when its series is not stored; none is filled in from another.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityWeather {
    /// Lowest air temperature.
    /// Unit: degree_celsius.
    pub temp_min: Option<f64>,
    /// Highest air temperature.
    /// Unit: degree_celsius.
    pub temp_max: Option<f64>,
    /// Lowest feels-like temperature.
    /// Unit: degree_celsius.
    pub feels_like_min: Option<f64>,
    /// Highest feels-like temperature.
    /// Unit: degree_celsius.
    pub feels_like_max: Option<f64>,
    /// Lowest wind speed.
    /// Unit: metre_per_second.
    pub wind_min: Option<f64>,
    /// Highest wind speed.
    /// Unit: metre_per_second.
    pub wind_max: Option<f64>,
    /// Highest wind gust.
    /// Unit: metre_per_second.
    pub gust_max: Option<f64>,
    /// The direction the wind blows from, the vector mean of the bearings, in [0, 360).
    /// `None` when the highest wind is zero or no bearing is stored.
    /// Unit: degree.
    pub wind_from: Option<f64>,
    /// The source stamped on the activity's series.
    pub source: FfiWeatherSource,
}

/// All data needed to paint the activity detail screen in one call.
/// Replaces a fan-out that grew one trace extraction per matched section.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityDetailData {
    /// Exercise groups for this activity, with best sets and rest intervals.
    pub exercise_groups: Vec<FfiExerciseGroup>,
    /// The volume record a strength session set, in the words of the push
    /// it sends. None for any other sport, for a session that set none, and
    /// before the app has stored its notification templates.
    pub strength_record: Option<String>,
    /// Whether this lift the phone recorded is paired with a recording of it
    /// from elsewhere, and the recordings of its day it could be paired with.
    /// None for an activity the phone did not record and for any other sport.
    pub lift_pairing: Option<crate::persistence::lift_pairing::FfiLiftPairing>,
    /// The sets a watch's file holds past the phone's, while the athlete has
    /// not answered for that file. None for any other activity.
    pub watch_question: Option<crate::persistence::lift_pairing::FfiWatchQuestion>,
    /// This activity's addition to the daily fitness, fatigue and form loads.
    pub fitness_impact: Option<FfiActivityFitnessImpact>,
    /// The fitness step this activity caused, in the unit it is stated in: a
    /// ride's eFTP in watts, a run's or swim's critical speed in metres per
    /// second. None when it moved nothing.
    pub fitness_step: Option<crate::persistence::fitness::derivations::ActivityFitnessStep>,
    /// What the notification this activity produced claimed and the figures
    /// behind it, as the run recorded them. None when no entry reached the
    /// tray for it.
    pub notification_claim: Option<crate::push::FfiNotificationClaim>,
    /// Total activities held by the engine
    /// Unit: count.
    pub activity_count: u32,
    /// Whether the engine holds this activity's track. The map then draws the
    /// line from the engine's `veloq-geo` URL rather than receiving it as text;
    /// without one it is sent inline from the streams.
    pub has_gps_track: bool,
    /// Whether the FIT export has something to write for this activity: timed samples,
    /// with or without a track, or strength sets.
    pub has_samples: bool,
    /// Whether the stored track has no times, so the FIT export waits for them to download.
    pub track_without_times: bool,
    /// Where the FIT file comes from: the kept original or a rebuilt file. `None` when the
    /// export hands out no file.
    pub fit_source: Option<crate::persistence::export::FitSource>,
    /// The source the kept original came from, set exactly when `fit_source` is `Kept`, so the
    /// export sheet names where the file the athlete will get was recorded.
    pub fit_kept_from: Option<crate::persistence::SourceKind>,
    /// Total sections held by the engine
    /// Unit: count.
    pub section_count: u32,
    /// The route group this activity belongs to, if it meets the caller's
    /// minimum. At most one: the screen asks which group holds this activity,
    /// so the catalogue was what it searched rather than what it needed.
    pub route_groups: Vec<FfiRouteGroup>,
    /// The stored signature of that group's representative activity, delta+varint
    /// encoded: the line the Routes tab draws over the map. Empty when the
    /// activity is in no group or the representative has no signature.
    #[serde(with = "crate::remote::bytes")]
    pub representative_signature: Vec<u8>,
    /// Visible sections this activity traverses, most-visited first.
    ///
    /// The light record: the screen draws the line, the name and the counts
    /// and never reads the member list, which on a 30-section activity was
    /// several hundred id strings lifted across JSI on the mount.
    pub matched_sections: Vec<FfiSectionWithPolyline>,
    /// Visible custom sections naming this activity that `matched_sections`
    /// does not already carry. Not the whole custom catalogue: the screen
    /// filtered it to exactly this on the far side of the call.
    pub custom_sections: Vec<FfiSection>,
    /// One entry per (section, direction) this activity encountered
    pub encounters: Vec<FfiSectionEncounter>,
    /// Every route and visible section this activity matched, with whether the
    /// athlete took it out of that one. The matched lists above leave an
    /// excluded pass out, so this is the only place one still shows.
    pub memberships: Vec<FfiActivityMembership>,
    /// Section indicators and route highlights for this activity
    pub highlights: FfiActivityHighlightsBundle,
    /// Cards on the Sections tab: one per section in `encounters`, whatever
    /// directions it was crossed in.
    /// Unit: count.
    pub section_card_count: u32,
    /// This activity's portion of every section it matches
    pub section_traces: Vec<FfiSectionTrace>,
    /// Sections where this activity currently holds the best record
    pub pr_section_ids: Vec<String>,
    /// What a map sheet previews of this page: its record sections and times.
    pub preview: FfiActivityPreview,
    /// The max HR this activity's heart rate is read against: the top of its
    /// own zones, then the sport setting for its type, then 190. The stat card
    /// and the zones chart both divide by it.
    /// Unit: beat_per_minute.
    pub max_hr: f64,
    /// Which of those `max_hr` came from, so a screen can tell the athlete's
    /// own maximum from the default.
    pub max_hr_source: FfiMaxHrSource,
    /// The heart rate zone bands for this activity and the time in each, from
    /// the same resolver live recording classifies with. Empty when the
    /// activity has no heart rate time to show.
    pub hr_zones: Vec<FfiHrZoneBand>,
    /// The summary stored with the activity, read whether or not its streams
    /// were ever fetched.
    pub summary: FfiActivitySummary,
    /// The power zone bands in watts for this activity and the time in each,
    /// from its own zones and FTP. Empty when the activity has no power zone
    /// time or no zones to place it in.
    pub power_zones: Vec<FfiPowerZoneBand>,
    /// Seconds spent in the heart rate zones, the total of `hr_zones`. Zero
    /// when the activity has none.
    /// Unit: second.
    pub hr_zone_seconds: f64,
    /// Seconds spent in the power zones, the total of `power_zones`. Zero
    /// when the activity has none.
    /// Unit: second.
    pub power_zone_seconds: f64,
    /// Section changes whose ledger rows name this activity, newest first.
    pub ledger_changes: Vec<crate::persistence::sections::history::ActivityLedgerChange>,
    /// The one year and all time best efforts this activity holds or held,
    /// all time first, from the history Veloq keeps of each best's holders.
    pub best_efforts: Vec<crate::persistence::fitness::bests_seen::FfiActivityBest>,
    /// Route changes whose history rows name this activity, newest first. The
    /// quiet rows and each route's baseline are left out.
    pub route_changes: Vec<crate::FfiActivityRouteChange>,
    /// Whether detection has changed a section of this activity: `Pending`
    /// until detection has processed it, then `Changed` when a change names
    /// it and `Unchanged` when none does.
    pub change_state: FfiActivityChangeState,
    /// The sections `ledger_changes` names, each counted once.
    /// Unit: count.
    pub changed_section_count: u32,
    /// The intervals.icu id a web link may name. None for a demo row and for
    /// a recording no server has named, which have no page there.
    pub intervals_id: Option<String>,
    /// A pool swim's lengths, rests, SWOLF and per-stroke totals. None for
    /// every sport but `Swim`.
    pub pool_swim: Option<FfiPoolSwim>,
    /// The fault the last sync met readying this activity, which the screen
    /// marks with a retry. None when its last readying was clean.
    pub sync_failure: Option<crate::persistence::activity_sync_failures::ActivitySyncFailure>,
    /// Set when intervals.icu holds this activity but does not serve it to
    /// apps, which is why its figures are empty. None for a served activity.
    pub held_back: Option<crate::persistence::activity_held_back::ActivityHeldBack>,
    /// What the engine makes of the activity as a stub, with the Garmin key's
    /// presence judged: the update, the connector, or nothing. NotStub for a
    /// served activity.
    pub stub: crate::net::garmin_swap::FfiStubVerdict,
    /// Whether the stored track failed its check and no original or source
    /// holds it, so the ride has no line it can draw.
    pub lost_track: bool,
    /// Whether a kept original of this ride fails its check against its digest. The
    /// ride's rows are intact and the FIT export builds a file from them.
    pub original_unreadable: bool,
    /// The kinds of the stored series that failed their check and that no
    /// original or source holds.
    pub lost_series: Vec<String>,
    /// The source the ride's holders name it by, so the screen can say so.
    pub provenance: crate::persistence::SourceKind,
    /// The app that wrote the health session the ride was made from, as the
    /// store named it: a package on Android, a bundle id on iOS. None for any
    /// other source, and when the store named no app.
    pub provenance_writer: Option<String>,
    /// Whether the athlete hid this activity from the heatmap. It stays in
    /// every list, statistic and section and on its own map.
    pub heatmap_hidden: bool,
    /// Set when the climb shown is the one the device recorded in place of the
    /// map-corrected figure intervals.icu sent. None for any other activity.
    pub replaced_climb: Option<crate::persistence::recorded_climbs::ReplacedClimb>,
    /// The name, sport, description and effort the athlete set, and what the
    /// source says for each, which the edit sheet shows for a cleared field.
    pub edits: crate::persistence::activity_edits::ActivityEdits,
    /// The labels the athlete put on the activity, as the library spells
    /// them, in the order they were added.
    pub labels: Vec<String>,
    /// Each step of the plan the recording followed, planned beside done, in
    /// the plan's order. Empty for an activity that kept no step log, which is
    /// never lined up with its plan by its laps.
    pub plan_steps: Vec<crate::persistence::plan_step_logs::FfiStepRow>,
    /// The held plan entry the activity answers, `None` when it answers none
    /// or its entry is not held.
    pub plan_entry: Option<crate::persistence::week_plan::ActivityPlanEntry>,
    /// Why the activity's pairing stays in Veloq while the exchange is on,
    /// `None` when it is off or nothing stays.
    pub plan_stay: Option<crate::persistence::week_plan::FfiPlanStay>,
    /// Whether a regional orthophoto covers any of the activity's ground. None
    /// when the activity has no bounds or no imagery providers are registered.
    pub imagery_sharp: Option<bool>,
    /// The bearing and pitch the activity's 3D picture is drawn at, the one the
    /// feed card carries. None until the engine has chosen them.
    pub terrain_pose: Option<crate::persistence::terrain_pose::FfiTerrainPose>,
    /// The same, chosen for a tall window that docks the data as a side panel.
    pub terrain_pose_panel: Option<crate::persistence::terrain_pose::FfiTerrainPose>,
    /// The screen's cards and chart lanes in the order the athlete's layout
    /// draws them, hidden ones included. A `lane_` block is shown when the
    /// athlete chose that lane; with none shown the screen draws the sport's
    /// own default lane.
    pub blocks: Vec<FfiLayoutBlock>,
    /// The source that gave the load and other scored figures. None when the
    /// ride holds none.
    pub figures_origin: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// The source that gave the time in each zone. None when Veloq binned them
    /// from the streams and when the ride holds none.
    pub zones_origin: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// The source that gave the sample series, as `figures_origin` reads.
    pub series_origin: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// Whether Veloq worked out the sample series.
    pub series_computed_here: bool,
    /// The weather the stored weather series hold for this activity. `None`
    /// when the store holds no weather row for it.
    pub weather: Option<FfiActivityWeather>,
    /// Whether intervals.icu has served a body for this ride, which alone
    /// carries strain, heart rate recovery and weather.
    pub server_figures: bool,
    /// Each part of the ride a source gave, with that source, so the page can
    /// name where each came from when more than one gave something. A part
    /// Veloq worked out is not listed.
    pub supplied_parts: Vec<FfiSuppliedPart>,
    /// Each series a second recording filled where the ride held none, with
    /// the source it was read from, so the page can name it beside the source
    /// of the rest. A series the ride's own source gave is not listed.
    pub filled_series: Vec<FfiFilledSeries>,
    /// The "Where it is" row's line, cut from the same read as its sheet.
    pub places_summary: crate::persistence::screens::places::FfiPlacesSummary,
}

/// One series of a ride that a second recording filled.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFilledSeries {
    /// The stream kind: `heartrate`, `watts`, `cadence` and so on.
    pub kind: String,
    /// The source that recorded it.
    pub source: crate::persistence::library_sources::FfiSourceKind,
    /// The seconds the recording was shifted to line up with the ride.
    /// Unit: second.
    pub lag_secs: f64,
}

/// One part of a ride and the source that gave it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSuppliedPart {
    /// `track`, `series`, `laps`, `figures`, `zones`, `strength` or `body`.
    pub part: String,
    pub source: crate::persistence::library_sources::FfiSourceKind,
}

/// An activity the athlete hid from the heatmap, as the list that shows it
/// again names it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHeatmapHiddenActivity {
    pub activity_id: String,
    pub name: String,
    pub sport_type: String,
    /// Unix timestamp (seconds since epoch)
    pub date: f64,
}

/// Where a pool swim's lengths stand, read from its FIT file. The
/// discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiPoolSwimState {
    /// The file has not been read yet: no verdict is stored for it.
    Owed = 1,
    /// The file was read and its lengths are stored.
    Read = 2,
    /// Settled with no lengths: upstream has no file, the file carries none,
    /// or the decoder refused it.
    NoLengths = 3,
}

/// The unit a pool is measured in, inferred from its length. The
/// discriminants start at one so no member is falsy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum FfiPoolUnit {
    Metres = 1,
    Yards = 2,
}

/// A pool swim's lengths as the activity detail screen paints them.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPoolSwim {
    pub state: FfiPoolSwimState,
    /// The pool length in metres, whichever unit the device showed.
    /// Unit: metre.
    pub pool_length_m: Option<f64>,
    /// The unit the pool is measured in. Metres when the length is unknown.
    pub pool_unit: FfiPoolUnit,
    /// Every length in file order, rests in place. Empty unless `Read`.
    pub lengths: Vec<FfiPoolLength>,
    /// One per stroke swum, in the order each stroke first appears, over the
    /// active lengths alone.
    pub stroke_totals: Vec<FfiPoolStrokeTotal>,
}

/// One length of the pool, or one rest.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPoolLength {
    /// The length's place in the file, from zero, rests counted.
    /// Unit: index.
    pub index: u32,
    /// False for a rest, which the device records as an idle length.
    pub active: bool,
    /// The FIT SwimStroke number. None for a rest or an unrecorded stroke.
    /// Unit: code.
    pub stroke: Option<u8>,
    /// A locale key naming the stroke (`freestyle`, `breaststroke`, ...),
    /// `unknown` for an active length with no stroke. None for a rest.
    pub stroke_key: Option<String>,
    /// Seconds from the push-off to the wall, or the rest's duration.
    /// Unit: second.
    pub elapsed_secs: Option<f64>,
    /// Unit: count.
    pub strokes: Option<u16>,
    /// Metres per second over the pool length. None for a rest.
    /// Unit: metre_per_second.
    pub speed_mps: Option<f64>,
    /// `speed_mps` as pace per 100 m and per 100 yd, as text with no unit.
    /// None for a rest and for a speed with no pace.
    pub pace: Option<FfiPaceText>,
    /// Elapsed seconds plus strokes. None for a rest or a length with no
    /// stroke count or no time.
    /// Unit: swolf.
    pub swolf: Option<f64>,
}

/// One stroke's share of a pool swim, over its active lengths.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPoolStrokeTotal {
    /// Unit: code.
    pub stroke: Option<u8>,
    pub stroke_key: String,
    /// Unit: count.
    pub lengths: u32,
    /// Lengths times the pool length. None when the pool length is unknown.
    /// Unit: metre.
    pub distance_m: Option<f64>,
    /// Unit: second.
    pub elapsed_secs: f64,
    /// Distance over time. None when either is unknown or zero.
    /// Unit: metre_per_second.
    pub speed_mps: Option<f64>,
    /// `speed_mps` as pace per 100 m and per 100 yd, as text with no unit.
    pub pace: Option<FfiPaceText>,
    /// The mean SWOLF of the lengths that have one.
    /// Unit: swolf.
    pub avg_swolf: Option<f64>,
}

/// The summary intervals.icu stored with an activity. Each field is `None`
/// when the activity carries no positive value for it.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivitySummary {
    /// Moving time in seconds
    /// Unit: second.
    pub moving_time: Option<f64>,
    /// Elapsed time in seconds, pauses and stops included
    /// Unit: second.
    pub elapsed_time: Option<f64>,
    /// Average speed in m/s
    /// Unit: metre_per_second.
    pub average_speed: Option<f64>,
    /// Max speed in m/s
    /// Unit: metre_per_second.
    pub max_speed: Option<f64>,
    /// The speed the activity screen shows as its average: distance over
    /// moving time, else `average_speed`, which is often over elapsed time.
    /// Unit: metre_per_second.
    pub shown_average_speed: Option<f64>,
    /// `shown_average_speed` as pace text per kilometre (per 100 m for a
    /// swim), no unit. `None` for a sport read as a speed.
    pub shown_average_pace_metric_text: Option<String>,
    /// `shown_average_speed` as pace text per mile (per 100 yd for a swim).
    pub shown_average_pace_imperial_text: Option<String>,
    /// `max_speed` as pace text per kilometre (per 100 m for a swim), no unit.
    /// `None` for a sport read as a speed.
    pub max_pace_metric_text: Option<String>,
    /// `max_speed` as pace text per mile (per 100 yd for a swim).
    pub max_pace_imperial_text: Option<String>,
    /// Average cadence in `cadence_unit`: steps a minute on foot, where
    /// intervals.icu stores strides
    /// Unit: FfiCadenceUnit.
    pub average_cadence: Option<f64>,
    /// The unit this sport's cadence is shown in, here and in its stream
    pub cadence_unit: FfiCadenceUnit,
}

/// The unit a sport's cadence is shown in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiCadenceUnit {
    /// Crank revolutions a minute, and the stored cycles of a sport no list names.
    Rpm,
    /// Steps a minute, twice the strides intervals.icu stores.
    StepsPerMinute,
    /// Strokes a minute, as stored.
    StrokesPerMinute,
}

/// Whether detection has changed a section of an activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiActivityChangeState {
    /// Detection has not processed the activity yet, so "nothing changed" is not known.
    Pending,
    /// Detection processed it and no change names it.
    Unchanged,
    /// At least one section change names it.
    Changed,
}

/// Where an activity's max HR came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiMaxHrSource {
    /// The top bound of the activity's own heart rate zones.
    ActivityZones,
    /// The `max_hr` of the athlete's sport settings for the activity's type.
    SportSettings,
    /// The max HR the athlete's own activity files carry for the sport, on its date.
    File,
    /// Neither carries one, so the value is the engine's default.
    Default,
    /// The max HR another connected source, such as a Garmin account, gave
    /// for the sport, on its date.
    Connector,
}

/// An activity's contribution against a rest day, before display rounding.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityFitnessImpact {
    /// Unit: tss.
    pub fitness: f64,
    /// Unit: tss.
    pub fatigue: f64,
    /// Unit: tss.
    pub form: f64,
    /// The fitness time constant in days in effect on the activity's date
    /// Unit: day.
    pub fitness_days: u32,
    /// The fatigue time constant in days in effect on the activity's date
    /// Unit: day.
    pub fatigue_days: u32,
}

/// One heart rate zone of a saved activity.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHrZoneBand {
    /// Zone number, from 1
    /// Unit: index.
    pub zone: u32,
    /// Lower edge in bpm, 0 for zone 1
    /// Unit: beat_per_minute.
    pub min_bpm: u32,
    /// Upper edge in bpm
    /// Unit: beat_per_minute.
    pub max_bpm: u32,
    /// Seconds spent in the zone
    /// Unit: second.
    pub seconds: f64,
    /// Share of the total time in zones, 0 to 100
    /// Unit: percent.
    pub percent: f64,
    /// The share as a whole percent, the bands' shares totalling 100
    /// Unit: percent.
    pub share: u32,
}

/// One power zone of a saved activity.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPowerZoneBand {
    /// Zone number, from 1
    /// Unit: index.
    pub zone: u32,
    /// Lower edge in watts, 0 for zone 1
    /// Unit: watt.
    pub min_watts: u32,
    /// Upper edge in watts, absent for the open top zone
    /// Unit: watt.
    pub max_watts: Option<u32>,
    /// Seconds spent in the zone
    /// Unit: second.
    pub seconds: f64,
    /// Share of the total time in zones, 0 to 100
    /// Unit: percent.
    pub percent: f64,
    /// The share as a whole percent, the bands' shares totalling 100
    /// Unit: percent.
    pub share: u32,
}
