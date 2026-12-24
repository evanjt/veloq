//! The home-screen widget snapshot: the small, pre-formatted JSON the widgets
//! render. Widgets run in a separate process with no engine, so everything they
//! show is baked here.
//!
//! One composer, because two callers write the file. The app writes it on a
//! background transition and a settled sync, and the Android push worker writes
//! it after a pushed ride lands, when no JavaScript is running. What only the
//! app knows (the translated words, the date names, the palette, the summary
//! card settings, the recent sports) it hands over as a [`FfiWidgetContext`], a
//! record, so a field renamed on either side fails the build. The engine stores
//! it as a JSON row so the worker composes from the same one, and reads that row
//! leniently, so a row written before a field existed still reads.
//!
//! Sparklines are ordered oldest first, which is also the order the native
//! charts draw: the last element is today and the one before it yesterday.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::form::{FORM_ZONE_BOUNDS, form_zone};
use crate::strength::weight::{self as strength_weight, WeightUnit};
use crate::{
    FfiWidgetSnapshotData, GpsPoint, WidgetLatestComparison, WidgetRouteStanding,
    WidgetWellnessSummary,
};

mod format;
#[cfg(test)]
mod tests;

/// Bumped when the shape changes, so a native can tell a snapshot it cannot read.
pub const SCHEMA_VERSION: u32 = 18;

/// Trailing wellness window the sparklines cover.
pub const SPARKLINE_DAYS: u32 = 30;

/// Trailing days of form the large widget draws.
pub const FORM_HISTORY_DAYS: u32 = 42;

/// The most points a route outline carries, which keeps the file small.
pub const ROUTE_OUTLINE_MAX_POINTS: usize = 150;

/// The most prior attempts the latest activity carries, which keeps the file small.
pub const LATEST_ATTEMPTS_MAX: usize = 20;

/// The strength screen's month: today and the 29 days before it.
pub const STRENGTH_WINDOW_DAYS: i64 = 30;

/// The most muscles a strength window ranks by name, which is what the
/// largest widget lists.
pub const STRENGTH_TOP_MAX: usize = 4;

/// The strength tab on the 30 days the widget opens with.
const STRENGTH_URL: &str = "veloq://insights?tab=strength&period=1m";

/// Only attribute impact to a genuinely recent activity.
const IMPACT_MAX_AGE_DAYS: f64 = 2.0;

/// What a metric prints where the athlete has no reading, so a native never draws a zero.
const TEXT_NONE: &str = "-";

use crate::clock::{Clock, SECONDS_PER_DAY, trailing_days_bounds, week_bounds};
use crate::units::{format_duration, format_pace_compact, format_swim_pace, js_round};
use format::{
    duration_human, fixed1, format_distance, number_text, plural_category, relative_date_label,
};

const M_TO_FT: f64 = 3.28084;

// ============================================================================
// What the app hands over
// ============================================================================

/// Everything the snapshot needs that the engine does not hold, resolved by the
/// app for the locale and settings it is running with. The serde shape is the
/// stored row's, and every part defaults so an older row still reads.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct FfiWidgetContext {
    pub locale: String,
    pub is_metric: bool,
    /// Translations by i18next key. A key not here prints as itself.
    pub strings: HashMap<String, String>,
    pub dates: DateWords,
    pub numbers: NumberWords,
    /// The in-app summary card settings; absent hides the widget summary block.
    pub summary_card: Option<SummaryPrefs>,
    /// The resolved light and dark palettes, carried through untouched.
    pub theme: WidgetTheme,
    /// Sport tint by sport family name, with `Other` as the fallback.
    pub activity_tints: HashMap<String, String>,
    /// Every recent sport, most recent first, already labelled and linked.
    pub record_shortcuts: Vec<RecordShortcut>,
    /// The head of `record_shortcuts`, capped at what a launcher shows.
    pub launcher_shortcuts: Vec<RecordShortcut>,
    /// The top-ranked insights the athlete's picked kinds allow, in the order
    /// the Insights tab ranks them, already worded and linked.
    pub insights: Vec<WidgetInsight>,
    /// The library behind the snapshot is the sample one, so every widget wears
    /// the demo label: demo mode, and the sample shown while signed out.
    pub demo: bool,
    /// The app composed the file from a sample library it supplied, and the
    /// rows the engine holds are not what the widgets show. A native refresh
    /// reads this context as none, so it leaves that file standing rather than
    /// redrawing the stored rows over it.
    pub sample: bool,
}

/// One insight row of the widget: its copy, its icon and tone, and the link it opens.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(default)]
pub struct WidgetInsight {
    pub id: String,
    pub category: String,
    pub title: String,
    pub subtitle: String,
    pub icon: String,
    pub tone: String,
    pub url: String,
}

/// An insight row as the snapshot carries it: the row the app handed over and
/// the tone as a screen reader says it, since the row draws it as a colour
/// alone. Composed here, since the app hands over none.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SnapshotInsight {
    #[serde(flatten)]
    pub insight: WidgetInsight,
    #[serde(rename = "toneLabel")]
    pub tone_label: String,
}

/// The light and dark palettes the widgets draw in. A scheme left out is left
/// out of the snapshot too, and the native draws its generated theme for it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(default)]
pub struct WidgetTheme {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub light: Option<WidgetPalette>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dark: Option<WidgetPalette>,
}

/// Flat, resolved colour set a native widget renders from, as hex strings.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct WidgetPalette {
    pub background: String,
    pub surface: String,
    pub text_primary: String,
    pub text_secondary: String,
    /// The action blue: values, accents, selected state.
    pub primary: String,
    /// Ink on a filled primary control, such as a picker's Save button.
    pub text_on_primary: String,
    /// Gold: achievements and PR moments only.
    pub gold: String,
    /// Blue: CTL and data-viz series.
    pub blue: String,
    /// Purple: ATL and fatigue series.
    pub fatigue: String,
    /// Fitness (CTL) chart line, matching the feed summary card's sparkline.
    pub chart_fitness: String,
    /// Fatigue (ATL) chart line, matching the feed summary card's sparkline.
    pub chart_fatigue: String,
    /// Form zone fills keyed by the snapshot's `metrics.form.zone`: a band on
    /// the form chart and the key dot beside a form value, whose text stays
    /// `text_primary`.
    pub form_high_risk: String,
    pub form_optimal: String,
    pub form_grey_zone: String,
    pub form_fresh: String,
    pub form_transition: String,
    /// An improving trend, drawn as the arrow beside a value and never as its text.
    pub trend_up: String,
    /// A declining trend.
    pub trend_down: String,
    /// A flat trend, or one with no judgement.
    pub trend_flat: String,
    /// An age line past the point the numbers can still be called current.
    pub warning: String,
    /// An insight's tone, the mark beside its row: one field per tone.
    pub tone_negative: String,
    pub tone_caution: String,
    pub tone_positive: String,
    pub tone_neutral: String,
    pub tone_record: String,
    pub tone_info: String,
    pub tone_opportunity: String,
    pub border: String,
    /// The body diagram's fill for a part with no volume, under the ramp.
    pub body_fill: String,
    /// The body diagram's volume shades, lightest first: shade n is index n - 1.
    pub strength_ramp: Vec<String>,
}

/// The locale's own names for days and months, and the order a short date is
/// written in, so a relative date label needs no locale data here.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct DateWords {
    /// Long weekday names, Sunday first.
    pub weekdays: Vec<String>,
    /// A day and month in this year, as "Jan 5".
    pub month_day: DatePattern,
    /// A day and month in another year, as "Jan 5, 2023".
    pub month_day_year: DatePattern,
    /// Long month names as a label writes one alone, January first. Empty in a
    /// context stored before they were handed over.
    pub months: Vec<String>,
}

/// The locale's decimal and group separators, so a number reads as the app
/// writes it. Empty in a context stored before they were handed over, which
/// writes a point and no grouping.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct NumberWords {
    pub decimal: String,
    pub group: String,
    /// The fewest digits ahead of the first group: 1 groups 1,234, 2 waits
    /// for 12,345.
    pub minimum_grouping_digits: u32,
}

/// One date format: its parts in order, and the month names it writes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct DatePattern {
    pub parts: Vec<DatePart>,
    /// January first.
    pub months: Vec<String>,
}

/// A piece of a date format: `month`, `day` or `year`, or `literal` with its text.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, uniffi::Record)]
#[serde(default)]
pub struct DatePart {
    pub r#type: String,
    pub value: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase", default)]
pub struct SummaryPrefs {
    pub enabled: bool,
    pub hero_metric: String,
    pub show_sparkline: bool,
    /// Whether the card draws the fatigue line. Off until the athlete turns it on.
    pub show_fatigue_line: bool,
    pub supporting_metrics: Vec<String>,
    /// The period the card's plot covers, as the app's period id: `7d`, `1m`,
    /// `3m`, `6m` or `1y`. Empty in a context stored before it, which reads
    /// as `1m`.
    pub period: String,
}

/// One recent sport: the id, the name a surface shows, the deep link that starts
/// it, and the glyph a launcher draws for it. The app composes the link, so no
/// native holds a second copy of the rule.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, uniffi::Record)]
#[serde(default)]
pub struct RecordShortcut {
    pub r#type: String,
    pub label: String,
    pub url: String,
    /// The sport's category key, `ride` to `other`, the same grouping the app's
    /// sport chips draw. Each launcher maps the key to its own glyph, so no
    /// native holds a sport-to-category map. Empty in a row stored before it.
    pub glyph: String,
}

// ============================================================================
// What the widgets read
// ============================================================================

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetSnapshot {
    pub schema_version: u32,
    pub generated_at: i64,
    /// When the sync the rows came from finished, in seconds. Present only on a
    /// snapshot composed by a refresh whose pull did not land, and absent when
    /// the library has recorded no clean sync. `generated_at` is then the time
    /// of the redraw, which says nothing about how old the numbers are.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_as_of: Option<i64>,
    pub locale: String,
    /// No latest activity, no wellness series and no wellness reading. The
    /// metrics then read zero, which is not a measurement, so a widget shows its
    /// prompt to open the app.
    pub empty_library: bool,
    /// Whether the library wants the background Garmin check, as the engine
    /// reads it when the file is written. A Garmin-only library has a run to
    /// start on a refresh tap only while this holds, so the widget draws the
    /// control from it without opening the engine.
    pub garmin_check_wanted: bool,
    /// Composed from the sample library because no account is signed in. Absent
    /// otherwise, so a stored library's file is unchanged.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub demo: bool,
    pub metrics: Metrics,
    pub sparklines: Sparklines,
    /// Each summary measure's plot under the measure's id, so a placement
    /// that picks its own hero finds its plot: a year of its line once, and
    /// each period's limits and change over that line's tail. A measure with
    /// under two days has none.
    pub plots: Plots,
    /// The period the in-app summary card covers, as the app's period id,
    /// whether or not the card is shown.
    pub summary_period: &'static str,
    /// Six weeks of form for the large size, absent with no form series.
    pub form_history: Option<FormHistory>,
    pub weekly: Weekly,
    pub latest: Option<Latest>,
    pub impact: Option<Impact>,
    pub summary_card: Option<SummaryCard>,
    /// One entry for every metric the summary card can show, so a placement
    /// that picks its own hero and supporting row composes from them without a
    /// second read. Independent of the card's own choice and of whether it is
    /// enabled; a weight with no reading is left out, as on the card.
    pub summary_metrics: Vec<SummaryEntry>,
    /// The metrics the card offers as its hero, in its picker's order, so a
    /// widget's picker offers the card's list rather than one of its own.
    pub summary_heroes: Vec<&'static str>,
    pub display: Display,
    pub theme: WidgetTheme,
    pub record_shortcuts: Vec<RecordShortcut>,
    pub launcher_shortcuts: Vec<RecordShortcut>,
    pub insights: Vec<SnapshotInsight>,
    /// The strength diagram over the trailing 30 days, present with no
    /// strength work too, so a native never words a window.
    pub strength: StrengthWidget,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub form: MetricValue,
    pub fitness: MetricValue,
    pub fatigue: MetricValue,
    pub ramp_rate: RampRate,
    pub hrv: MetricValue,
    pub rhr: MetricValue,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RampRate {
    pub value: f64,
}

/// One headline number with the arrow and verdict a native draws beside it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricValue {
    pub value: f64,
    /// An improvement points up and a decline down, whichever way the number went.
    pub trend_dir: &'static str,
    /// `improved`, `declined`, `moved` or `flat`, so no native holds a polarity.
    pub verdict: &'static str,
    /// The change from the value the trend was judged against, absent with none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta_vs_yesterday: Option<f64>,
    /// Form only: its TSB zone, absent on a day with no fitness under the percentage setting.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zone: Option<&'static str>,
    /// What a native prints in place of the number.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// The name, the reading and the verdict as a screen reader says them,
    /// since the arrow carries the verdict in colour alone.
    pub spoken: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sparklines {
    pub form: Vec<i32>,
    pub fitness: Vec<i32>,
    pub fatigue: Vec<i32>,
    pub hrv: Vec<i32>,
}

/// The plot behind each measure a summary can lead with, and fatigue's.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Plots {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fitness: Option<Plot>,
    /// A scale and a line, and no change: fatigue is never the headline.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fatigue: Option<Plot>,
    /// A change only. Form draws on its zones, from `formHistory`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form: Option<Plot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hrv: Option<Plot>,
}

/// One measure's plot: up to a year of its line, carried once, and each
/// period's window over the tail of it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Plot {
    /// Oldest first, the last entry today, to one decimal for the loads.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub line: Vec<f64>,
    /// Form's line, which draws on its zones: form per day in the unit the
    /// athlete reads it in, oldest first, absent on a day that cannot be read
    /// in it. Empty for every other measure.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<Option<i32>>,
    /// Every period the card steps through, under the app's period id.
    pub periods: std::collections::BTreeMap<&'static str, PlotWindow>,
}

/// One period of a plot: how many of the line's last days it draws, the
/// limits they draw between, and the change across them.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlotWindow {
    /// The period's days, or the days the library holds where it holds fewer.
    pub days: u32,
    /// What the window covers, in words for the line under its change: the
    /// period's long name where the library covers it, else the days it holds.
    /// Absent where the app handed over no words for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scale: Option<crate::FfiPlotScale>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub change: Option<Change>,
}

/// The last value of a window minus its first, in the headline's unit, taken
/// from the printed values so the number beside the plot agrees with it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    /// The signed number alone: "+6".
    pub short: String,
    /// With its period: "+6 in 1 month", or "+6 in 12 days" where the
    /// library holds less than the period. Absent where the app handed over no
    /// words for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<String>,
    /// As a screen reader says it, with the measure's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spoken: Option<String>,
}

/// Form per day, oldest first, in the unit the athlete reads it in.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormHistory {
    /// The TSB, or its percentage of that day's fitness under `as_percent`,
    /// where a day with no fitness has no value.
    pub values: Vec<Option<i32>>,
    pub as_percent: bool,
    /// Where each zone ends, in the same unit as `values`.
    pub zone_bounds: [i32; 4],
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Weekly {
    pub tss: i64,
    pub distance_m: f64,
    pub duration_s: f64,
    pub count: u32,
    /// Percent change against last week, absent when last week had no load.
    pub delta_pct: Option<i64>,
    pub distance_label: String,
    pub duration_label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Latest {
    pub activity_id: String,
    pub name: String,
    pub sport_type: String,
    pub distance_m: f64,
    pub moving_time_s: f64,
    /// Zoneless wall-clock seconds.
    pub date: f64,
    pub training_load: Option<f64>,
    pub distance_label: String,
    pub duration_label: String,
    /// The day word as of the moment the snapshot was written.
    pub date_label: String,
    /// The activity's own day, as whole days since 1970-01-01 on the wall clock.
    pub date_day: i64,
    /// The day word on each day from the activity's own: index 0 is the day itself, index 7 is
    /// the plain date every later day keeps. A widget picks by the phone's current local day, so
    /// the word stays right between snapshots. Empty when the activity has no date.
    pub date_labels: Vec<String>,
    pub tint_hex: String,
    /// The activity set a route or section record.
    pub is_pr: bool,
    /// Absent for an activity with no track; the widget then draws text only.
    pub route_preview: Option<RouteOutline>,
    /// Where it stands among the attempts at its route, absent when it has no
    /// route or no other attempt at it.
    pub route: Option<RouteStanding>,
    /// How many sections it holds the record on.
    pub section_prs: u32,
    /// With no route, its load against the load the sport usually carries.
    pub load_vs_typical: Option<LoadVsTypical>,
    /// The figures that matter for its sport, in the order they are read.
    pub stats: Vec<SportStat>,
    /// What the Last activity widget leads with, worded for the athlete. Absent
    /// when the activity has neither a ranking nor a load, or the app handed
    /// over none of the words.
    pub headline: Option<Headline>,
    /// "Load 62", absent when no load was recorded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub load_text: Option<String>,
    /// "Section PRs 3", absent when it holds none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section_prs_text: Option<String>,
    /// What the drawn route is, as a screen reader says it, absent with no route drawn.
    pub route_label: Option<String>,
    /// What the record mark beside the name says, absent when no record was set.
    pub pr_label: Option<String>,
}

/// The comparison a widget leads with: the rank among attempts on the route,
/// or with no ranking the load against the typical one.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Headline {
    /// `route` or `load`.
    pub kind: &'static str,
    /// The route's name, or the word for load.
    pub label: String,
    /// "2 of 14", or the load itself.
    pub hero: String,
    /// The gap to the route record, or the load against the typical one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Every comparable attempt in date order, the latest last. Empty without a route.
    pub dots: Vec<AttemptDot>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct AttemptDot {
    /// The activity the widget is about.
    pub current: bool,
    /// The fastest attempt on the route.
    pub record: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteStanding {
    pub name: String,
    /// One a strict record; absent when the attempt is not ranked on the route.
    pub rank: Option<u32>,
    /// Comparable attempts, the latest activity included.
    pub attempt_count: u32,
    /// Seconds behind the route record, zero for the record itself.
    pub gap_seconds: Option<i32>,
    /// The gap as a duration, with no sign and no words.
    pub gap_label: Option<String>,
    /// Moving time of up to twenty other comparable attempts, oldest first.
    pub attempt_seconds: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadVsTypical {
    /// The median load of the sport's activities in the four weeks before.
    pub typical: f64,
    /// How far the latest load sits above (positive) or below the typical one.
    pub delta_pct: i64,
}

/// One figure of the latest activity, labelled and formatted.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SportStat {
    pub id: &'static str,
    pub label: String,
    pub value: String,
}

/// A track normalised to a 0..1 box, y growing downward like screen pixels.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RouteOutline {
    pub points: Vec<[f64; 2]>,
    /// Projected width over height, for letterboxed drawing.
    pub aspect: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Impact {
    pub form_before: f64,
    pub form_after: f64,
    pub form_before_text: String,
    pub form_after_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form_before_zone: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form_after_zone: Option<&'static str>,
    /// The zones' names in the athlete's language, so the line carries them in words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form_before_zone_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub form_after_zone_text: Option<String>,
    pub ctl_delta: f64,
    pub atl_delta: f64,
    pub tss_added: Option<f64>,
    pub date_label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryEntry {
    pub id: String,
    pub label: String,
    pub value: String,
    pub trend_dir: &'static str,
    pub verdict: &'static str,
    /// The palette role a native tints the value with.
    #[serde(rename = "colorKey")]
    pub colour_key: &'static str,
    /// The name, the reading and the verdict as a screen reader says them.
    pub spoken: String,
}

/// The in-app summary card as the athlete configured it, ready to draw.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryCard {
    pub hero: SummaryEntry,
    /// Up to four, in the configured order.
    pub entries: Vec<SummaryEntry>,
    /// `fitnessForm`, `hrv` or `none`.
    pub sparkline: &'static str,
    /// The hero's own daily series, oldest first. Empty when the card hides its
    /// sparkline or the hero has no daily series.
    pub hero_sparkline: Vec<i32>,
    /// Whether the card draws the fatigue line under its sparkline.
    pub fatigue_line: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub metric_labels: MetricLabels,
    pub week_label: String,
    /// The record control's spoken name, since its glyph carries no text.
    pub record_label: String,
    /// The widget refresh control's spoken labels in the athlete's language.
    pub refresh_label: String,
    pub refreshing_label: String,
    /// The iOS widget refresh control's words. The extension cannot hold the
    /// engine in its memory, so the control opens the app, whose foreground
    /// sync rewrites the snapshot, and it says that rather than "refresh".
    pub open_to_refresh_label: String,
    pub per_week_suffix: String,
    pub form_zone: String,
    pub impact_line: Option<String>,
    /// The words that say the numbers are as of the last sync. Present on the
    /// same snapshots as `data_as_of`, and also when no sync time is known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_as_of_label: Option<String>,
    /// The small label every widget draws on a sample library's snapshot.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub demo_label: Option<String>,
    /// One line for each chart a widget draws, since a drawn line says nothing aloud.
    pub chart_labels: ChartLabels,
    /// The days each chart spans, drawn as its caption.
    pub chart_spans: ChartSpans,
    /// Each period the card steps through, in its order, named short for a
    /// button and long for a screen reader.
    pub period_labels: Vec<PeriodLabel>,
}

/// One period's names in the athlete's language.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PeriodLabel {
    pub id: &'static str,
    /// "1M", the label the period's button draws.
    pub short: String,
    /// "1 month", the label a screen reader says.
    pub long: String,
}

/// What each chart shows, as a screen reader says it: the series, the days
/// they span and where each starts and ends. Absent for a chart with fewer than
/// the two days a native needs to draw one, and when the app handed over none
/// of the words.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ChartLabels {
    /// Fitness and fatigue, the chart beside every hero but HRV.
    pub fitness: Option<String>,
    /// HRV, the chart beside an HRV hero.
    pub hrv: Option<String>,
    /// Form over its zones, the large size's chart.
    pub form: Option<String>,
}

/// The days each chart spans, as the caption under it reads: "30 days".
/// Absent under the same rule as [`ChartLabels`], and when the app handed over
/// none of the words.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ChartSpans {
    pub fitness: Option<String>,
    pub hrv: Option<String>,
    pub form: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrengthWidget {
    /// `male` or `female`: the body the strength tab draws for this athlete.
    pub body: &'static str,
    /// The strength tab on the trailing 30 days.
    pub url: &'static str,
    pub windows: StrengthWindows,
}

/// The windows the strength diagram is drawn over: the trailing 30 days alone,
/// kept under its own key so a native reads a snapshot written before or
/// after the calendar month was dropped alike.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StrengthWindows {
    /// Today and the 29 days before it.
    pub last30: StrengthWindow,
}

/// One window of the strength diagram, shaded and ranked as the strength
/// screen does it over the same days.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrengthWindow {
    /// What the widget calls the window: the strength tab's name for 30 days.
    pub label: String,
    pub activity_count: u32,
    pub total_sets: u32,
    /// Strength sessions in the window whose sets have not been downloaded.
    pub owed_count: u32,
    /// The most trained muscle's weighted sets, the top of the shade scale.
    pub max_weighted_sets: f64,
    /// Every trained muscle and its shade, most trained first.
    pub muscles: Vec<StrengthMuscle>,
    /// The most trained muscles, named and worded, at most `STRENGTH_TOP_MAX`.
    pub top: Vec<StrengthTopMuscle>,
    /// What a widget shows in place of the body when the window has no
    /// strength sessions: none, or sessions whose sets are still owed.
    pub empty_text: Option<String>,
    /// What the shaded body shows, as a screen reader says it: the most
    /// trained muscles and their sets. Absent where the body is not drawn.
    pub body_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StrengthMuscle {
    pub slug: String,
    /// 1 (lightest) to `DIAGRAM_SHADES`, against the window's most trained muscle.
    pub shade: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrengthTopMuscle {
    pub slug: String,
    pub name: String,
    /// Weighted sets, as the strength tab words a muscle's: "7.5 sets".
    pub sets_text: String,
    /// Weight times reps in the athlete's unit, absent for bodyweight work.
    pub volume_text: Option<String>,
    /// The sessions in the window that worked this muscle.
    pub session_count: u32,
    /// How often a week the muscle was trained over the window: "2.2×/wk".
    pub frequency_text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MetricLabels {
    pub form: String,
    pub fitness: String,
    pub fatigue: String,
    pub hrv: String,
    pub rhr: String,
    pub ramp: String,
}

// ============================================================================
// Composition
// ============================================================================

/// Raw engine data to the widget snapshot. No I/O and no clock: the time is
/// handed in, so the same data and context always compose the same file.
pub fn compose(
    data: &FfiWidgetSnapshotData,
    ctx: &FfiWidgetContext,
    clock: Clock,
) -> WidgetSnapshot {
    let sp = data.sparklines.as_ref();
    let recent = |pick: fn(&crate::FfiWellnessSparklines) -> &Vec<i32>| {
        sp.map_or(&[][..], |s| tail(pick(s), SPARKLINE_DAYS))
    };
    let fitness = recent(|s| &s.fitness);
    let fatigue = recent(|s| &s.fatigue);
    let form = recent(|s| &s.form);
    let hrv = recent(|s| &s.hrv);
    let rhr = recent(|s| &s.rhr);

    let as_percent = data.form_as_percent;
    let summary = &data.summary;
    let w = wellness_of(&summary.wellness);

    let cur_tss = finite(summary.current_week.total_tss);
    let prev_tss = finite(summary.prev_week.total_tss);
    let weekly_distance = finite(summary.current_week.total_distance);
    let weekly_duration = finite(summary.current_week.total_duration);
    let delta_pct = (prev_tss > 0.0
        && crate::persistence::screens::load_comparable(&summary.current_week, &summary.prev_week))
    .then(|| js_round((cur_tss - prev_tss) / prev_tss * 100.0) as i64);

    let latest = compose_latest(data, ctx, clock);
    let empty_library = latest.is_none()
        && w.is_none()
        && [fitness, fatigue, form, hrv, rhr]
            .iter()
            .all(|s| s.is_empty());
    let impact = compose_impact(
        ctx,
        as_percent,
        clock,
        LoadSeries {
            fitness,
            fatigue,
            form,
        },
        latest.as_ref(),
        w,
    );
    // The headline's own reading decides the zone, so a today without form names none.
    let today_zone = match w {
        Some(w) => w
            .form
            .and_then(|form| form_zone(finite(form), w.fitness.map(finite), as_percent)),
        None => form.last().and_then(|&tsb| {
            form_zone(
                f64::from(tsb),
                fitness.last().map(|&f| f64::from(f)),
                as_percent,
            )
        }),
    };
    let form_history = form_history(sp, as_percent);
    let chart_labels = chart_labels(
        ctx,
        fitness,
        fatigue,
        hrv,
        form_history.as_ref(),
        today_zone,
    );
    let chart_spans = chart_spans(ctx, fitness, hrv, form_history.as_ref());

    WidgetSnapshot {
        schema_version: SCHEMA_VERSION,
        generated_at: clock.now_seconds,
        data_as_of: None,
        locale: ctx.locale.clone(),
        empty_library,
        garmin_check_wanted: false,
        demo: ctx.demo,
        metrics: Metrics {
            form: spoken_metric(ctx, "metrics.form", form_metric(as_percent, w)),
            fitness: spoken_metric(
                ctx,
                "metrics.fitness",
                wellness_metric(
                    w.and_then(|w| w.fitness),
                    w.and_then(|w| w.fitness_trend.as_deref()),
                    w.and_then(|w| w.fitness_previous),
                ),
            ),
            fatigue: spoken_metric(
                ctx,
                "metrics.fatigue",
                fatigue_metric(
                    w.and_then(|w| w.fatigue),
                    w.and_then(|w| w.fatigue_previous),
                    w.and_then(|w| w.fatigue_basis.as_ref()),
                ),
            ),
            ramp_rate: RampRate {
                value: js_round(finite(data.ramp_rate.unwrap_or(0.0)) * 10.0) / 10.0,
            },
            hrv: spoken_metric(
                ctx,
                "metrics.hrv",
                wellness_metric(
                    w.and_then(|w| w.hrv),
                    w.and_then(|w| w.hrv_trend.as_deref()),
                    w.and_then(|w| w.hrv_previous),
                ),
            ),
            rhr: spoken_metric(
                ctx,
                "metrics.rhr",
                wellness_metric(
                    w.and_then(|w| w.rhr),
                    w.and_then(|w| w.rhr_trend.as_deref()),
                    w.and_then(|w| w.rhr_previous),
                ),
            ),
        },
        sparklines: Sparklines {
            form: form.to_vec(),
            fitness: fitness.to_vec(),
            fatigue: fatigue.to_vec(),
            hrv: hrv.to_vec(),
        },
        plots: plots(ctx, sp, as_percent),
        summary_period: crate::persistence::summary_card_choice::period_id(
            ctx.summary_card
                .as_ref()
                .map_or("", |prefs| prefs.period.as_str()),
        ),
        form_history,
        weekly: Weekly {
            tss: js_round(cur_tss) as i64,
            distance_m: weekly_distance,
            duration_s: weekly_duration,
            count: summary.current_week.count,
            delta_pct,
            distance_label: format_distance(weekly_distance, ctx),
            duration_label: format_duration(weekly_duration),
        },
        summary_card: ctx
            .summary_card
            .as_ref()
            .filter(|p| p.enabled)
            .and_then(|prefs| summary_card(data, ctx, prefs)),
        summary_metrics: SUMMARY_METRIC_IDS
            .iter()
            .filter_map(|id| summary_entry(data, ctx, id, false))
            .collect(),
        summary_heroes: SUMMARY_HERO_IDS.to_vec(),
        display: display(ctx, impact.as_ref(), today_zone, chart_labels, chart_spans),
        latest,
        impact,
        theme: ctx.theme.clone(),
        record_shortcuts: ctx.record_shortcuts.clone(),
        launcher_shortcuts: ctx.launcher_shortcuts.clone(),
        insights: ctx
            .insights
            .iter()
            .map(|insight| SnapshotInsight {
                tone_label: tone_label(ctx, &insight.tone),
                insight: insight.clone(),
            })
            .collect(),
        strength: compose_strength(data, ctx),
    }
}

/// The summary's wellness, or none when it carries no reading at all. The
/// engine always answers with the struct, so an empty one is the empty library
/// rather than a reading of zero.
fn wellness_of(w: &WidgetWellnessSummary) -> Option<&WidgetWellnessSummary> {
    let any = [w.fitness, w.form, w.fatigue, w.hrv, w.rhr, w.weight]
        .iter()
        .any(Option::is_some);
    any.then_some(w)
}

/// The newest `days` of a series that runs oldest first.
fn tail(series: &[i32], days: u32) -> &[i32] {
    &series[series.len().saturating_sub(days as usize)..]
}

fn finite(v: f64) -> f64 {
    if v.is_finite() { v } else { 0.0 }
}

fn translate<'a>(ctx: &'a FfiWidgetContext, key: &'a str) -> &'a str {
    ctx.strings.get(key).map_or(key, String::as_str)
}

// ---------------------------------------------------------------------------
// Trends
// ---------------------------------------------------------------------------

const FLAT: (&str, &str) = ("flat", "flat");

/// The arrow and verdict for an engine glyph. `judged` is false for a metric
/// with no polarity, where the glyph is the number's own direction.
fn from_glyph(glyph: Option<&str>, judged: bool) -> (&'static str, &'static str) {
    match glyph {
        Some("↑") => ("up", if judged { "improved" } else { "moved" }),
        Some("↓") => ("down", if judged { "declined" } else { "moved" }),
        _ => FLAT,
    }
}

/// The same judgement for a move the engine does not judge, taken from the shared trend
/// table's glyph so the boundary and the tolerance are the app's. An improvement draws up
/// and a decline down.
fn judge(
    metric: &str,
    current: Option<f64>,
    baseline: Option<f64>,
) -> (&'static str, &'static str) {
    let Some(m) = crate::stats::trend_table::metric(metric) else {
        return FLAT;
    };
    let (Some(current), Some(baseline)) = (current, baseline) else {
        return FLAT;
    };
    if !current.is_finite() || !baseline.is_finite() {
        return FLAT;
    }
    from_glyph(
        crate::stats::trend_table::glyph(metric, Some(current), Some(baseline)).as_deref(),
        m.polarity != crate::stats::trend_table::Polarity::None,
    )
}

fn metric(value: f64, (trend_dir, verdict): (&'static str, &'static str)) -> MetricValue {
    MetricValue {
        value,
        trend_dir,
        verdict,
        delta_vs_yesterday: None,
        zone: None,
        text: None,
        spoken: String::new(),
    }
}

/// The change from the value the engine judged against, absent where it had no baseline.
fn change_from(value: Option<f64>, previous: Option<f64>) -> Option<f64> {
    Some(finite(value?) - finite(previous?))
}

/// Fatigue has no engine verdict: a move with no judgement, read from the
/// newest row so a day with no fatigue is not filled in from the day before.
/// Its arrow takes the same evidence floor as the engine's arrows.
fn fatigue_metric(
    value: Option<f64>,
    previous: Option<f64>,
    basis: Option<&crate::FfiClaimBasis>,
) -> MetricValue {
    let Some(v) = value else {
        return MetricValue {
            text: Some(TEXT_NONE.to_string()),
            ..metric(0.0, FLAT)
        };
    };
    if previous.is_none() {
        return metric(finite(v), FLAT);
    }
    let arrow = if crate::stats::claim::holds(basis) {
        judge("fatigue", value, previous)
    } else {
        FLAT
    };
    MetricValue {
        delta_vs_yesterday: change_from(value, previous),
        ..metric(finite(v), arrow)
    }
}

/// A metric whose value, arrow and change are the engine's wellness summary, so
/// a stale or gappy sparkline cannot disagree with the card.
fn wellness_metric(value: Option<f64>, glyph: Option<&str>, previous: Option<f64>) -> MetricValue {
    let Some(v) = value else {
        return MetricValue {
            text: Some(TEXT_NONE.to_string()),
            ..metric(0.0, FLAT)
        };
    };
    MetricValue {
        delta_vs_yesterday: change_from(value, previous),
        ..metric(finite(v), from_glyph(glyph, true))
    }
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

/// Six weeks of form in the unit the athlete reads it in.
fn form_history(
    sp: Option<&crate::FfiWellnessSparklines>,
    as_percent: bool,
) -> Option<FormHistory> {
    let sp = sp.filter(|s| !s.form.is_empty())?;
    Some(FormHistory {
        values: form_values(sp, FORM_HISTORY_DAYS, as_percent),
        as_percent,
        zone_bounds: FORM_ZONE_BOUNDS,
    })
}

/// The last `days` of form in the unit the athlete reads it in. The series
/// runs beside fitness, so under the percentage setting each day is read
/// against its own fitness and a day with none has no value.
fn form_values(sp: &crate::FfiWellnessSparklines, days: u32, as_percent: bool) -> Vec<Option<i32>> {
    let form = tail(&sp.form, days);
    let fitness = tail(&sp.fitness, days);
    // Both series end today; a shorter fitness series starts later than form does.
    let lead = form.len().saturating_sub(fitness.len());
    form.iter()
        .enumerate()
        .map(|(i, tsb)| {
            if !as_percent {
                return Some(*tsb);
            }
            let fitness = f64::from(*i.checked_sub(lead).and_then(|j| fitness.get(j))?);
            (fitness != 0.0).then(|| js_round(f64::from(*tsb) / fitness * 100.0) as i32)
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Plots
// ---------------------------------------------------------------------------

/// Every measure's plot: a year of its line, and each period's limits and
/// change over the tail of it, so a native draws any period from one file.
fn plots(
    ctx: &FfiWidgetContext,
    sp: Option<&crate::FfiWellnessSparklines>,
    as_percent: bool,
) -> Plots {
    use crate::persistence::summary_card_choice::LONGEST_PERIOD_DAYS;
    use crate::persistence::wellness::{HRV_PLOT_SPAN, LOAD_PLOT_SPAN};

    let Some(sp) = sp else {
        return Plots::default();
    };
    let fitness = tail(&sp.fitness, LONGEST_PERIOD_DAYS);
    let fatigue = tail(&sp.fatigue, LONGEST_PERIOD_DAYS);
    let form = tail(&sp.form, LONGEST_PERIOD_DAYS);
    let hrv = tail(&sp.hrv, LONGEST_PERIOD_DAYS);
    let fitness_line = fine_line(&sp.fitness_line, fitness);
    let fatigue_line = fine_line(&sp.fatigue_line, fatigue);
    let hrv_line: Vec<f64> = hrv.iter().map(|v| f64::from(*v)).collect();

    let ends = |series: &[i32], days: usize| match tail(series, days as u32) {
        [first, .., last] => Some(f64::from(last - first)),
        _ => None,
    };
    Plots {
        fitness: line_plot(ctx, fitness_line, LOAD_PLOT_SPAN, |id, period_days, days| {
            let delta = ends(fitness, days)?;
            change_words(ctx, "metrics.fitness", id, period_days, days, delta, false)
        }),
        fatigue: line_plot(ctx, fatigue_line, LOAD_PLOT_SPAN, |_, _, _| None),
        form: (form.len() >= CHART_MIN_DAYS).then(|| Plot {
            line: Vec::new(),
            values: form_values(sp, LONGEST_PERIOD_DAYS, as_percent),
            periods: plot_windows(ctx, form.len(), |id, period_days, days| PlotWindow {
                days: days as u32,
                span: None,
                scale: None,
                change: form_window_change(
                    tail(form, days as u32),
                    tail(fitness, days as u32),
                    as_percent,
                )
                .and_then(|delta| {
                    change_words(
                        ctx,
                        "metrics.form",
                        id,
                        period_days,
                        days,
                        delta,
                        as_percent,
                    )
                }),
            }),
        }),
        hrv: line_plot(ctx, hrv_line, HRV_PLOT_SPAN, |id, period_days, days| {
            let delta = ends(hrv, days)?;
            change_words(ctx, "metrics.hrv", id, period_days, days, delta, false)
        }),
    }
}

/// Each period the card steps through, over the last of `count` days: `window`
/// is given the period's id, its days, and the days it draws, which are fewer
/// where the library is shorter. Each window's `span` is written here, so no
/// caller words its own.
fn plot_windows(
    ctx: &FfiWidgetContext,
    count: usize,
    window: impl Fn(&'static str, usize, usize) -> PlotWindow,
) -> std::collections::BTreeMap<&'static str, PlotWindow> {
    crate::persistence::summary_card_choice::PERIODS
        .iter()
        .map(|&(id, days)| {
            let days = days as usize;
            let drawn = count.min(days);
            let mut w = window(id, days, drawn);
            w.span = window_span(ctx, id, days, drawn);
            (id, w)
        })
        .collect()
}

/// The words under a window's change: the period's long name where the
/// library covers all of it, else the days it holds.
fn window_span(
    ctx: &FfiWidgetContext,
    period: &str,
    period_days: usize,
    days: usize,
) -> Option<String> {
    if days == period_days {
        phrase(ctx, &format!("period.long.{period}"))
    } else {
        let count = number_text(&days.to_string(), ctx);
        counted(ctx, "time.daysCount", days as f64, &count)
    }
}

/// A line's plot, each period scaled on its own days with at least `span`
/// between its limits, or none under two days.
fn line_plot(
    ctx: &FfiWidgetContext,
    line: Vec<f64>,
    span: i32,
    change: impl Fn(&'static str, usize, usize) -> Option<Change>,
) -> Option<Plot> {
    (line.len() >= CHART_MIN_DAYS).then(|| Plot {
        periods: plot_windows(ctx, line.len(), |id, period_days, days| PlotWindow {
            days: days as u32,
            span: None,
            scale: crate::persistence::wellness::plot_scale(&line[line.len() - days..], span),
            change: change(id, period_days, days),
        }),
        line,
        values: Vec::new(),
    })
}

/// The drawn window of a line with its decimal, or the whole numbers where
/// the engine sent none, as data written before it did.
fn fine_line(fine: &[f64], whole: &[i32]) -> Vec<f64> {
    let fine = &fine[fine.len().saturating_sub(whole.len())..];
    if fine.len() == whole.len() {
        fine.to_vec()
    } else {
        whole.iter().map(|v| f64::from(*v)).collect()
    }
}

/// Form's change over the window in the headline's unit. Under the percentage
/// setting it is in percentage points, each end on its own day's fitness as
/// the headline prints it, and absent when either end has none.
fn form_window_change(form: &[i32], fitness: &[i32], as_percent: bool) -> Option<f64> {
    let [first, .., last] = form else {
        return None;
    };
    if !as_percent {
        return Some(f64::from(last - first));
    }
    // Both series end today, so a shorter fitness series has no first day.
    if fitness.len() != form.len() {
        return None;
    }
    let percent =
        |tsb: i32, fit: i32| (fit != 0).then(|| js_round(f64::from(tsb) / f64::from(fit) * 100.0));
    let start = percent(*first, *fitness.first()?)?;
    let end = percent(*last, *fitness.last()?)?;
    Some(end - start)
}

/// A change in its three forms, over the last `days` of `period`. A period
/// drawn whole is said in its own words, "+6 in 1 month", and one the library
/// holds less of in the days it has. The words and the spoken sentence are
/// absent where the app handed over none.
fn change_words(
    ctx: &FfiWidgetContext,
    label_key: &str,
    period: &str,
    period_days: usize,
    days: usize,
    delta: f64,
    as_percent: bool,
) -> Option<Change> {
    let n = js_round(finite(delta));
    let sign = if n > 0.0 { "+" } else { "" };
    let unit = if as_percent { "%" } else { "" };
    let short = format!("{sign}{}{unit}", number_text(&int_text(n), ctx));
    let metric = translate(ctx, label_key).to_string();
    let (words, spoken) = if days == period_days {
        let words = fill(
            ctx,
            &format!("summaryCardChange.period.{period}"),
            &[("change", short.clone())],
        );
        let spoken = words.as_ref().and_then(|words| {
            fill(
                ctx,
                "systemSurfaces.spoken.changeIn",
                &[("metric", metric), ("words", words.clone())],
            )
        });
        (words, spoken)
    } else {
        let count = number_text(&days.to_string(), ctx);
        let words = counted(ctx, "summaryCardChange.window", days as f64, &count)
            .map(|text| with_slots(text, &[("change", short.clone())]));
        let spoken = counted(ctx, "time.daysCount", days as f64, &count).and_then(|span| {
            fill(
                ctx,
                "systemSurfaces.spoken.change",
                &[
                    ("metric", metric),
                    ("change", short.clone()),
                    ("days", span),
                ],
            )
        });
        (words, spoken)
    };
    Some(Change {
        short,
        words,
        spoken,
    })
}

fn signed(n: f64) -> String {
    if n > 0.0 {
        format!("+{n}")
    } else if n == 0.0 {
        "0".to_string()
    } else {
        format!("{n}")
    }
}

/// A form number as the athlete reads it, or "-" with no fitness to divide by.
fn form_text(tsb: f64, fitness: f64, as_percent: bool) -> String {
    let fitness = (!fitness.is_nan()).then_some(fitness);
    crate::form::form_text(tsb, fitness, as_percent).unwrap_or_else(|| TEXT_NONE.to_string())
}

/// The change in the headline's own unit. Under the percentage setting it is the
/// move in percentage points, each on that day's fitness, and absent when either
/// day has none.
fn form_change(w: &WidgetWellnessSummary, as_percent: bool) -> Option<f64> {
    let (form, previous) = (w.form?, w.form_previous?);
    if !as_percent {
        return Some(finite(form) - finite(previous));
    }
    let today = finite(w.fitness.unwrap_or(0.0));
    let before = finite(w.fitness_previous.unwrap_or(0.0));
    if today == 0.0 || before == 0.0 {
        return None;
    }
    Some((finite(form) / today - finite(previous) / before) * 100.0)
}

/// The form metric with its zone, so natives colour by enum and never do TSB maths.
fn form_metric(as_percent: bool, w: Option<&WidgetWellnessSummary>) -> MetricValue {
    let reading = w.and_then(|w| w.form);
    let value = reading.map_or(0.0, finite);
    let today = finite(w.and_then(|w| w.fitness).unwrap_or(0.0));
    MetricValue {
        delta_vs_yesterday: w.and_then(|w| form_change(w, as_percent)),
        zone: reading.and_then(|_| form_zone(value, Some(today), as_percent)),
        text: Some(match reading {
            None => TEXT_NONE.to_string(),
            Some(_) => form_text(value, today, as_percent),
        }),
        ..metric(
            value,
            from_glyph(w.and_then(|w| w.form_trend.as_deref()), false),
        )
    }
}

// ---------------------------------------------------------------------------
// Summary card
// ---------------------------------------------------------------------------

/// The metrics the in-app summary card offers as its hero, in its picker's order.
const SUMMARY_HERO_IDS: [&str; 3] = ["fitness", "form", "hrv"];

/// The metrics the in-app summary card offers, in the order its picker lists them.
const SUMMARY_METRIC_IDS: [&str; 10] = [
    "hrv",
    "rhr",
    "weekHours",
    "weekCount",
    "ftp",
    "thresholdPace",
    "css",
    "fitness",
    "form",
    "weight",
];

/// The widget mirror of the in-app summary card for `prefs`: the card's own
/// settings by default, or a placement's override of them. Whether the card is
/// enabled is the caller's to decide; this composes what it is given.
pub fn summary_card(
    data: &FfiWidgetSnapshotData,
    ctx: &FfiWidgetContext,
    prefs: &SummaryPrefs,
) -> Option<SummaryCard> {
    let hero = summary_entry(data, ctx, &prefs.hero_metric, true)
        .or_else(|| summary_entry(data, ctx, "fitness", true))?;
    let entries = prefs
        .supporting_metrics
        .iter()
        .filter_map(|id| summary_entry(data, ctx, id, false))
        .take(crate::persistence::summary_card_choice::SUPPORTING_MAX)
        .collect();
    let (sparkline, hero_sparkline) = if prefs.show_sparkline {
        (
            if hero.id == "hrv" {
                "hrv"
            } else {
                "fitnessForm"
            },
            hero_series(data, &hero.id),
        )
    } else {
        ("none", Vec::new())
    };
    Some(SummaryCard {
        hero,
        entries,
        sparkline,
        hero_sparkline,
        fatigue_line: prefs.show_fatigue_line,
    })
}

/// The daily series behind a metric, where it has one.
fn hero_series(data: &FfiWidgetSnapshotData, id: &str) -> Vec<i32> {
    let Some(sp) = data.sparklines.as_ref() else {
        return Vec::new();
    };
    let series = match id {
        "fitness" => &sp.fitness,
        "form" => &sp.form,
        "hrv" => &sp.hrv,
        "rhr" => &sp.rhr,
        _ => return Vec::new(),
    };
    tail(series, SPARKLINE_DAYS).to_vec()
}

/// One metric of the card. A supporting weight with no reading is left out, as
/// the app card does, but a hero always prints, as a dash where it has none.
fn summary_entry(
    data: &FfiWidgetSnapshotData,
    ctx: &FfiWidgetContext,
    id: &str,
    hero: bool,
) -> Option<SummaryEntry> {
    let summary = &data.summary;
    let w = wellness_of(&summary.wellness);
    let entry = |label: &str, value: String, judged: (&'static str, &'static str), colour_key| {
        // The week's count is labelled with a sign, which says nothing aloud.
        let spoken_label = match id {
            "weekCount" => {
                phrase(ctx, "metrics.activityCount").unwrap_or_else(|| label.to_string())
            }
            _ => label.to_string(),
        };
        Some(SummaryEntry {
            id: id.to_string(),
            label: label.to_string(),
            spoken: spoken_words(ctx, &spoken_label, &value, judged),
            value,
            trend_dir: judged.0,
            verdict: judged.1,
            colour_key,
        })
    };
    let whole =
        |reading: Option<f64>| reading.map_or(TEXT_NONE.to_string(), |v| int_text(finite(v)));
    let wellness_entry =
        |key: &str, reading: Option<f64>, glyph: Option<&str>, previous, colour_key| {
            let m = wellness_metric(reading, glyph, previous);
            entry(
                translate(ctx, key),
                whole(reading),
                (m.trend_dir, m.verdict),
                colour_key,
            )
        };

    match id {
        "fitness" => wellness_entry(
            "metrics.fitness",
            w.and_then(|w| w.fitness),
            w.and_then(|w| w.fitness_trend.as_deref()),
            w.and_then(|w| w.fitness_previous),
            "blue",
        ),
        "form" => {
            let m = form_metric(data.form_as_percent, w);
            entry(
                translate(ctx, "metrics.form"),
                m.text.unwrap_or_default(),
                (m.trend_dir, m.verdict),
                "formZone",
            )
        }
        "hrv" => wellness_entry(
            "metrics.hrv",
            w.and_then(|w| w.hrv),
            w.and_then(|w| w.hrv_trend.as_deref()),
            w.and_then(|w| w.hrv_previous),
            "default",
        ),
        "rhr" => wellness_entry(
            "metrics.rhr",
            w.and_then(|w| w.rhr),
            w.and_then(|w| w.rhr_trend.as_deref()),
            w.and_then(|w| w.rhr_previous),
            "default",
        ),
        "weekHours" => {
            let trend = summary.week_hours_trend.clone();
            entry(
                translate(ctx, "metrics.week"),
                duration_human(ctx, summary.current_week.total_duration),
                from_glyph(trend.as_deref(), true),
                "default",
            )
        }
        "weekCount" => {
            let trend = summary.week_count_trend.clone();
            entry(
                "#",
                summary.current_week.count.to_string(),
                from_glyph(trend.as_deref(), true),
                "default",
            )
        }
        "weight" => {
            let kg = w.and_then(|w| w.weight).filter(|kg| kg.is_finite());
            if kg.is_none() && !hero {
                return None;
            }
            entry(
                translate(ctx, "metrics.weight"),
                kg.map_or(TEXT_NONE.to_string(), |kg| weight_text(kg, ctx)),
                from_glyph(w.and_then(|w| w.weight_trend.as_deref()), false),
                "default",
            )
        }
        "ftp" => {
            let latest = summary.ftp_trend.latest_ftp.map(f64::from);
            entry(
                translate(ctx, "metrics.eftp"),
                latest.map_or(TEXT_NONE.to_string(), |watts| {
                    let unit = phrase(ctx, "units.watts").unwrap_or_else(|| "W".to_string());
                    format!("{} {unit}", number_text(&int_text(watts), ctx))
                }),
                from_glyph(summary.ftp_trend.glyph.as_deref(), true),
                "default",
            )
        }
        "thresholdPace" => {
            let pace = summary.run_pace_trend.latest_pace.filter(|p| *p > 0.0);
            entry(
                translate(ctx, "metrics.pace"),
                pace.map_or(TEXT_NONE.to_string(), |p| {
                    format_pace_compact(p, ctx.is_metric)
                }),
                from_glyph(summary.run_pace_trend.glyph.as_deref(), true),
                "default",
            )
        }
        "css" => {
            let pace = summary.swim_pace_trend.latest_pace.filter(|p| *p > 0.0);
            entry(
                translate(ctx, "metrics.css"),
                pace.map_or(TEXT_NONE.to_string(), |p| {
                    format_swim_pace(p, ctx.is_metric)
                }),
                from_glyph(summary.swim_pace_trend.glyph.as_deref(), true),
                "default",
            )
        }
        _ => None,
    }
}

/// Kilograms in the athlete's unit, and the unit's label.
fn display_weight(kg: f64, is_metric: bool) -> (f64, &'static str) {
    let unit = if is_metric {
        WeightUnit::Kilogram
    } else {
        WeightUnit::Pound
    };
    (strength_weight::weight_in_unit(kg, unit), unit.symbol())
}

/// Weight to one decimal at most, a space before the unit.
fn weight_text(kg: f64, ctx: &FfiWidgetContext) -> String {
    let (value, unit) = display_weight(kg, ctx.is_metric);
    let rounded = js_round(value * 10.0) / 10.0;
    format!("{} {unit}", number_text(&rounded.to_string(), ctx))
}

fn int_text(v: f64) -> String {
    let n = js_round(v);
    if n == 0.0 {
        "0".to_string()
    } else {
        format!("{n}")
    }
}

// ---------------------------------------------------------------------------
// Display strings
// ---------------------------------------------------------------------------

fn display(
    ctx: &FfiWidgetContext,
    impact: Option<&Impact>,
    zone: Option<&'static str>,
    chart_labels: ChartLabels,
    chart_spans: ChartSpans,
) -> Display {
    let form_label = translate(ctx, "metrics.form").to_string();
    Display {
        impact_line: impact.map(|i| impact_line(&form_label, i)),
        chart_labels,
        chart_spans,
        period_labels: crate::persistence::summary_card_choice::PERIODS
            .iter()
            .map(|(id, _)| PeriodLabel {
                id,
                short: translate(ctx, &format!("period.short.{id}")).to_string(),
                long: translate(ctx, &format!("period.long.{id}")).to_string(),
            })
            .collect(),
        data_as_of_label: None,
        demo_label: ctx.demo.then(|| translate(ctx, "demo.banner").to_string()),
        metric_labels: MetricLabels {
            fitness: translate(ctx, "metrics.fitness").to_string(),
            fatigue: translate(ctx, "metrics.fatigue").to_string(),
            hrv: translate(ctx, "metrics.hrv").to_string(),
            rhr: translate(ctx, "metrics.rhr").to_string(),
            ramp: translate(ctx, "fitnessScreen.rampRate").to_string(),
            form: form_label,
        },
        week_label: translate(ctx, "metrics.week").to_string(),
        record_label: translate(ctx, "recording.startActivity").to_string(),
        refresh_label: translate(ctx, "systemSurfaces.refresh").to_string(),
        refreshing_label: translate(ctx, "systemSurfaces.refreshing").to_string(),
        open_to_refresh_label: translate(ctx, "systemSurfaces.openToRefresh").to_string(),
        per_week_suffix: translate(ctx, "fitnessScreen.perWeek").to_string(),
        form_zone: zone.map_or(String::new(), |z| translate(ctx, &zone_key(z)).to_string()),
    }
}

fn impact_line(form_label: &str, impact: &Impact) -> String {
    let mut line = format!(
        "{form_label} {} → {}",
        impact.form_before_text, impact.form_after_text
    );
    if let Some(tss) = impact.tss_added {
        let tss = js_round(tss);
        line.push_str(&format!(
            " · {}{} TSS",
            if tss >= 0.0 { "+" } else { "" },
            int_text(tss)
        ));
    }
    line
}

// ---------------------------------------------------------------------------
// What a screen reader says
// ---------------------------------------------------------------------------

/// A headline metric with its spoken words, read under its own name.
fn spoken_metric(ctx: &FfiWidgetContext, label_key: &str, m: MetricValue) -> MetricValue {
    let value = m.text.clone().unwrap_or_else(|| int_text(m.value));
    MetricValue {
        spoken: spoken_words(
            ctx,
            translate(ctx, label_key),
            &value,
            (m.trend_dir, m.verdict),
        ),
        ..m
    }
}

/// A metric as a screen reader says it: "Fitness 52, improved". A move with no
/// judgement says which way it went. With none of the words handed over, as
/// from a context stored before them, the name and the reading alone.
fn spoken_words(
    ctx: &FfiWidgetContext,
    label: &str,
    value: &str,
    (trend_dir, verdict): (&'static str, &'static str),
) -> String {
    if value == TEXT_NONE {
        return fill(
            ctx,
            "systemSurfaces.spoken.noReading",
            &[("label", label.to_string())],
        )
        .unwrap_or_else(|| label.to_string());
    }
    let word = match (verdict, trend_dir) {
        ("improved", _) => phrase(ctx, "systemSurfaces.spoken.improved"),
        ("declined", _) => phrase(ctx, "systemSurfaces.spoken.declined"),
        (_, "up") => phrase(ctx, "systemSurfaces.spoken.rising"),
        (_, "down") => phrase(ctx, "systemSurfaces.spoken.falling"),
        _ => phrase(ctx, "systemSurfaces.spoken.steady"),
    };
    word.and_then(|word| {
        fill(
            ctx,
            "systemSurfaces.spoken.metric",
            &[
                ("label", label.to_string()),
                ("value", value.to_string()),
                ("verdict", word),
            ],
        )
    })
    .unwrap_or_else(|| format!("{label} {value}"))
}

/// The tone an insight row draws as a coloured mark. An unknown tone is drawn
/// neutral, so it is read as neutral too.
fn tone_label(ctx: &FfiWidgetContext, tone: &str) -> String {
    match tone {
        "negative" => phrase(ctx, "systemSurfaces.spoken.toneNegative"),
        "caution" => phrase(ctx, "systemSurfaces.spoken.toneCaution"),
        "positive" => phrase(ctx, "systemSurfaces.spoken.tonePositive"),
        "record" => phrase(ctx, "systemSurfaces.spoken.toneRecord"),
        "info" => phrase(ctx, "systemSurfaces.spoken.toneInfo"),
        "opportunity" => phrase(ctx, "systemSurfaces.spoken.toneOpportunity"),
        _ => phrase(ctx, "systemSurfaces.spoken.toneNeutral"),
    }
    .unwrap_or_default()
}

/// The fewest days a native draws a chart from.
const CHART_MIN_DAYS: usize = 2;

/// One line per chart: each series from its first day to its last, and the
/// days drawn. Form also names the zone it sits in today.
fn chart_labels(
    ctx: &FfiWidgetContext,
    fitness: &[i32],
    fatigue: &[i32],
    hrv: &[i32],
    form: Option<&FormHistory>,
    today_zone: Option<&'static str>,
) -> ChartLabels {
    let ends = |series: &[i32]| -> Option<(String, String)> {
        (series.len() >= CHART_MIN_DAYS)
            .then(|| Some((series.first()?.to_string(), series.last()?.to_string())))
            .flatten()
    };
    let line = |label_key: &str, (from, to): (String, String), days: usize| {
        fill(
            ctx,
            "systemSurfaces.spoken.lineChart",
            &[
                ("metric", translate(ctx, label_key).to_string()),
                ("from", from),
                ("to", to),
                ("days", days.to_string()),
            ],
        )
    };

    let fitness_label = ends(fitness).and_then(|fit| match ends(fatigue) {
        Some(fat) => fill(
            ctx,
            "systemSurfaces.spoken.twoLineChart",
            &[
                ("first", translate(ctx, "metrics.fitness").to_string()),
                ("firstFrom", fit.0),
                ("firstTo", fit.1),
                ("second", translate(ctx, "metrics.fatigue").to_string()),
                ("secondFrom", fat.0),
                ("secondTo", fat.1),
                ("days", fitness.len().to_string()),
            ],
        ),
        None => line("metrics.fitness", fit, fitness.len()),
    });

    let form_label = form.and_then(|history| {
        let mut measured = history.values.iter().flatten();
        let first = *measured.next()?;
        let last = *measured.last()?;
        let text = |v: i32| {
            let n = signed(f64::from(v));
            if history.as_percent {
                format!("{n}%")
            } else {
                n
            }
        };
        let ends = (text(first), text(last));
        let days = history.values.len();
        let zone = today_zone.and_then(|z| phrase(ctx, &zone_key(z)));
        match zone {
            Some(zone) => fill(
                ctx,
                "systemSurfaces.spoken.formChart",
                &[
                    ("metric", translate(ctx, "metrics.form").to_string()),
                    ("from", ends.0),
                    ("to", ends.1),
                    ("days", days.to_string()),
                    ("zone", zone),
                ],
            ),
            None => line("metrics.form", ends, days),
        }
    });

    ChartLabels {
        fitness: fitness_label,
        hrv: ends(hrv).and_then(|ends| line("metrics.hrv", ends, hrv.len())),
        form: form_label,
    }
}

/// The days each drawn chart spans. Fitness and HRV span their own series and
/// form its history, which is the days the large chart draws.
fn chart_spans(
    ctx: &FfiWidgetContext,
    fitness: &[i32],
    hrv: &[i32],
    form: Option<&FormHistory>,
) -> ChartSpans {
    let span = |days: usize| {
        (days >= CHART_MIN_DAYS)
            .then(|| counted(ctx, "time.daysCount", days as f64, &days.to_string()))
            .flatten()
    };
    ChartSpans {
        fitness: span(fitness.len()),
        hrv: span(hrv.len()),
        form: form
            .filter(|history| history.values.iter().flatten().nth(1).is_some())
            .and_then(|history| span(history.values.len())),
    }
}

/// The translation key of a form zone's name.
fn zone_key(zone: &str) -> String {
    format!("formZones.{zone}")
}

// ---------------------------------------------------------------------------
// Strength
// ---------------------------------------------------------------------------

fn compose_strength(data: &FfiWidgetSnapshotData, ctx: &FfiWidgetContext) -> StrengthWidget {
    let last30_label = translate(ctx, "period.long.1m").to_string();
    let last30_none = translate(ctx, "strength.noWorkouts").replace("{{period}}", &last30_label);
    StrengthWidget {
        body: if data.athlete_sex.as_deref() == Some("F") {
            "female"
        } else {
            "male"
        },
        url: STRENGTH_URL,
        windows: StrengthWindows {
            last30: strength_window(&data.strength_last30, last30_label, last30_none, ctx),
        },
    }
}

fn strength_window(
    window: &crate::WidgetStrengthWindow,
    label: String,
    none_text: String,
    ctx: &FfiWidgetContext,
) -> StrengthWindow {
    let summary = &window.summary;
    let sessions = |slug: &str| window.muscle_sessions.get(slug).copied().unwrap_or(0);
    let top: Vec<StrengthTopMuscle> = summary
        .muscle_volumes
        .iter()
        .take(STRENGTH_TOP_MAX)
        .map(|m| StrengthTopMuscle {
            slug: m.slug.clone(),
            name: phrase(ctx, &crate::strength::muscles::muscle_name_key(&m.slug))
                .unwrap_or_else(|| m.slug.clone()),
            sets_text: sets_text(m.weighted_sets, ctx),
            volume_text: volume_text(m.volume_kg, ctx),
            session_count: sessions(&m.slug),
            frequency_text: frequency_text(sessions(&m.slug), ctx),
        })
        .collect();
    let empty_text = (summary.activity_count == 0).then(|| {
        if window.owed_count > 0 {
            translate(ctx, "strength.notDownloaded").to_string()
        } else {
            none_text
        }
    });
    StrengthWindow {
        label,
        activity_count: summary.activity_count,
        total_sets: summary.total_sets,
        owed_count: window.owed_count,
        max_weighted_sets: summary.max_weighted_sets,
        muscles: summary
            .muscle_volumes
            .iter()
            .map(|m| StrengthMuscle {
                slug: m.slug.clone(),
                shade: m.shade,
            })
            .collect(),
        body_label: if empty_text.is_none() {
            body_label(&top, ctx)
        } else {
            None
        },
        top,
        empty_text,
    }
}

/// The most trained muscles and their sets, most first, which is what the
/// shading shows.
fn body_label(top: &[StrengthTopMuscle], ctx: &FfiWidgetContext) -> Option<String> {
    if top.is_empty() {
        return None;
    }
    let muscles = top
        .iter()
        .map(|m| format!("{} {}", m.name, m.sets_text))
        .collect::<Vec<_>>()
        .join(", ");
    fill(ctx, "systemSurfaces.spoken.body", &[("muscles", muscles)])
}

/// Weighted sets as the strength tab prints them: whole counts bare, half
/// counts with their decimal.
fn set_count(weighted_sets: f64) -> String {
    if weighted_sets.fract() == 0.0 {
        format!("{weighted_sets:.0}")
    } else {
        format!("{weighted_sets:.1}")
    }
}

/// "7.5 sets", in the plural form the app's translator picks for the count.
/// A form the language does not have falls back to `other`, and a context
/// carrying neither prints the count alone.
fn sets_text(weighted_sets: f64, ctx: &FfiWidgetContext) -> String {
    let count = set_count(weighted_sets);
    let value = count.parse().unwrap_or(weighted_sets);
    counted(ctx, "strength.setsCount", value, &count).unwrap_or(count)
}

/// The phrase under `key` in the plural form the app's translator picks for
/// `count`, with `text` written in as the count. A form the language does not
/// have falls back to `other`, and None when the context carries neither.
fn counted(ctx: &FfiWidgetContext, key: &str, count: f64, text: &str) -> Option<String> {
    let form = plural_category(&ctx.locale, count);
    phrase(ctx, &format!("{key}_{form}"))
        .or_else(|| phrase(ctx, &format!("{key}_other")))
        .map(|template| with_slots(template, &[("count", text.to_string())]))
}

/// Sessions a week over the strength window, to one decimal, with the
/// suffix the fitness screen gives a weekly rate: "0.7×/wk".
fn frequency_text(sessions: u32, ctx: &FfiWidgetContext) -> String {
    let per_week = f64::from(sessions) / STRENGTH_WINDOW_DAYS as f64 * 7.0;
    format!(
        "{}×{}",
        number_text(&fixed1(per_week), ctx),
        translate(ctx, "fitnessScreen.perWeek")
    )
}

/// Volume as the strength tab prints it, rounded to a whole number in the
/// athlete's unit. None for bodyweight work, which moved no recorded weight.
fn volume_text(kg: f64, ctx: &FfiWidgetContext) -> Option<String> {
    let (value, unit) = display_weight(finite(kg), ctx.is_metric);
    let rounded = js_round(value);
    (rounded > 0.0).then(|| format!("{} {unit}", number_text(&(rounded as i64).to_string(), ctx)))
}

// ---------------------------------------------------------------------------
// Latest activity and its impact
// ---------------------------------------------------------------------------

fn compose_latest(
    data: &FfiWidgetSnapshotData,
    ctx: &FfiWidgetContext,
    clock: Clock,
) -> Option<Latest> {
    let a = data.latest.as_ref()?;
    let date = finite(a.date);
    let distance = finite(a.distance);
    let moving = f64::from(a.moving_time);
    let route_preview = route_outline(&data.latest_gps, ROUTE_OUTLINE_MAX_POINTS);
    Some(Latest {
        activity_id: a.activity_id.clone(),
        name: a.name.clone(),
        sport_type: a.sport_type.clone(),
        distance_m: distance,
        moving_time_s: moving,
        date,
        // A load of zero is how an activity without one is stored; it is not a measured zero.
        training_load: a.training_load.map(finite).filter(|load| *load > 0.0),
        distance_label: format_distance(distance, ctx),
        duration_label: format_duration(moving),
        date_label: relative_date_label(date, clock, ctx),
        date_day: date_day(date),
        date_labels: date_labels(date, clock, ctx),
        tint_hex: ctx
            .activity_tints
            .get(crate::sport::sport_family(&a.sport_type))
            .or_else(|| ctx.activity_tints.get("Other"))
            .cloned()
            .unwrap_or_default(),
        is_pr: data.latest_is_pr,
        route: route_standing(&data.latest_comparison),
        section_prs: data.latest_comparison.section_pr_count,
        load_vs_typical: load_vs_typical(a.training_load, &data.latest_comparison),
        stats: sport_stats(a, ctx),
        headline: headline(a, &data.latest_comparison, ctx),
        load_text: positive(a.training_load).and_then(|load| {
            phrase(ctx, "systemSurfaces.latest.load")
                .map(|word| format!("{word} {}", int_text(load)))
        }),
        section_prs_text: section_prs_text(data.latest_comparison.section_pr_count, ctx),
        route_label: route_preview
            .is_some()
            .then(|| {
                fill(
                    ctx,
                    "systemSurfaces.spoken.route",
                    &[("name", a.name.clone())],
                )
            })
            .flatten(),
        pr_label: data
            .latest_is_pr
            .then(|| phrase(ctx, "systemSurfaces.spoken.setRecord"))
            .flatten(),
        route_preview,
    })
}

/// Days from the activity's own day until its word becomes a plain date.
const DATE_LABEL_DAYS: i64 = 7;

fn date_day(wall_seconds: f64) -> i64 {
    if wall_seconds.is_finite() && wall_seconds > 0.0 {
        (wall_seconds as i64).div_euclid(86_400)
    } else {
        0
    }
}

fn date_labels(wall_seconds: f64, clock: Clock, ctx: &FfiWidgetContext) -> Vec<String> {
    if !wall_seconds.is_finite() || wall_seconds <= 0.0 {
        return Vec::new();
    }
    let day = date_day(wall_seconds);
    (0..=DATE_LABEL_DAYS)
        .map(|age| {
            let on = Clock {
                now_wall_seconds: (day + age) * 86_400,
                ..clock
            };
            relative_date_label(wall_seconds, on, ctx)
        })
        .collect()
}

fn section_prs_text(count: u32, ctx: &FfiWidgetContext) -> Option<String> {
    if count == 0 {
        return None;
    }
    fill(
        ctx,
        "systemSurfaces.latest.sectionPrs",
        &[("number", count.to_string())],
    )
}

/// A recorded load: zero is how an activity without one is stored.
fn positive(load: Option<f64>) -> Option<f64> {
    load.map(finite).filter(|load| *load > 0.0)
}

/// A word the app handed over, or nothing: a key that comes back as itself is
/// not copy, and an older stored context lacks the newer keys.
fn phrase(ctx: &FfiWidgetContext, key: &str) -> Option<String> {
    ctx.strings
        .get(key)
        .filter(|text| !text.is_empty() && text.as_str() != key)
        .cloned()
}

/// A phrase with its `{{name}}` slots filled.
fn fill(ctx: &FfiWidgetContext, key: &str, slots: &[(&str, String)]) -> Option<String> {
    Some(with_slots(phrase(ctx, key)?, slots))
}

fn with_slots(mut text: String, slots: &[(&str, String)]) -> String {
    for (name, value) in slots {
        text = text.replace(&format!("{{{{{name}}}}}"), value);
    }
    text
}

/// What the Last activity widget leads with: its rank among the attempts at its
/// route and the gap to the record, else its load against the typical one.
fn headline(
    a: &crate::FfiActivityMetrics,
    comparison: &WidgetLatestComparison,
    ctx: &FfiWidgetContext,
) -> Option<Headline> {
    route_headline(a, comparison, ctx).or_else(|| load_headline(a, comparison, ctx))
}

fn route_headline(
    a: &crate::FfiActivityMetrics,
    comparison: &WidgetLatestComparison,
    ctx: &FfiWidgetContext,
) -> Option<Headline> {
    let standing = comparison.route.as_ref()?;
    let rank = standing.rank?;
    let hero = fill(
        ctx,
        "systemSurfaces.latest.rank",
        &[
            ("rank", rank.to_string()),
            ("total", standing.attempt_count.to_string()),
        ],
    )?;
    let detail = if rank == 1 {
        phrase(ctx, "systemSurfaces.latest.fastest")
    } else {
        standing.time_delta_seconds.and_then(|gap| {
            fill(
                ctx,
                "systemSurfaces.latest.offBest",
                &[("gap", format_duration(f64::from(gap.unsigned_abs())))],
            )
        })
    };
    // The record is the fastest of every comparable attempt, so it is taken
    // before the window of drawn attempts is cut.
    let own = a.moving_time;
    let fastest = standing
        .prior_attempt_seconds
        .iter()
        .copied()
        .chain(Some(own))
        .min()
        .unwrap_or(own);
    let skipped = standing
        .prior_attempt_seconds
        .len()
        .saturating_sub(LATEST_ATTEMPTS_MAX);
    let prior = &standing.prior_attempt_seconds[skipped..];
    let mut dots: Vec<AttemptDot> = prior
        .iter()
        .map(|seconds| AttemptDot {
            current: false,
            record: *seconds == fastest,
        })
        .collect();
    // The latest is told apart from an earlier time of the same length by position alone.
    dots.push(AttemptDot {
        current: true,
        record: own == fastest && !prior.contains(&fastest),
    });
    Some(Headline {
        kind: "route",
        label: standing.route_name.clone(),
        hero,
        detail,
        dots,
    })
}

fn load_headline(
    a: &crate::FfiActivityMetrics,
    comparison: &WidgetLatestComparison,
    ctx: &FfiWidgetContext,
) -> Option<Headline> {
    let load = positive(a.training_load)?;
    let label = phrase(ctx, "systemSurfaces.latest.load")?;
    let detail = load_against_typical(a.training_load, comparison).and_then(|typical| {
        fill(
            ctx,
            "systemSurfaces.latest.loadVsTypical",
            &[(
                "percent",
                format!(
                    "{}{}%",
                    if typical.delta_pct > 0 { "+" } else { "" },
                    typical.delta_pct
                ),
            )],
        )
    });
    Some(Headline {
        kind: "load",
        label,
        hero: int_text(load),
        detail,
        dots: Vec::new(),
    })
}

fn route_standing(comparison: &WidgetLatestComparison) -> Option<RouteStanding> {
    let WidgetRouteStanding {
        route_name,
        rank,
        attempt_count,
        time_delta_seconds,
        prior_attempt_seconds,
    } = comparison.route.as_ref()?;
    let skipped = prior_attempt_seconds
        .len()
        .saturating_sub(LATEST_ATTEMPTS_MAX);
    Some(RouteStanding {
        name: route_name.clone(),
        rank: *rank,
        attempt_count: *attempt_count,
        gap_seconds: *time_delta_seconds,
        gap_label: time_delta_seconds.map(|gap| format_duration(f64::from(gap.unsigned_abs()))),
        attempt_seconds: prior_attempt_seconds[skipped..].to_vec(),
    })
}

/// The fallback for an activity with no route standing: its own load against
/// the typical one. Absent when either load is missing, so a zero is never
/// divided by and an unrecorded load is never read as a measured one.
fn load_vs_typical(
    load: Option<f64>,
    comparison: &WidgetLatestComparison,
) -> Option<LoadVsTypical> {
    if comparison.route.is_some() {
        return None;
    }
    load_against_typical(load, comparison)
}

/// The load against the typical one, whether or not the activity has a route.
fn load_against_typical(
    load: Option<f64>,
    comparison: &WidgetLatestComparison,
) -> Option<LoadVsTypical> {
    let load = finite(load?);
    let typical = finite(comparison.typical_load?);
    (load > 0.0 && typical > 0.0).then(|| LoadVsTypical {
        typical: js_round(typical * 10.0) / 10.0,
        delta_pct: js_round((load - typical) / typical * 100.0) as i64,
    })
}

/// What a sport is read by: a ride by its climbing and power, a run or a swim
/// by its pace, the rest by distance and time alone. A figure the activity has
/// no reading for is left out, never printed as zero.
fn sport_stats(a: &crate::FfiActivityMetrics, ctx: &FfiWidgetContext) -> Vec<SportStat> {
    let distance = finite(a.distance);
    let moving = f64::from(a.moving_time);
    let stat = |id, key, value| SportStat {
        id,
        label: translate(ctx, key).to_string(),
        value,
    };
    let mut stats = vec![
        stat(
            "distance",
            "activity.distance",
            format_distance(distance, ctx),
        ),
        stat(
            "movingTime",
            "recording.fields.movingTime",
            format_duration(moving),
        ),
    ];
    let speed = (moving > 0.0 && distance > 0.0).then(|| distance / moving);
    if crate::sport::is_cycling(&a.sport_type) {
        let climb = finite(a.elevation_gain);
        if climb > 0.0 {
            let value = if ctx.is_metric {
                format!("{} m", number_text(&int_text(climb), ctx))
            } else {
                format!("{} ft", number_text(&int_text(climb * M_TO_FT), ctx))
            };
            stats.push(stat(
                "elevationGain",
                "recording.fields.elevationGain",
                value,
            ));
        }
        if let Some(watts) = a.avg_power.filter(|w| *w > 0) {
            stats.push(stat("avgPower", "activity.power", format!("{watts} W")));
        }
    } else if crate::sport::is_swimming(&a.sport_type) {
        if let Some(speed) = speed {
            let unit = if ctx.is_metric { "/100 m" } else { "/100 yd" };
            stats.push(stat(
                "pace",
                "metrics.pace",
                format!("{} {unit}", format_swim_pace(speed, ctx.is_metric)),
            ));
        }
    } else if crate::sport::shows_pace(&a.sport_type)
        && let Some(speed) = speed
    {
        let unit = if ctx.is_metric { "/km" } else { "/mi" };
        stats.push(stat(
            "pace",
            "metrics.pace",
            format!("{} {unit}", format_pace_compact(speed, ctx.is_metric)),
        ));
    }
    stats
}

/// The daily fitness, fatigue and form series, oldest first.
#[derive(Clone, Copy)]
struct LoadSeries<'a> {
    fitness: &'a [i32],
    fatigue: &'a [i32],
    form: &'a [i32],
}

fn compose_impact(
    ctx: &FfiWidgetContext,
    as_percent: bool,
    clock: Clock,
    series: LoadSeries<'_>,
    latest: Option<&Latest>,
    w: Option<&WidgetWellnessSummary>,
) -> Option<Impact> {
    let LoadSeries {
        fitness,
        fatigue,
        form,
    } = series;
    let latest = latest?;
    if form.len() < 2 || fitness.len() < 2 || fatigue.len() < 2 {
        return None;
    }
    let age_days = (clock.now_wall_seconds as f64 - latest.date) / SECONDS_PER_DAY as f64;
    if !(0.0..=IMPACT_MAX_AGE_DAYS).contains(&age_days) {
        return None;
    }
    // The pair is the activity's own day and the day before it, found by
    // counting back the whole calendar days between the two wall-clock dates.
    let days_back = clock.now_wall_seconds.div_euclid(SECONDS_PER_DAY)
        - (latest.date / SECONDS_PER_DAY as f64).floor() as i64;
    let day = form.len() as i64 - 1 - days_back;
    if day < 1 {
        return None;
    }
    let day = day as usize;
    let at = |series: &[i32], i: usize| f64::from(series.get(i).copied().unwrap_or(0));
    let delta = |series: &[i32]| at(series, day) - at(series, day - 1);
    let form_after = at(form, day);
    let form_before = at(form, day - 1);
    let today = w.filter(|_| days_back == 0);
    let form_before_zone = form_zone(form_before, Some(at(fitness, day - 1)), as_percent);
    // Today's row carries the summary's reading; with none, the carried-forward value is not shown.
    let form_after_unread = today.is_some_and(|w| w.form.is_none());
    let form_after_zone = if form_after_unread {
        None
    } else {
        form_zone(form_after, Some(at(fitness, day)), as_percent)
    };
    let zone_text = |zone: Option<&str>| zone.map(|z| translate(ctx, &zone_key(z)).to_string());
    Some(Impact {
        form_before,
        form_after,
        form_before_text: form_text(form_before, at(fitness, day - 1), as_percent),
        form_after_text: if form_after_unread {
            TEXT_NONE.to_string()
        } else {
            form_text(form_after, at(fitness, day), as_percent)
        },
        form_before_zone,
        form_after_zone,
        form_before_zone_text: zone_text(form_before_zone),
        form_after_zone_text: zone_text(form_after_zone),
        ctl_delta: today.map_or_else(
            || delta(fitness),
            |w| change_from(w.fitness, w.fitness_previous).unwrap_or(0.0),
        ),
        atl_delta: today.map_or_else(
            || delta(fatigue),
            |w| change_from(w.fatigue, w.fatigue_previous).unwrap_or(0.0),
        ),
        tss_added: latest.training_load,
        date_label: latest.date_label.clone(),
    })
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/// A date in the locale's own order, or none when the pattern is not one this can write.
pub(crate) fn write_date(pattern: &DatePattern, date: chrono::NaiveDate) -> Option<String> {
    use chrono::Datelike;
    if pattern.parts.is_empty() {
        return None;
    }
    let mut out = String::new();
    for part in &pattern.parts {
        match part.r#type.as_str() {
            "month" => out.push_str(pattern.months.get(date.month0() as usize)?),
            "day" => out.push_str(&date.day().to_string()),
            "year" => out.push_str(&date.year().to_string()),
            "literal" => out.push_str(&part.value),
            _ => return None,
        }
    }
    Some(out)
}

/// Project and normalise a track into a 0..1 box. Equirectangular, x scaled by
/// the cosine of the mid latitude, which keeps the shape at route scale; y is
/// flipped so it grows downward. The origin is the absence of a fix.
pub fn route_outline(gps: &[GpsPoint], max_points: usize) -> Option<RouteOutline> {
    if gps.len() < 2 {
        return None;
    }
    let positioned = |p: &GpsPoint| crate::net::types::is_recorded_fix(p.latitude, p.longitude);
    let stride = gps.len().div_ceil(max_points.max(1)).max(1);
    let mut sampled: Vec<&GpsPoint> = gps
        .iter()
        .step_by(stride)
        .filter(|p| positioned(p))
        .collect();
    let last_index = gps.len() - 1;
    if !sampled.is_empty() && !last_index.is_multiple_of(stride) && positioned(&gps[last_index]) {
        sampled.push(&gps[last_index]);
    }
    if sampled.len() < 2 {
        return None;
    }
    let mid_lat = (sampled[0].latitude + sampled[sampled.len() - 1].latitude) / 2.0;
    let lon_scale = match mid_lat.to_radians().cos() {
        c if c == 0.0 || c.is_nan() => 1.0,
        c => c,
    };
    let projected: Vec<(f64, f64)> = sampled
        .iter()
        .map(|p| (p.longitude * lon_scale, p.latitude))
        .collect();
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
    );
    for &(x, y) in &projected {
        min_x = min_x.min(x);
        max_x = max_x.max(x);
        min_y = min_y.min(y);
        max_y = max_y.max(y);
    }
    let (w, h) = (max_x - min_x, max_y - min_y);
    // NaN spans fail both tests, so a track of NaN draws nothing.
    if !matches!(w.partial_cmp(&0.0), Some(std::cmp::Ordering::Greater))
        && !matches!(h.partial_cmp(&0.0), Some(std::cmp::Ordering::Greater))
    {
        return None;
    }
    let safe_w = if w > 0.0 { w } else { 1.0 };
    let safe_h = if h > 0.0 { h } else { 1.0 };
    let round3 = |v: f64| js_round(v * 1000.0) / 1000.0;
    let points = projected
        .iter()
        .map(|&(x, y)| {
            [
                round3((x - min_x) / safe_w),
                round3(1.0 - (y - min_y) / safe_h),
            ]
        })
        .collect();
    let aspect = if h > 0.0 {
        (w / h).clamp(0.1, 10.0)
    } else {
        1.0
    };
    Some(RouteOutline {
        points,
        aspect: js_round(aspect * 100.0) / 100.0,
    })
}

// ============================================================================
// Reading and writing
// ============================================================================

/// The strength window in the wall-clock seconds an activity's date is
/// recorded in: today and the 29 days before it, as the strength screen
/// bounds its 30 days.
pub fn strength_bounds(now_wall_seconds: i64) -> (i64, i64) {
    trailing_days_bounds(now_wall_seconds, STRENGTH_WINDOW_DAYS)
}

/// The engine's side of the snapshot, read off `conn` for the week `clock` falls in.
pub fn data_from(conn: &rusqlite::Connection, clock: Clock) -> FfiWidgetSnapshotData {
    let (current_start, current_end, prev_start, prev_end) = week_bounds(clock.now_wall_seconds);
    let (strength_start, strength_end) = strength_bounds(clock.now_wall_seconds);
    FfiWidgetSnapshotData {
        strength_last30: crate::objects::strength::widget_strength_window(
            conn,
            strength_start,
            strength_end,
        )
        .unwrap_or_default(),
        athlete_sex: athlete_sex(conn),
        form_as_percent: crate::persistence::wellness::reads_form_as_percent(conn),
        // The lines cover a year, but a ramp rate older than six weeks is not today's.
        ramp_rate: crate::persistence::wellness::pooled::latest_ramp_rate_to(
            conn,
            FORM_HISTORY_DAYS,
            &crate::persistence::wellness::today_iso(),
        ),
        ..crate::persistence::screens::pooled::widget_snapshot_data(
            conn,
            current_start,
            current_end,
            prev_start,
            prev_end,
            crate::persistence::summary_card_choice::LONGEST_PERIOD_DAYS,
            ROUTE_OUTLINE_MAX_POINTS as u32,
        )
    }
}

/// The athlete's sex as the resolved profile answers it, or none when no
/// profile gives one.
fn athlete_sex(conn: &rusqlite::Connection) -> Option<String> {
    crate::persistence::profile::athlete_profile(conn)?.sex
}

/// The library's snapshot data: `data_from`, less the wellness readings no
/// connected source serves (HRV, RHR and weight) when none does, so a
/// files-only library does not draw figures it never brought. Fitness, form
/// and the ramp rate are not wellness readings and stay. A sample library is
/// composed from `data_from` directly and keeps its wellness.
fn library_data_from(conn: &rusqlite::Connection, clock: Clock) -> FfiWidgetSnapshotData {
    let mut data = data_from(conn, clock);
    let serves_wellness = crate::persistence::library_sources::wellness_source(conn)
        .map(|source| source.available)
        .unwrap_or(false);
    if !serves_wellness {
        if let Some(sparklines) = data.sparklines.as_mut() {
            sparklines.hrv.clear();
            sparklines.hrv_read.clear();
            sparklines.rhr.clear();
            sparklines.rhr_read.clear();
        }
        let wellness = std::mem::take(&mut data.summary.wellness);
        data.summary.wellness = WidgetWellnessSummary {
            hrv: None,
            hrv_trend: None,
            hrv_date: None,
            hrv_previous: None,
            hrv_previous_date: None,
            hrv_basis: None,
            rhr: None,
            rhr_trend: None,
            rhr_date: None,
            rhr_previous: None,
            rhr_previous_date: None,
            rhr_basis: None,
            weight: None,
            weight_trend: None,
            weight_date: None,
            weight_previous: None,
            weight_previous_date: None,
            weight_basis: None,
            ..wellness
        };
    }
    data
}

/// The snapshot as the file holds it.
pub fn snapshot_json(conn: &rusqlite::Connection, ctx: &FfiWidgetContext, clock: Clock) -> String {
    let ctx = with_stored_card_choice(conn, ctx);
    let mut snapshot = compose(&library_data_from(conn, clock), &ctx, clock);
    snapshot.garmin_check_wanted = crate::push::garmin_check::wanted_on(conn);
    serialise(&snapshot)
}

/// `ctx` with the summary card the athlete stored in place of the copy the
/// context carries, which is as old as the last time the app handed one over.
/// A widget placed with no choice of its own follows this card; a placement's
/// own pick is applied over it by the widget. With nothing stored, the
/// context's copy stands.
fn with_stored_card_choice(
    conn: &rusqlite::Connection,
    ctx: &FfiWidgetContext,
) -> FfiWidgetContext {
    let mut ctx = ctx.clone();
    if let Some(choice) = crate::persistence::summary_card_choice::stored_choice(conn) {
        ctx.summary_card = Some(choice);
    }
    ctx
}

/// The snapshot as the file holds it, marked as being from the last sync: for
/// a refresh that redrew the widget from stored rows because its pull did not
/// land. The mark carries the time that sync finished, so the widget shows the
/// age of the numbers and not the age of the redraw.
pub fn snapshot_json_as_of_last_sync(
    conn: &rusqlite::Connection,
    ctx: &FfiWidgetContext,
    clock: Clock,
) -> String {
    let ctx = with_stored_card_choice(conn, ctx);
    let mut snapshot = compose(&library_data_from(conn, clock), &ctx, clock);
    snapshot.garmin_check_wanted = crate::push::garmin_check::wanted_on(conn);
    snapshot.data_as_of = last_sync_seconds(conn);
    snapshot.display.data_as_of_label = Some(translate(&ctx, "time.asOfLastSync").to_string());
    serialise(&snapshot)
}

/// The rows of a sample library, in the shapes the stores take them: what the
/// widgets draw while no account is signed in.
pub struct SampleLibrary {
    pub athlete_json: String,
    pub sport_settings_json: String,
    pub wellness: Vec<crate::persistence::wellness::WellnessRow>,
    /// Activity id, start time in seconds and the untyped body.
    pub activities: Vec<(String, i64, String)>,
    /// The strength sets, each under its activity id.
    pub exercise_sets: Vec<(String, crate::fit::FitExerciseSet)>,
}

/// The snapshot of a sample library, marked as one. The rows go into a scratch
/// database that is dropped with the call, so the athlete's own database is
/// neither read nor written and a later sign-in meets nothing left behind.
pub fn sample_snapshot_json(
    library: &SampleLibrary,
    ctx: &FfiWidgetContext,
    clock: Clock,
) -> rusqlite::Result<String> {
    let mut scratch = crate::persistence::PersistentEngine::in_memory()?;
    scratch.set_athlete_profile(&library.athlete_json)?;
    scratch.set_sport_settings(&library.sport_settings_json)?;
    scratch.upsert_wellness(&library.wellness)?;
    scratch.upsert_activity_bodies_with_metrics(&library.activities)?;
    let mut sessions: std::collections::BTreeMap<&str, Vec<crate::fit::FitExerciseSet>> =
        std::collections::BTreeMap::new();
    for (activity_id, set) in &library.exercise_sets {
        sessions.entry(activity_id).or_default().push(set.clone());
    }
    for (activity_id, sets) in &sessions {
        scratch.settle_exercise_sets(activity_id, sets, crate::persistence::Origin::INTERVALS)?;
    }
    let ctx = FfiWidgetContext {
        demo: true,
        ..ctx.clone()
    };
    Ok(serialise(&compose(
        &data_from(&scratch.db, clock),
        &ctx,
        clock,
    )))
}

fn serialise(snapshot: &WidgetSnapshot) -> String {
    serde_json::to_string(snapshot).unwrap_or_default()
}

/// When the last clean sync finished, in seconds, or none when the library has
/// recorded none or the row does not parse.
fn last_sync_seconds(conn: &rusqlite::Connection) -> Option<i64> {
    let stamp = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::SYNC_LAST_SUCCESS_AT,
    )
    .ok()??;
    chrono::DateTime::parse_from_rfc3339(&stamp)
        .ok()
        .map(|at| at.timestamp())
}

/// The context as the stored row holds it. Every map is written in key order,
/// so the same context always writes the same row.
pub fn context_row(ctx: &FfiWidgetContext) -> String {
    serde_json::to_value(ctx)
        .and_then(|row| serde_json::to_string(&row))
        .unwrap_or_default()
}

/// The context the app last stored, or none before it has stored one. A row
/// that no longer parses reads as none, so a caller leaves the file it has, and
/// so does a context for a sample library, whose file is the app's to write.
pub fn stored_context(conn: &rusqlite::Connection) -> Option<FfiWidgetContext> {
    let json = crate::persistence::settings::setting_from(
        conn,
        crate::persistence::settings::settings_keys::WIDGET_CONTEXT,
    )
    .ok()??;
    serde_json::from_str::<FfiWidgetContext>(&json)
        .ok()
        .filter(|ctx| !ctx.sample)
}

/// The snapshot for a caller with no JavaScript, from the stored context and
/// the device clock. None when the engine is not open or the app has never
/// stored a context, and then the widgets keep the file they have.
pub fn native_snapshot_json() -> Option<String> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        let ctx = stored_context(conn)?;
        Some(snapshot_json(conn, &ctx, Clock::now()))
    })
    .flatten()
}

/// [`native_snapshot_json`], marked as being from the last sync.
pub fn native_snapshot_json_as_of_last_sync() -> Option<String> {
    crate::persistence::read_pool::with_read_conn(|conn| {
        let ctx = stored_context(conn)?;
        Some(snapshot_json_as_of_last_sync(conn, &ctx, Clock::now()))
    })
    .flatten()
}
