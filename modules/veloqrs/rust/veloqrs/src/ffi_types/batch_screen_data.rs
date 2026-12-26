//! Batch Screen Data Types.

use serde::{Deserialize, Serialize};
use tracematch::Bounds;

/// Group summary with the representative polyline for the Routes screen.
/// One list read carries every line, so a row asks for none of its own.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiGroupWithPolyline {
    pub group_id: String,
    pub representative_id: String,
    /// Unit: count.
    pub activity_count: u32,
    pub custom_name: Option<String>,
    #[serde(default, with = "crate::remote::bounds::option")]
    pub bounds: Option<Bounds>,
    /// Distance in meters (from representative activity's metrics)
    /// Unit: metre.
    pub distance_meters: f64,
    /// Delta+varint encoded coordinates
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
    /// All sport types present in this group's activities
    pub sport_types: Vec<String>,
    /// Moving time in seconds of the fastest attempt not excluded from the
    /// route, `None` when no attempt has a time.
    /// Unit: second.
    pub best_time: Option<f64>,
    /// Distance from the athlete's position to the route's start, the figure
    /// the Nearby order sorts by, or to the centre of its bounds when no start
    /// is stored. `None` without a position or without either.
    /// Unit: metre.
    pub nearby_distance_meters: Option<f64>,
    /// The median moving time of the route's counted attempts in the chosen
    /// sport families, `None` when none counts.
    /// Unit: second.
    pub usual_time_s: Option<f64>,
    /// The representative's climb by the feed's climb rule, the figure the
    /// climb filters judge. `None` when it has no climb.
    /// Unit: metre.
    pub climb_meters: Option<f64>,
    /// The start of the newest counted attempt in the chosen sport families,
    /// in epoch seconds on the athlete's wall clock. `None` when none counts.
    /// Unit: second.
    pub last_date: Option<f64>,
}

/// A section as the regional map draws it: a line, a colour key and a label.
///
/// The map used to take the whole `FfiSection` for this, which clones
/// `activity_ids`, one `activity_portions` record per traversal and the point
/// density per section, then converted every portion in JavaScript and threw all
/// of it away. These are the six fields the map actually reads.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiMapSection {
    pub id: String,
    /// The live name when the section has one, so the caller needs no overlay read.
    pub name: Option<String>,
    /// Every sport whose included outings have taken the section, sorted.
    pub sport_types: Vec<String>,
    /// Traversals, one per pass.
    /// Unit: count.
    pub visit_count: u32,
    /// Unit: metre.
    pub distance_meters: f64,
    /// climb, descent, rolling, flat or loop; None when nothing says. With the
    /// grade below, this is what the auto-generated label is built from, so the
    /// map's names do not change when it stops taking the whole record.
    pub klass: Option<String>,
    /// Steepest grade (%) held over 300 m of the slice.
    /// Unit: percent.
    pub max_grade_percent: Option<f64>,
    /// Start of the newest included, complete traversal; None when it has none.
    /// Unit: epoch_second.
    pub last_date: Option<f64>,
    /// Delta+varint encoded coordinates, as every other track leaves the engine.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
}

/// A retired section as the old-versus-new map draws it: the ledger's record
/// of it and its newest stored line that decodes.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRetiredMapSection {
    pub section: crate::persistence::sections::RetiredSection,
    /// Delta+varint encoded coordinates; `None` when no stored version decodes.
    #[serde(with = "crate::remote::bytes::option")]
    pub encoded_polyline: Option<Vec<u8>>,
}

/// A catalogue row as the old-versus-new map draws it, hidden rows included.
/// A row whose line will not decode has nothing to draw and is left out.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiCurrentMapSection {
    pub id: String,
    pub name: Option<String>,
    pub is_user_defined: bool,
    pub pinned: bool,
    /// Disabled, or hidden behind the section `superseded_by` names.
    pub hidden: bool,
    pub superseded_by: Option<String>,
    /// Its stored length.
    /// Unit: metre.
    pub distance_meters: f64,
    /// Traversals, one per pass.
    /// Unit: count.
    pub visit_count: u32,
    /// Delta+varint encoded coordinates.
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
}

/// Why a retired section and a catalogue row are shown together.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiRetiredPairLink {
    /// The ledger's `into` chain from the retired section ends at the row.
    Ledger,
    /// The row is hidden behind the retired section's id.
    Supersedes,
    /// The two lines share ground.
    Ground,
}

/// One retired section set against one catalogue row.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRetiredMapPair {
    pub retired_id: String,
    pub current_id: String,
    pub link: FfiRetiredPairLink,
    /// The larger of the two coverage fractions, for a `Ground` pair only.
    /// Unit: ratio.
    pub overlap: Option<f64>,
}

/// Everything the old-versus-new sections map draws, in one read.
#[derive(Debug, Clone, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRetiredMapData {
    pub retired: Vec<FfiRetiredMapSection>,
    pub current: Vec<FfiCurrentMapSection>,
    pub pairs: Vec<FfiRetiredMapPair>,
    /// The engine is still working out which lines share ground, so a line
    /// whose ground pairs are owed lists only its ledger and supersedes links.
    pub pairs_pending: bool,
}

/// Section summary with embedded polyline for the Routes screen.
/// Carries each section's line so the screen needs no per-section read.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionWithPolyline {
    pub id: String,
    pub section_type: String,
    pub name: Option<String>,
    /// Unit: count.
    pub visit_count: u32,
    /// Unit: metre.
    pub distance_meters: f64,
    /// Unit: count.
    pub activity_count: u32,
    /// Unit: ratio.
    pub confidence: f64,
    pub scale: Option<String>,
    #[serde(default, with = "crate::remote::bounds::option")]
    pub bounds: Option<Bounds>,
    /// Delta+varint encoded coordinates
    #[serde(with = "crate::remote::bytes")]
    pub encoded_polyline: Vec<u8>,
    /// Every sport whose included outings have taken the section, sorted.
    pub sport_types: Vec<String>,
    pub is_user_defined: bool,
    pub disabled: bool,
    pub superseded_by: Option<String>,
    /// Unit: metre.
    pub elevation_gain_m: Option<f64>,
    /// Unit: metre.
    pub elevation_loss_m: Option<f64>,
    /// Unit: percent.
    pub avg_grade_percent: Option<f64>,
    /// Unit: percent.
    pub max_grade_percent: Option<f64>,
    pub klass: Option<String>,
    /// The vertical the row prints, chosen once by
    /// `sections::shown_elevation`: the loss for a descent, the gain for a
    /// climb, the larger side otherwise, and none under 10 m. The climb bound
    /// reads this figure.
    /// Unit: metre.
    pub elevation_m: Option<f64>,
    /// Whether `elevation_m` is the loss rather than the gain.
    pub elevation_is_loss: bool,
    pub is_lift: bool,
    /// Unit: point.
    pub rank_score: Option<f64>,
    /// Unit: point.
    pub sport_rank_score: Option<f64>,
    /// The section's record was set on its most recent outing. The feed card
    /// and the activity plot both mark a record; this is the same fact keyed by
    /// section, so the sections list can mark it too.
    pub latest_is_record: bool,
    /// `latest_is_record`, and that latest outing started no more than the
    /// recent record window before now. Never true when `latest_is_record` is
    /// false.
    pub latest_is_recent_record: bool,
    /// What the wellness card can say: `found` for a link that clears the
    /// correction, `enough` for attempts enough to tell there is none. Set only
    /// when the query asked for the marks.
    pub wellness_link: Option<String>,
    /// Faster or slower in the selected sport, or the sport with most visits.
    /// Unit: code.
    pub trend: Option<i8>,
    /// Great-circle distance from the athlete's position to the centre of the
    /// section's bounds, the figure the Nearby order sorts by. `None` without
    /// a position or without bounds.
    /// Unit: metre.
    pub nearby_distance_meters: Option<f64>,
    /// The fastest timed, complete pass in the selected sport, or in every
    /// sport when none is selected. `None` when no pass is timed.
    /// Unit: second.
    pub best_time_secs: Option<f64>,
    /// Start of the newest timed, complete pass, in the same sport scope.
    /// Unit: epoch_second.
    pub last_attempt: Option<f64>,
}

/// Where one section sits in the catalogue's riding areas: the area it rides in,
/// ranked by the traversals its sections hold, and whether the section is in the
/// first band, the fewest sections that together hold half the catalogue's traversals.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiSectionArea {
    pub section_id: String,
    /// Position of the area when areas are ordered by traversals, 0 first.
    /// Unit: count.
    pub area_rank: u32,
    /// The locality at least two of the area's named sections share. `None`
    /// leaves the screen to name the area.
    pub area_name: Option<String>,
    /// Traversals over every section of the area.
    /// Unit: count.
    pub area_traversals: u32,
    /// Sections the area holds.
    /// Unit: count.
    pub area_sections: u32,
    pub in_first_band: bool,
    /// The athlete gave the section a name; false when its title is the engine's handle.
    pub has_typed_name: bool,
}

/// The order the routes list is in. `Nearby` is the engine's own distance
/// ranking, which is why the order is an argument rather than something the
/// list redoes after it has been paged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiGroupSort {
    Nearby,
    Activities,
    Distance,
    Name,
}

impl FfiGroupSort {
    /// Whether the order runs high to low when the query names no direction:
    /// the biggest and longest first, the nearest and the first name first.
    pub fn descending_by_default(self) -> bool {
        matches!(self, Self::Activities | Self::Distance)
    }
}

/// The order the sections list is in. `Signature` is the engine's
/// interestingness percentile, pooled or within one sport.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSectionSort {
    Nearby,
    Signature,
    Visits,
    Distance,
    Name,
    /// Fastest best time first.
    Best,
    /// Most recent attempt first.
    Last,
    /// The most climbed first, on the figure the row prints
    /// (`FfiSectionWithPolyline::elevation_m`): the loss for a descent. A
    /// section with none sorts last.
    Gain,
    /// The steepest average grade first, signed, so a climb leads and a descent
    /// trails. A section with no grade sorts last.
    Grade,
}

impl FfiSectionSort {
    /// Whether the order runs high to low when the query names no direction:
    /// the most visited, highest ranked, longest and most recent first, the
    /// nearest, fastest and first name first.
    pub fn descending_by_default(self) -> bool {
        matches!(
            self,
            Self::Signature | Self::Visits | Self::Distance | Self::Last | Self::Gain | Self::Grade
        )
    }
}

/// The kind of section the list is narrowed to, as the engine classes it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Enum)]
#[serde(rename_all = "camelCase")]
pub enum FfiSectionKind {
    Climb,
    Descent,
}

impl FfiSectionKind {
    /// The class a section row carries for this kind.
    pub fn klass(self) -> &'static str {
        match self {
            Self::Climb => "climb",
            Self::Descent => "descent",
        }
    }
}

/// The four kinds the sections list can hide, and the recent-record narrowing.
/// Each kind is true when it is hidden, which is how the screen holds them.
/// `recent_record_days` above zero keeps only the sections that hold a record
/// set inside that many days, judged as the insights read judges its recent
/// records with `recent_record_min_outings`; zero keeps every section.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct FfiSectionFilters {
    pub hide_custom: bool,
    pub hide_auto: bool,
    pub hide_disabled: bool,
    pub hide_unaccepted: bool,
    /// Keeps only the shown auto sections the athlete has not accepted, the
    /// subset the review counter counts.
    pub only_unaccepted: bool,
    /// Unit: day.
    pub recent_record_days: u32,
    /// Unit: count.
    pub recent_record_min_outings: u32,
    /// Keeps only the sections whose wellness card can say something: a link
    /// that clears the correction, or enough attempts to tell there is none.
    pub only_wellness_links: bool,
    /// Marks each row with what its wellness card can say, without narrowing
    /// the list.
    pub mark_wellness_links: bool,
    /// Keeps only the sections whose arrow points one way: `1` the ones getting
    /// faster, `-1` the ones getting slower, `0` every section. The verdict is
    /// the one the row's arrow shows, so a section with no arrow matches
    /// neither.
    /// Unit: code.
    pub trend_filter: i8,
    /// Least distance from the athlete to the section's start, inclusive. Read
    /// as the row's distance is read, and ignored while the athlete has no
    /// position.
    /// Unit: metre.
    pub min_away_m: Option<f64>,
    /// Most distance from the athlete to the section's start, inclusive. Ignored
    /// while the athlete has no position.
    /// Unit: metre.
    pub max_away_m: Option<f64>,
    /// Shortest section kept, inclusive.
    /// Unit: metre.
    pub min_length_m: Option<f64>,
    /// Longest section kept, inclusive.
    /// Unit: metre.
    pub max_length_m: Option<f64>,
    /// Keeps only the sections last done at most this many days ago, in the
    /// chosen sport when one is chosen. A section never done is dropped.
    /// Unit: day.
    pub max_days_since_last: Option<u32>,
    /// Least climb kept, inclusive, on the figure the row prints
    /// (`FfiSectionWithPolyline::elevation_m`). A section with none fails.
    /// Unit: metre.
    pub min_climb_m: Option<f64>,
    /// Most climb kept, inclusive.
    /// Unit: metre.
    pub max_climb_m: Option<f64>,
    /// Least average grade kept, inclusive, signed: below 0 is a descent. A
    /// section with no grade fails.
    /// Unit: percent.
    pub min_grade_percent: Option<f64>,
    /// Most average grade kept, inclusive, signed.
    /// Unit: percent.
    pub max_grade_percent: Option<f64>,
    /// Keeps only the sections of this kind. A section with no class fails.
    pub kind: Option<FfiSectionKind>,
}

impl FfiSectionFilters {
    /// Whether any narrowing past the hidden kinds and the recent-record window
    /// is set, which a list read in a stored order cannot apply.
    pub fn narrows_by_range(&self) -> bool {
        self.trend_filter != 0
            || self.min_away_m.is_some()
            || self.max_away_m.is_some()
            || self.min_length_m.is_some()
            || self.max_length_m.is_some()
            || self.max_days_since_last.is_some()
            || self.min_climb_m.is_some()
            || self.max_climb_m.is_some()
            || self.min_grade_percent.is_some()
            || self.max_grade_percent.is_some()
            || self.kind.is_some()
    }
}

/// What narrows the routes list past the search and the minimum, all optional
/// and applied over the whole library before the page is cut. A range keeps
/// both ends. The sport families and the months are judged on the same
/// attempt: a route matches Run with January only when one counted attempt is
/// a run in January. An excluded attempt and an attempt with no moving time
/// are not counted.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct FfiRouteFilters {
    /// Least distance from the athlete to the route's start, inclusive.
    /// Ignored while the athlete has no position.
    /// Unit: metre.
    pub min_away_m: Option<f64>,
    /// Most distance from the athlete to the route's start, inclusive.
    /// Ignored while the athlete has no position.
    /// Unit: metre.
    pub max_away_m: Option<f64>,
    /// Shortest route kept, by the representative's distance, inclusive.
    /// Unit: metre.
    pub min_length_m: Option<f64>,
    /// Longest route kept, inclusive.
    /// Unit: metre.
    pub max_length_m: Option<f64>,
    /// Least usual time, inclusive. A route with no usual time is dropped.
    /// Unit: second.
    pub min_usual_time_s: Option<f64>,
    /// Most usual time, inclusive.
    /// Unit: second.
    pub max_usual_time_s: Option<f64>,
    /// The months of the year, `1` to `12`, in any year. Empty is every month.
    /// Unit: month.
    pub months: Vec<u32>,
    /// The sport families kept. Empty is every family.
    pub sport_families: Vec<crate::FfiSportFamily>,
    /// Least climb of the representative activity, inclusive, by the feed's
    /// climb rule. A route with no climb fails.
    /// Unit: metre.
    pub min_climb_m: Option<f64>,
    /// Most climb of the representative activity, inclusive.
    /// Unit: metre.
    pub max_climb_m: Option<f64>,
    /// Least climb per kilometre of the representative, inclusive. A route
    /// with no climb, or under a kilometre long, fails.
    /// Unit: metre_per_kilometre.
    pub min_climb_per_km: Option<f64>,
    /// Most climb per kilometre of the representative, inclusive.
    /// Unit: metre_per_kilometre.
    pub max_climb_per_km: Option<f64>,
}

impl FfiRouteFilters {
    /// Whether any narrowing is set, which a list read in a stored order
    /// cannot apply.
    pub fn narrows(&self) -> bool {
        self.min_away_m.is_some()
            || self.max_away_m.is_some()
            || self.min_length_m.is_some()
            || self.max_length_m.is_some()
            || self.min_usual_time_s.is_some()
            || self.max_usual_time_s.is_some()
            || !self.months.is_empty()
            || !self.sport_families.is_empty()
            || self.min_climb_m.is_some()
            || self.max_climb_m.is_some()
            || self.min_climb_per_km.is_some()
            || self.max_climb_per_km.is_some()
    }
}

/// The two figures the entry points to the retired screen gate on, read
/// without the routes screen read around them.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, uniffi::Record,
)]
#[serde(rename_all = "camelCase")]
pub struct FfiRetiredCounts {
    /// Sections the ledger lists as retired, a record restore's pending states
    /// included. Unit: count.
    pub ledger: u32,
    /// Of those, the ones that hold an `archived` row. Unit: count.
    pub archived: u32,
}

/// Everything the Routes screen asks for in one call. The order, the search and
/// the filters are arguments because they have to be applied before the page is
/// taken: a sort over the page returns the longest route of the first fifty,
/// not of the library.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct FfiRoutesScreenQuery {
    /// Unit: count.
    pub group_limit: u32,
    /// Unit: count.
    pub group_offset: u32,
    /// Unit: count.
    pub section_limit: u32,
    /// Unit: count.
    pub section_offset: u32,
    /// Unit: count.
    pub min_group_activity_count: u32,
    pub group_sort: FfiGroupSort,
    /// Whether the group order runs high to low. `None` is the order's own
    /// direction (`FfiGroupSort::descending_by_default`).
    pub group_descending: Option<bool>,
    /// Case-insensitive substring of the group name. Empty matches everything.
    pub group_search: String,
    pub section_sort: FfiSectionSort,
    /// Whether the section order runs high to low. `None` is the order's own
    /// direction (`FfiSectionSort::descending_by_default`). A section with no
    /// rank stays last in either direction, and a removed section follows every
    /// shown one.
    pub section_descending: Option<bool>,
    /// Case-insensitive substring of the section name. Empty matches everything.
    pub section_search: String,
    pub section_filters: FfiSectionFilters,
    pub route_filters: FfiRouteFilters,
    /// Keeps the groups whose members include this sport. A group is in every
    /// sport any member was recorded in, so a mixed route shows under each.
    pub group_sport_type: Option<String>,
    /// Keeps the sections taken in this sport, and makes `Signature` read the
    /// within-sport percentile rather than the pooled one.
    pub section_sport_type: Option<String>,
    /// Unit: degree.
    pub user_lat: f64,
    /// Unit: degree.
    pub user_lng: f64,
}

impl FfiRoutesScreenQuery {
    fn has_user_location(&self) -> bool {
        self.user_lat.is_finite() && self.user_lng.is_finite()
    }

    /// The group order the read applies and whether it runs high to low.
    /// `Nearby` with no place to measure from is the count order, as the list
    /// always read it.
    pub(crate) fn group_order(&self) -> (FfiGroupSort, bool) {
        let sort = match self.group_sort {
            FfiGroupSort::Nearby if !self.has_user_location() => FfiGroupSort::Activities,
            sort => sort,
        };
        let descending = self
            .group_descending
            .unwrap_or_else(|| sort.descending_by_default());
        (sort, descending)
    }

    /// The section order the read applies and whether it runs high to low.
    /// `Nearby` with no place to measure from is the visit order.
    pub(crate) fn section_order(&self) -> (FfiSectionSort, bool) {
        let sort = match self.section_sort {
            FfiSectionSort::Nearby if !self.has_user_location() => FfiSectionSort::Visits,
            sort => sort,
        };
        let descending = self
            .section_descending
            .unwrap_or_else(|| sort.descending_by_default());
        (sort, descending)
    }
}

impl Default for FfiRoutesScreenQuery {
    /// The screen's own defaults: a page of fifty in the order the lists open
    /// in, nothing searched and nothing hidden.
    fn default() -> Self {
        Self {
            group_limit: 50,
            group_offset: 0,
            section_limit: 50,
            section_offset: 0,
            min_group_activity_count: 0,
            group_sort: FfiGroupSort::Activities,
            group_descending: None,
            group_search: String::new(),
            section_sort: FfiSectionSort::Visits,
            section_descending: None,
            section_search: String::new(),
            section_filters: FfiSectionFilters {
                hide_custom: false,
                hide_auto: false,
                hide_disabled: false,
                hide_unaccepted: false,
                only_unaccepted: false,
                recent_record_days: 0,
                recent_record_min_outings: 0,
                only_wellness_links: false,
                mark_wellness_links: false,
                ..Default::default()
            },
            route_filters: FfiRouteFilters::default(),
            group_sport_type: None,
            section_sport_type: None,
            user_lat: f64::NAN,
            user_lng: f64::NAN,
        }
    }
}

/// All data needed by the Routes screen in a single FFI call.
/// Supports pagination via limit/offset for groups and sections.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiRoutesScreenData {
    /// Unit: count.
    pub activity_count: u32,
    /// How many routes the minimum activity count leaves, before the search and
    /// the sport narrow them. A group ridden once is not a route, so it is not
    /// counted here.
    /// Unit: count.
    pub group_count: u32,
    /// Unit: count.
    pub section_count: u32,
    /// Unit: epoch_second.
    pub oldest_date: Option<f64>,
    /// Unit: epoch_second.
    pub newest_date: Option<f64>,
    pub groups: Vec<FfiGroupWithPolyline>,
    pub sections: Vec<FfiSectionWithPolyline>,
    /// Whether more groups are available beyond the current page
    pub has_more_groups: bool,
    /// Whether more sections are available beyond the current page
    pub has_more_sections: bool,
    /// Whether route groups need recomputation (stale after activity removal)
    pub groups_dirty: bool,
    /// What keeps the owed regroup from running. An upgrade leaves it to the
    /// detector cutover, which waits behind the elevation download, so this is
    /// the hold ranked as the sections page ranks it while the cutover holds
    /// the regroup. `None` when no regroup is owed, when one is in flight, or
    /// when nothing holds it, and `groups_dirty` then means it is running or
    /// about to.
    pub groups_hold: Option<FfiDetectionHold>,
    /// How many groups the minimum activity count, the sport and the search
    /// leave. This is what the page is taken out of, and what `has_more_groups`
    /// is measured against. `group_count` is the scope it is taken out of.
    /// Unit: count.
    pub filtered_group_count: u32,
    /// How many sections the search and the hidden filters leave.
    /// Unit: count.
    pub filtered_section_count: u32,
    /// The shortest and longest section in the library, which the length
    /// range is drawn over. `None` for an empty library.
    /// Unit: metre.
    pub section_length_min_m: Option<f64>,
    /// Unit: metre.
    pub section_length_max_m: Option<f64>,
    /// The shortest and longest route the minimum leaves, which the length
    /// range is drawn over. `None` for an empty list.
    /// Unit: metre.
    pub route_length_min_m: Option<f64>,
    /// Unit: metre.
    pub route_length_max_m: Option<f64>,
    /// The least and greatest usual time over the routes the minimum leaves,
    /// whatever the sport, search or filters. `None` when no route has one.
    /// Unit: second.
    pub route_usual_time_min_s: Option<f64>,
    /// Unit: second.
    pub route_usual_time_max_s: Option<f64>,
    /// The least and greatest climb per kilometre over the routes the minimum
    /// leaves, by the figure the filter reads, whatever the sport, search or
    /// filters. `None` when no route has one.
    /// Unit: metre_per_kilometre.
    pub route_climb_per_km_min: Option<f64>,
    /// Unit: metre_per_kilometre.
    pub route_climb_per_km_max: Option<f64>,
    /// The families that have a route the minimum leaves, in stack order.
    pub route_sport_families: Vec<crate::FfiSportFamily>,
    /// Auto sections the athlete has not accepted, over the whole catalogue and
    /// not the page, because this is the "N to review" figure.
    /// Unit: count.
    pub unaccepted_auto_count: u32,
    /// Auto sections the athlete has accepted, over the whole catalogue.
    /// Unit: count.
    pub accepted_auto_count: u32,
    /// Custom sections over the whole catalogue. The chip beside it filters the
    /// catalogue, so a page-sized tally would be a lower bound nothing labels.
    /// Unit: count.
    pub custom_count: u32,
    /// Auto sections the athlete disabled or a custom one superseded, over the
    /// whole catalogue. Taken before `hide_disabled` runs, which is the filter
    /// this figure is the count for and which hides them by default. Distinct
    /// from `ledger_retired_count`: a disabled row is still in the catalogue,
    /// a ledger retirement has left it.
    /// Unit: count.
    pub removed_count: u32,
    /// Sections that left the catalogue through a fired retirement and still
    /// hold a ledger, the graveyard the retired screen lists, a record
    /// restore's pending states included. This is what the entry points to the
    /// graveyard gate on, and it is not the `removed_count` of disabled rows.
    /// Unit: count.
    pub ledger_retired_count: u32,
    /// Of those, the ones that hold an `archived` row: the cutover's, or a
    /// record restore's pending state. A later detect that dissolves a section
    /// leaves no archived row, so a library with no cutover reads zero here,
    /// which is what the "your matching changed" card gates on.
    /// Unit: count.
    pub archived_retired_count: u32,
    /// The sports the athlete has activities in, which the sport chips offer.
    pub available_sport_types: Vec<String>,
    /// Why the routes catalogue holds no route with the minimum activity
    /// count, whatever the search and the sport filter. `None` while it holds
    /// one, so an empty page under a search is a search that matched nothing.
    pub group_empty_reason: Option<FfiCatalogueEmptyReason>,
    /// Why the sections catalogue holds no section of any kind, hidden or not.
    /// `None` while it holds one.
    pub section_empty_reason: Option<FfiCatalogueEmptyReason>,
}

/// Why a routes or sections catalogue is empty, so the list states its cause
/// rather than promising rows that cannot come.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiCatalogueEmptyReason {
    /// The library holds no activity at all and nothing is filling it, so no
    /// GPS or detection cause applies.
    LibraryEmpty,
    /// No stored activity in the synced range has a GPS track, so detection
    /// has nothing to compare: trainer, pool or strength sessions only.
    NoGpsActivities,
    /// Activities with GPS that no detect has seen yet, and nothing holding
    /// the detect that would see them.
    NotYetRun { awaiting: u32 },
    /// A detect is running now. `phase` is the detector's own phase token.
    Running { phase: String, percent: u32 },
    /// A detect is owed and something is refusing it.
    Held { hold: FfiDetectionHold },
    /// Every activity with GPS has been through a detect and none met the
    /// threshold: the least activities on a shared path that make one.
    NoneFound { min_activities: u32 },
}

/// What is refusing a detect that is owed.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Enum)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FfiDetectionHold {
    /// The athlete paused the elevation download, and only resuming it lifts
    /// the hold.
    ElevationPaused,
    /// An elevation pass is running and holds detection until it ends.
    ElevationRunning,
    /// Stored tracks are still owed elevation and wait on the network.
    ElevationWaiting { remaining: u32 },
    /// The detector migration has to run before any other detect.
    Cutover,
}
