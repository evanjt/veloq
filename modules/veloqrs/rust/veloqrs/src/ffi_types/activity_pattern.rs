//! Activity Pattern Types.

use super::*;

/// One untyped calendar event payload, keyed by id and day.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCalendarEventBody {
    pub event_id: String,
    /// Event day as epoch seconds.
    pub date: f64,
    pub raw: String,
}

/// One untyped activity payload, keyed by id and start time. Demo seeding
/// writes these; a live sync writes them from the same shape.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityBody {
    pub activity_id: String,
    /// Start time as epoch seconds.
    pub date: f64,
    /// The untyped intervals.icu activity payload.
    pub raw: String,
}

/// What the library knows of an activity it no longer opens: what it was
/// called and when it started, from the rows that outlive the body. Each is
/// `None` when nothing held it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityGone {
    pub name: Option<String>,
    pub sport_type: Option<String>,
    /// The local start day, as `YYYY-MM-DD`.
    pub start_day: Option<String>,
    /// Metres.
    pub distance: Option<f64>,
    /// When it was removed, or when its details were found lost, as epoch
    /// seconds.
    /// Unit: epoch_second.
    pub at: Option<f64>,
    /// Why it was removed: `gone_at_intervals`, `deleted_in_health_store` or
    /// `removed_in_veloq`. `None` for a removal that predates the history row.
    pub cause: Option<String>,
}

/// What the detail screen finds under an activity id.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiActivityRead {
    /// The activity is held, and this is its record.
    Held { record: FfiActivityRecord },
    /// The library removed it, so no download will bring it back.
    Removed { gone: FfiActivityGone },
    /// Its stored details failed their check and no copy is left to repair
    /// them from.
    DetailsLost { gone: FfiActivityGone },
    /// Nothing is stored, or a repair is still owed: a download may fill it.
    NotHeld,
}

/// One stored activity as the detail screen reads it, typed from the body
/// intervals.icu sent. A figure the body does not carry is `None`; the three
/// the screen always draws are zero instead, as a manual entry sends them.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityRecord {
    /// The key the body is stored under, which is the id the screen asked for.
    pub id: String,
    /// Whether the body is the detail form rather than the list row, which
    /// lacks most of the figures below until the detail fetch replaces it.
    pub is_detail: bool,
    pub name: Option<String>,
    /// The sport as the body names it, absent when it names none.
    pub sport_type: Option<String>,
    /// The wall-clock start, as stored.
    pub start_date_local: Option<String>,
    pub description: Option<String>,
    pub device_name: Option<String>,
    /// Seconds.
    /// Unit: second.
    pub moving_time: u32,
    /// Metres.
    /// Unit: metre.
    pub distance: f64,
    /// Metres climbed.
    /// Unit: metre.
    pub elevation_gain: f64,
    /// Beats per minute.
    /// Unit: beat_per_minute.
    pub avg_hr: Option<f64>,
    /// Unit: beat_per_minute.
    pub max_hr: Option<f64>,
    /// Watts.
    /// Unit: watt.
    pub avg_power: Option<f64>,
    /// Unit: watt.
    pub max_power: Option<f64>,
    /// Kilocalories.
    /// Unit: kilocalorie.
    pub calories: Option<f64>,
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// Intensity factor as a percentage.
    /// Unit: percent.
    pub intensity: Option<f64>,
    /// The FTP the activity was scored against, and the eFTP it estimated.
    /// Unit: watt.
    pub ftp: Option<f64>,
    /// Unit: watt.
    pub eftp: Option<f64>,
    /// Unit: trimp.
    pub trimp: Option<f64>,
    /// Unit: point.
    pub strain_score: Option<f64>,
    /// Heart rate recovery, the drop in beats per minute.
    /// Unit: beat_per_minute.
    pub hr_recovery: Option<f64>,
    /// Unit: ratio.
    pub efficiency_factor: Option<f64>,
    /// Aerobic decoupling in percent, `None` when intervals.icu stored no
    /// finite value.
    /// Unit: percent.
    pub decoupling: Option<f64>,
    /// Whether the temperatures below include intervals.icu's weather.
    pub has_weather: bool,
    /// Degrees Celsius from the weather.
    /// Unit: degree_celsius.
    pub weather_temp: Option<f64>,
    /// Degrees Celsius from the device's own sensor.
    /// Unit: degree_celsius.
    pub sensor_temp: Option<f64>,
    /// Degrees Celsius, from whichever of its names the body carries.
    /// Unit: degree_celsius.
    pub feels_like: Option<f64>,
    /// Metres a second.
    /// Unit: metre_per_second.
    pub wind_speed: Option<f64>,
    /// The stream kinds intervals.icu holds for the activity.
    pub stream_types: Vec<String>,
}

/// The rows of a sample library, in the shapes the stores take them, for the
/// widgets to draw while no account is signed in. The strength sets are not
/// carried: the engine holds the demo corpus that a sample's strength
/// activities settle from.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSampleLibrary {
    pub athlete_json: String,
    pub sport_settings_json: String,
    pub wellness: Vec<crate::persistence::wellness::WellnessRow>,
    pub activities: Vec<FfiActivityBody>,
}

/// The family a sport is drawn and filtered in, in stack order. The feed's
/// chips and the map's counts are one per family, and Other takes every
/// sport no family lists, so a sport nobody listed still answers to a chip.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSportFamily {
    Ride,
    Winter,
    Run,
    Water,
    Foot,
    Strength,
    Other,
}

impl FfiSportFamily {
    pub const ALL: [Self; 7] = [
        Self::Ride,
        Self::Winter,
        Self::Run,
        Self::Water,
        Self::Foot,
        Self::Strength,
        Self::Other,
    ];

    /// The one family a sport is in.
    pub fn of(sport: &str) -> Self {
        let name = crate::sport::sport_family(sport);
        Self::ALL
            .into_iter()
            .find(|family| family.name() == name)
            .unwrap_or(Self::Other)
    }

    /// The family's name in `sport::FAMILIES`.
    pub fn name(self) -> &'static str {
        match self {
            Self::Ride => "Ride",
            Self::Winter => "Winter",
            Self::Run => "Run",
            Self::Water => "Water",
            Self::Foot => "Foot",
            Self::Strength => "Strength",
            Self::Other => "Other",
        }
    }
}

/// What the feed reads: the stored bodies in a window, narrowed by a search
/// and a sport chip, then paged. The match runs before the page is taken,
/// because the feed's own windows hold a few months and a search has to reach
/// every activity the library holds.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityBodiesQuery {
    /// Inclusive start time in epoch seconds. None reaches the oldest.
    pub oldest_ts: Option<f64>,
    /// Inclusive start time in epoch seconds. None reaches the newest.
    pub newest_ts: Option<f64>,
    /// Case-insensitive substring of the activity's name or sport. Empty
    /// matches everything.
    pub needle: String,
    /// An empty list matches every sport; otherwise any selected family matches.
    pub sport_families: Vec<FfiSportFamily>,
    pub offset: u32,
    /// None returns every match from the offset on.
    pub limit: Option<u32>,
    /// Inclusive lower bound on distance in metres. None is unbounded.
    pub min_distance: Option<f64>,
    /// Inclusive upper bound on distance in metres. None is unbounded.
    pub max_distance: Option<f64>,
    /// Inclusive lower bound on moving time in seconds. None is unbounded.
    pub min_moving_time: Option<u32>,
    /// Inclusive upper bound on moving time in seconds. None is unbounded.
    pub max_moving_time: Option<u32>,
    /// The order of the whole match before the page is cut. None is newest
    /// first.
    pub sort: Option<FfiFeedSort>,
    /// The figure, sport, device and flag filters, all of which a row passes.
    pub filters: FfiFeedFilters,
}

/// A stored figure a feed filter bounds. A row that lacks the figure fails a
/// bound on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFeedFigure {
    /// Metres climbed.
    Climb,
    Load,
    AverageHeartRate,
    MaxHeartRate,
    AveragePower,
    NormalisedPower,
    Intensity,
    /// Metres per second.
    AverageSpeed,
    Cadence,
    Calories,
    /// Degrees Celsius, the weather's reading or else the sensor's.
    Temperature,
    /// Seconds.
    ElapsedTime,
    /// The effort the athlete rated.
    Effort,
    Feel,
    /// Metres climbed per kilometre travelled. An activity under a kilometre,
    /// or with no distance or no climb, has none.
    ClimbPerKm,
}

impl FfiFeedFigure {
    pub const ALL: [Self; 15] = [
        Self::Climb,
        Self::Load,
        Self::AverageHeartRate,
        Self::MaxHeartRate,
        Self::AveragePower,
        Self::NormalisedPower,
        Self::Intensity,
        Self::AverageSpeed,
        Self::Cadence,
        Self::Calories,
        Self::Temperature,
        Self::ElapsedTime,
        Self::Effort,
        Self::Feel,
        Self::ClimbPerKm,
    ];

    /// The body keys that hold the figure, the first present one winning.
    pub(crate) fn body_keys(self) -> &'static [&'static str] {
        match self {
            Self::Climb | Self::ClimbPerKm => &["total_elevation_gain"],
            Self::Load => &["icu_training_load"],
            Self::AverageHeartRate => &["average_heartrate"],
            Self::MaxHeartRate => &["max_heartrate"],
            Self::AveragePower => &["icu_average_watts"],
            Self::NormalisedPower => &["icu_weighted_avg_watts"],
            Self::Intensity => &["icu_intensity"],
            Self::AverageSpeed => &["average_speed"],
            Self::Cadence => &["average_cadence"],
            Self::Calories => &["calories"],
            Self::Temperature => &["average_weather_temp", "average_temp"],
            Self::ElapsedTime => &["elapsed_time"],
            Self::Effort => &["icu_rpe"],
            Self::Feel => &["feel"],
        }
    }
}

/// The sum of one figure over a set of activities and how many of them
/// carried it, so a total never reads a missing figure as zero.
#[derive(Debug, Clone, Copy, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedSum {
    /// In the figure's own unit.
    pub sum: f64,
    /// Unit: count.
    pub rows: u32,
}

/// The totals over the activities a feed filter matches, or over a list of
/// ids.
#[derive(Debug, Clone, Copy, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedTotals {
    /// Activities in the set, whether or not they carry a figure.
    /// Unit: count.
    pub count: u32,
    /// Unit: metre.
    pub distance: FfiFeedSum,
    /// Unit: second.
    pub moving_time: FfiFeedSum,
    /// Unit: second.
    pub elapsed_time: FfiFeedSum,
    /// Unit: metre.
    pub climb: FfiFeedSum,
    pub load: FfiFeedSum,
    /// Unit: kilocalorie.
    pub calories: FfiFeedSum,
}

/// The totals of one label over a match.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedLabelTotal {
    /// The label as the library spells it.
    pub label: String,
    pub totals: FfiFeedTotals,
}

/// The totals of a match grouped by label. An activity with two labels is in
/// both groups, so the groups do not add up to `total`, which counts each
/// activity of the match once.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedLabelTotals {
    pub total: FfiFeedTotals,
    /// One group per label the match carries, most activities first.
    pub labels: Vec<FfiFeedLabelTotal>,
    /// The activities of the match with no label.
    pub unlabelled: FfiFeedTotals,
}

/// A yes-or-no fact about an activity a feed filter asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFeedFlag {
    Indoor,
    HasPower,
    HasHeartRate,
    /// The activity recorded a `latlng` stream.
    HasTrack,
    HiddenFromHeatmap,
    /// The last sync failed on it, or it is a stub the server does not serve.
    NeedsAttention,
    /// The activity carries at least one of the athlete's labels.
    Labelled,
}

/// A bound on one figure, inclusive at either end. None is unbounded.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedFigureRange {
    pub figure: FfiFeedFigure,
    pub min: Option<f64>,
    pub max: Option<f64>,
}

/// A flag and the answer a row must give: `wanted` true keeps the activities
/// the flag holds for, false the ones it does not.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedFlagFilter {
    pub flag: FfiFeedFlag,
    pub wanted: bool,
}

/// What a feed read narrows by beyond the window, the search, the sport
/// families and the size bounds. Empty lists narrow nothing.
#[derive(
    Debug, Clone, Default, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedFilters {
    pub figures: Vec<FfiFeedFigureRange>,
    /// Exact sport names as the body carries them; any listed one matches.
    pub sports: Vec<String>,
    /// Exact device names; any listed one matches.
    pub devices: Vec<String>,
    pub flags: Vec<FfiFeedFlagFilter>,
    /// The athlete's labels; an activity carrying any listed one matches. A
    /// label is compared on its folded key, so case and spacing do not
    /// matter.
    #[serde(default)]
    pub labels: Vec<String>,
    /// Only the rides the import run with this id stored, those stored beside
    /// a candidate among them. None narrows nothing.
    /// Unit: identifier.
    #[serde(default)]
    pub import_run: Option<u32>,
}

impl FfiFeedFilters {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.figures.is_empty()
            && self.sports.is_empty()
            && self.devices.is_empty()
            && self.flags.is_empty()
            && self.labels.is_empty()
            && self.import_run.is_none()
    }
}

impl FfiActivityBodiesQuery {
    /// Whether any distance or moving-time bound is set.
    pub(crate) fn has_size_bounds(&self) -> bool {
        self.min_distance.is_some()
            || self.max_distance.is_some()
            || self.min_moving_time.is_some()
            || self.max_moving_time.is_some()
    }

    /// Whether a distance in metres and a moving time in seconds sit inside
    /// every bound set. A value the activity lacks fails any bound on it.
    pub(crate) fn admits_size(&self, distance: Option<f64>, moving_time: Option<f64>) -> bool {
        fn within<T: PartialOrd + Copy>(value: Option<T>, min: Option<T>, max: Option<T>) -> bool {
            if min.is_none() && max.is_none() {
                return true;
            }
            value.is_some_and(|v| min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m))
        }
        within(distance, self.min_distance, self.max_distance)
            && within(
                moving_time,
                self.min_moving_time.map(f64::from),
                self.max_moving_time.map(f64::from),
            )
    }
}

/// How a search of the athlete's account ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRemoteSearchStatus {
    /// The account answered; `rows` holds what the library lacks.
    Found,
    /// Neither a name nor a whole date range was set, so nothing was asked.
    NoQuery,
    /// No signed-in account, or one whose source has no search.
    Unavailable,
    /// The request was refused or did not reach the account.
    Failed,
}

/// One activity of the athlete's account that the library does not hold.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRemoteActivity {
    /// The server's id, which `sync_activity_detail` downloads the activity by.
    pub id: String,
    pub name: String,
    pub sport_type: String,
    /// The local start as the server sends it, `YYYY-MM-DDTHH:MM:SS`.
    pub start_date_local: String,
    /// Metres, absent when the server sent none.
    pub distance: Option<f64>,
    /// Seconds, absent when the server sent none.
    pub moving_time: Option<f64>,
}

/// The answer to a search of the athlete's account.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRemoteActivitySearch {
    pub status: FfiRemoteSearchStatus,
    /// Newest first.
    pub rows: Vec<FfiRemoteActivity>,
    /// How many rows the account answered with, before the library's own and
    /// the filter's were taken out.
    pub fetched: u32,
    /// Whether the account answered with as many as it will, so it may hold
    /// more matches than `fetched`.
    pub capped: bool,
}

impl FfiRemoteActivitySearch {
    pub(crate) fn without_rows(status: FfiRemoteSearchStatus) -> Self {
        Self {
            status,
            rows: Vec::new(),
            fetched: 0,
            capped: false,
        }
    }
}

/// The first and last stored start, which the feed's first page needs and
/// the filter ranges do not. Both are absent on an empty library.
#[derive(Debug, Clone, Copy, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedDateSpan {
    /// Epoch seconds of the earliest stored start.
    /// Unit: epoch_second.
    pub oldest_ts: Option<f64>,
    /// Epoch seconds of the latest stored start.
    /// Unit: epoch_second.
    pub newest_ts: Option<f64>,
}

/// The span of the library the feed's filter bars draw across: the first and
/// last start, and the shortest and longest distance and moving time. Every
/// field is absent when nothing answers it, so an empty library draws no bar.
///
/// The dates reach every stored activity. A distance or a time bound takes
/// only the positive values, so a session with neither (a strength session,
/// say) does not pull a minimum to zero.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedFilterBounds {
    /// Epoch seconds of the earliest stored start.
    /// Unit: epoch_second.
    pub oldest_ts: Option<f64>,
    /// Epoch seconds of the latest stored start.
    /// Unit: epoch_second.
    pub newest_ts: Option<f64>,
    /// Metres, over the activities with a positive distance.
    /// Unit: metre.
    pub min_distance: Option<f64>,
    /// Metres, over the activities with a positive distance.
    /// Unit: metre.
    pub max_distance: Option<f64>,
    /// Seconds, over the activities with a positive moving time.
    /// Unit: second.
    pub min_moving_time: Option<f64>,
    /// Seconds, over the activities with a positive moving time.
    /// Unit: second.
    pub max_moving_time: Option<f64>,
    /// The lowest and highest of each [`FfiFeedFigure`] some activity holds,
    /// so a picker offers only what the library has. A figure no activity
    /// holds is absent.
    pub figures: Vec<FfiFeedFigureBounds>,
    /// Every sport the library holds, most activities first.
    pub sports: Vec<FfiFeedFacet>,
    /// Every device the library holds, most activities first.
    pub devices: Vec<FfiFeedFacet>,
    /// Every label the library holds, most activities first.
    pub labels: Vec<FfiFeedFacet>,
}

/// The lowest and highest value one figure takes across the library.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedFigureBounds {
    pub figure: FfiFeedFigure,
    pub min: f64,
    pub max: f64,
}

/// One value a picker offers, with how many activities hold it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedFacet {
    pub value: String,
    /// Unit: count.
    pub count: u32,
}

/// The column a feed read orders by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiFeedSortKey {
    Date,
    Distance,
    MovingTime,
    ElevationGain,
    TrainingLoad,
    Name,
    AverageHeartRate,
    MaxHeartRate,
    AveragePower,
    MaxPower,
    NormalisedPower,
    Intensity,
    AverageSpeed,
    MaxSpeed,
    Cadence,
    Calories,
    Temperature,
    ElapsedTime,
    Effort,
    Feel,
}

/// A column and a direction. A row with no value in the column comes last
/// whichever way it runs.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedSort {
    pub key: FfiFeedSortKey,
    pub descending: bool,
}

/// What the skyline's zones are measured against.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSkylineBasis {
    Power,
    HeartRate,
}

/// Seconds spent in one zone, or in one step of the skyline.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSkylineZone {
    /// 1 to 7, Z1 the easiest.
    ///
    /// Unit: index.
    pub zone: u32,
    /// Unit: second.
    pub seconds: u32,
}

/// An activity's skyline, decoded from the stored bytes.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSkyline {
    pub basis: FfiSkylineBasis,
    /// The steps in the order the activity ran them, zone clamped to 1 to 7.
    pub intervals: Vec<FfiSkylineZone>,
    /// Seconds in each zone the skyline visits, easiest first, zones with no
    /// time left out.
    pub zones: Vec<FfiSkylineZone>,
}

/// What one feed card draws, typed from the stored body.
///
/// Built from the body rather than `activity_metrics`, which files a body
/// with no sport as a ride and keeps heart rate and power as whole numbers.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedCard {
    /// The row key the body is stored under. A route or a fetch names the
    /// activity by this, never by the body's own `id`, which for an uploaded
    /// recording is the server's id rather than the row's.
    pub id: String,
    /// The intervals.icu id a web link may name. None for a demo row and for
    /// a recording no server has named.
    pub intervals_web_id: Option<String>,
    /// The sport as the body carries it. None when it names none.
    pub sport_type: Option<String>,
    /// Empty when the body has none.
    pub name: String,
    /// The wall-clock start as the body carries it, with no zone. Empty when
    /// the body has none.
    pub start_date_local: String,
    /// Metres.
    /// Unit: metre.
    pub distance: Option<f64>,
    /// Seconds.
    /// Unit: second.
    pub moving_time: Option<f64>,
    /// Metres climbed.
    /// Unit: metre.
    pub elevation_gain: Option<f64>,
    /// Beats per minute.
    /// Unit: beat_per_minute.
    pub avg_hr: Option<f64>,
    /// Watts.
    /// Unit: watt.
    pub avg_power: Option<f64>,
    /// Training load, in TSS.
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// Kilocalories.
    /// Unit: kilocalorie.
    pub calories: Option<f64>,
    pub has_weather: bool,
    /// Degrees Celsius.
    /// Unit: degree_celsius.
    pub average_weather_temp: Option<f64>,
    /// The skyline intervals.icu stored, decoded. None when the body has none
    /// or its bytes do not read.
    pub skyline: Option<FfiSkyline>,
    /// Whether the activity recorded a `latlng` stream.
    pub has_gps: bool,
    /// Whether the activity recorded an `altitude` stream, which makes a zero
    /// climb a measurement rather than a missing one.
    pub has_altitude: bool,
    /// The source the ride is named by, as the ride screen names it.
    pub source: crate::persistence::library_sources::FfiSourceKind,
    /// The fault the last sync met readying this activity, which the card
    /// marks with a retry. None when its last readying was clean.
    pub sync_failure: Option<crate::persistence::activity_sync_failures::ActivitySyncFailure>,
    /// Whether the activity is a stub intervals.icu does not serve, and what
    /// the card offers for it.
    pub stub: crate::net::garmin_swap::FfiStubVerdict,
    /// Whether the athlete hid the activity from the heatmap. The detail
    /// record carries the same flag; a list that offers a bulk hide marks the
    /// rows it hid from this one.
    pub heatmap_hidden: bool,
    /// Whether a watch's file holds sets the phone's lift lacks and the athlete
    /// has not answered for them, which the card marks.
    pub watch_question_open: bool,
    /// The labels the athlete put on the activity, as the library spells
    /// them, in the order they were added.
    pub labels: Vec<String>,
    /// Whether a regional orthophoto covers any of the activity's ground, so a
    /// surface choosing between imagery and the basemap knows the imagery is
    /// sharp there. None when the activity has no bounds or no imagery
    /// providers are registered.
    pub imagery_sharp: Option<bool>,
    /// Metres per second.
    /// Unit: metre_per_second.
    pub average_speed: Option<f64>,
    /// The average as pace per kilometre or per 100 m, for a sport read as a
    /// pace. None for any other sport and for a speed with no pace.
    pub average_pace_metric_text: Option<String>,
    /// The average as pace per mile or per 100 yd, for a sport read as a pace.
    pub average_pace_imperial_text: Option<String>,
    /// Metres per second.
    /// Unit: metre_per_second.
    pub max_speed: Option<f64>,
    /// Beats per minute.
    /// Unit: beat_per_minute.
    pub max_hr: Option<f64>,
    /// Watts.
    /// Unit: watt.
    pub max_power: Option<f64>,
    /// Watts.
    /// Unit: watt.
    pub normalised_power: Option<f64>,
    /// Intensity factor as a percentage.
    /// Unit: percent.
    pub intensity: Option<f64>,
    /// The average cadence, in `cadence_unit`.
    /// Unit: varies.
    pub cadence: Option<f64>,
    /// `spm` for a foot sport, `rpm` otherwise. None when there is no
    /// cadence.
    pub cadence_unit: Option<String>,
    /// Seconds.
    /// Unit: second.
    pub elapsed_time: Option<f64>,
    /// The effort the athlete rated.
    /// Unit: point.
    pub effort: Option<f64>,
    /// How the athlete rated the activity felt.
    /// Unit: point.
    pub feel: Option<f64>,
    pub device_name: Option<String>,
    /// The source that gave the load and the other scored figures. None when
    /// Veloq worked them out, and when the ride holds none.
    pub figures_origin: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// Whether Veloq worked the load and the other scored figures out on the
    /// phone from the activity's streams.
    pub computed_here: bool,
    /// The bearing and pitch the activity's 3D picture is drawn at, once the
    /// engine has chosen them. None until then, and after the track changes.
    pub terrain_pose: Option<crate::persistence::terrain_pose::FfiTerrainPose>,
    /// The same, chosen for a tall window that docks the data as a side panel.
    pub terrain_pose_panel: Option<crate::persistence::terrain_pose::FfiTerrainPose>,
}

/// One page of feed cards, newest first, with the count of everything the
/// query matched.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiFeedCardsPage {
    pub cards: Vec<FfiFeedCard>,
    /// Every stored activity the query matched, not only this page.
    pub matched_count: u32,
    pub has_more: bool,
}

/// One activity's display name, for a caller that holds ids and has to draw
/// something an athlete recognises. Only the ids the engine knows are
/// answered, so the caller falls back to the id itself.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiActivityName {
    pub activity_id: String,
    pub name: String,
    /// Start time as epoch seconds, so a caller can order what it draws.
    /// Unit: epoch_second.
    pub date: f64,
}

/// One sport's contribution to a day's load, as intervals.icu's `sportInfo`
/// carries it. The fitness chart's daily load bar is the sum of these.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSportLoad {
    /// The sport the entry stands for, as the API spells it ("Ride", "Run").
    pub sport_group: Option<String>,
    /// Unit: tss.
    pub load: Option<f64>,
}

/// One stored wellness day, typed. This is what the wellness and fitness
/// screens read: every field they render, and nothing else.
///
/// The untyped body stays in the `raw` column for the Rust-side eFTP
/// derivation, which reads fields no screen does. It no longer crosses the
/// FFI, so no screen parses JSON to draw a chart.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessDay {
    /// ISO-8601 YYYY-MM-DD
    /// Unit: iso_date.
    pub date: String,
    /// Chronic training load.
    /// Unit: tss.
    pub ctl: Option<f64>,
    /// Acute training load.
    /// Unit: tss.
    pub atl: Option<f64>,
    /// Change in `ctl` over the week to the day.
    /// Unit: tss_per_week.
    pub ramp_rate: Option<f64>,
    /// Heart rate variability.
    /// Unit: millisecond.
    pub hrv: Option<f64>,
    /// Unit: beat_per_minute.
    pub resting_hr: Option<f64>,
    /// Unit: kilogram.
    pub weight: Option<f64>,
    /// Unit: second.
    pub sleep_secs: Option<f64>,
    /// Unit: point.
    pub sleep_score: Option<f64>,
    /// Unit: point.
    pub soreness: Option<i32>,
    /// Unit: point.
    pub fatigue: Option<i32>,
    /// Unit: point.
    pub stress: Option<i32>,
    /// Unit: point.
    pub mood: Option<i32>,
    /// Unit: point.
    pub motivation: Option<i32>,
    /// Empty for a day synced before the body column existed, and for a day
    /// the API sent no per-sport breakdown for.
    pub sport_load: Vec<FfiSportLoad>,
    /// `veloq` for a day whose fitness, fatigue and ramp rate Veloq folded
    /// from its own loads, `intervals+veloq` for a served day that also holds
    /// Veloq's share of the rides intervals.icu does not serve, absent for a
    /// day intervals.icu served alone.
    pub source: Option<String>,
    /// The source each group of this day's figures came from. Absent where
    /// the day holds none of the group, and for load Veloq computed, which
    /// `load_computed` says.
    pub load_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    pub hrv_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    pub resting_hr_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    pub weight_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    pub sleep_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// Body fat, steps and VO2max travel with their own groups; this names
    /// the body fat's source.
    pub body_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// What the day's HRV was measured by (`rmssd`, `sdnn`). Absent when the
    /// source names none.
    pub hrv_method: Option<String>,
    /// Whether the day's load is Veloq's own, folded from its activities.
    pub load_computed: bool,
    /// Unit: count.
    pub steps: Option<f64>,
    pub steps_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// Millilitres of oxygen a kilogram a minute.
    /// Unit: varies.
    pub vo2max: Option<f64>,
    pub vo2max_source: Option<crate::persistence::library_sources::FfiSourceKind>,
    /// Unit: percent.
    pub body_fat: Option<f64>,
    /// What Garmin measured of the day, shown whenever Garmin is among the
    /// athlete's connectors and holds any of it. Apart from `stress`, which
    /// is the athlete's own how-you-felt score.
    pub garmin: Option<FfiGarminFigures>,
}

/// The figures only Garmin's key serves, read from its stored daily summary.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGarminFigures {
    /// Average stress of the day, 0 to 100.
    /// Unit: point.
    pub stress: Option<f64>,
    /// The day's highest Body Battery, 0 to 100.
    /// Unit: point.
    pub body_battery: Option<f64>,
    /// Average waking respiration, in breaths a minute.
    /// Unit: varies.
    pub respiration: Option<f64>,
    /// Average blood oxygen saturation.
    /// Unit: percent.
    pub pulse_ox: Option<f64>,
}

/// The stored wellness days of a window and whether the window was pulled.
///
/// An empty `days` is either a window the account holds nothing in or one the
/// device never downloaded, and the charts drawing it said the same for both.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessDays {
    /// Oldest first.
    pub days: Vec<FfiWellnessDay>,
    pub coverage: crate::RangeCoverage,
    /// Beside `days`, one per day: form in the unit the athlete reads it in,
    /// rounded fitness less rounded fatigue, or that as a percentage of
    /// rounded fitness under `form_as_percent`. Absent on a day missing a
    /// load, and under the percentage on a day whose fitness rounds to zero.
    /// Unit: tss_or_percent.
    pub form: Vec<Option<f64>>,
    /// Beside `form`, the zone each day's form falls in: `highRisk`,
    /// `optimal`, `greyZone`, `fresh` or `transition`. Absent where `form` is.
    pub form_zone: Vec<Option<String>>,
    /// Beside `form`, each day's form as printed: the signed whole figure,
    /// with a percent sign under `form_as_percent`. Absent where `form` is.
    pub form_text: Vec<Option<String>>,
    /// Beside `form`, each day's absolute TSB as printed whatever the
    /// setting: rounded fitness less rounded fatigue, signed. Absent on a day
    /// missing a load.
    pub tsb_text: Vec<Option<String>>,
    /// Beside `days`, each day's fitness as printed: the whole figure `form`
    /// is taken from. Absent on a day with no fitness.
    pub fitness_text: Vec<Option<String>>,
    /// Beside `days`, each day's fatigue as printed, rounded as fitness is.
    /// Absent on a day with no fatigue.
    pub fatigue_text: Vec<Option<String>>,
    /// Whether `form` is a percentage of fitness rather than absolute TSB,
    /// from the athlete's `icu_form_as_percent`.
    pub form_as_percent: bool,
    /// Where the form zones change in either unit, lowest first: below the
    /// first is high risk, then optimal, grey zone, fresh, and from the last
    /// transition.
    /// Unit: percent.
    pub form_zone_edges: Vec<f64>,
}

/// Sparkline payload for the SummaryCard: rounded integer arrays, oldest
/// first, forward-filled where needed so renderers produce continuous lines.
/// Empty arrays mean "not enough data" (TS renders `undefined` / skips).
#[derive(Debug, Clone, serde::Serialize, uniffi::Record, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfiWellnessSparklines {
    /// Unit: tss.
    pub fitness: Vec<i32>,
    /// Unit: tss.
    pub fatigue: Vec<i32>,
    /// Unit: tss.
    pub form: Vec<i32>,
    /// Beside `form`, one per day: the zone that day's form falls in on the
    /// athlete's denominator, each day against its own fitness. Absent on a
    /// day with no fitness under the percentage setting. Empty with `form`.
    pub form_zone: Vec<Option<String>>,
    /// Beside `form`, one per day: that day's form as printed in the
    /// athlete's unit. Absent where `form_zone` is. Empty with `form`.
    pub form_text: Vec<Option<String>>,
    /// Unit: millisecond.
    pub hrv: Vec<i32>,
    /// Unit: beat_per_minute.
    pub rhr: Vec<i32>,
    /// Beside `hrv`, one per day: whether that day had a reading of its own
    /// or carries an earlier one forward. A scrub reads it so a filled day is
    /// not labelled with a value that was measured on another. Empty with
    /// `hrv`.
    pub hrv_read: Vec<bool>,
    /// The same for `rhr`.
    pub rhr_read: Vec<bool>,
    /// Last plotted fitness minus the first. `None` under two values.
    /// Unit: tss.
    pub fitness_delta: Option<i32>,
    /// Indices into `fitness` of the days fitness rose over the day before by
    /// more than one CTL point.
    /// Unit: index.
    pub fitness_rise_days: Vec<u32>,
    /// Beside `fitness`, to one decimal, for drawing. Whole numbers step on a
    /// plot ten points tall, while the printed value and the change come from
    /// `fitness`. Empty with `fitness`.
    /// Unit: tss.
    pub fitness_line: Vec<f64>,
    /// The same for `fatigue`.
    /// Unit: tss.
    pub fatigue_line: Vec<f64>,
    /// The limits fitness's own plot draws between, from `fitness_line`.
    /// Absent with no fitness.
    pub fitness_scale: Option<FfiPlotScale>,
    /// The limits fatigue's own plot draws between, from `fatigue_line`.
    pub fatigue_scale: Option<FfiPlotScale>,
    /// The limits HRV's plot draws between, from `hrv`.
    pub hrv_scale: Option<FfiPlotScale>,
}

/// The limits one measure's plot draws between, in that measure's unit. A
/// plot that does not start at zero prints both, so it says how tall it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiPlotScale {
    /// Unit: varies.
    pub low: i32,
    /// Unit: varies.
    pub high: i32,
    /// Halfway between, present only where it is a whole number.
    /// Unit: varies.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mid: Option<i32>,
}

/// HRV trend summary over a trailing window. `label` is the i18n key suffix
/// ("trendingUp" | "stable" | "trendingDown") - TS resolves translations.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiHrvTrend {
    pub label: String,
    /// Which rule produced `label`: `halves` for the window's two halves
    /// moving apart by more than their own scatter, `lastTwoDays` for the
    /// override fired by two consecutive readings below the window mean and
    /// apart from the readings before them. Both can say
    /// `trendingDown` and they are not the same claim.
    pub reason: String,
    /// Unit: millisecond.
    pub avg: f64,
    /// Unit: millisecond.
    pub latest: f64,
    /// Unit: count.
    pub data_points: u32,
    pub sparkline: Vec<FfiSeriesPoint>,
    /// Epoch seconds where the later half of the window starts, the split the
    /// `halves` rule judged. Absent for `lastTwoDays`, which judges no split.
    /// Unit: epoch_second.
    pub window_split: Option<f64>,
    /// The latest day against the window's average, in the window's own
    /// standard deviations. Absent where the window has no spread.
    /// Unit: standard_deviation.
    pub signal_delta: Option<f64>,
    /// The sources that gave the readings the trend used, by name. More than
    /// one means the window is mixed.
    pub sources: Vec<crate::persistence::library_sources::FfiSourceKind>,
    /// The HRV method of those readings, `rmssd` or `sdnn`. Absent when the
    /// days carry none.
    pub method: Option<String>,
}

/// Ranked sections for one sport, paired with the sport label. One element
/// per input sport in `get_ranked_sections_batch`.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRankedSectionsBySport {
    pub sport_type: String,
    pub sections: Vec<FfiRankedSection>,
}
