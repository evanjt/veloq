//! The records the snapshot is made of: what the app hands over and the file the widgets read.

use super::*;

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
    /// The next eight days of the plan, absent when the plan holds nothing in
    /// them, so a file from before schema 19 and one with no plan read alike.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan: Option<PlanWidget>,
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
