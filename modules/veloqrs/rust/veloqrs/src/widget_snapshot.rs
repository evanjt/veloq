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
mod plan;
mod storage;
mod summary;
mod types;
pub use plan::*;
pub use storage::*;
pub use summary::*;
pub use types::*;

#[cfg(test)]
mod tests;

/// Bumped when the shape changes, so a native can tell a snapshot it cannot read.
pub const SCHEMA_VERSION: u32 = 19;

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
        plan: None,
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
        fitness: line_plot(
            ctx,
            fitness_line,
            LOAD_PLOT_SPAN,
            |id, period_days, days| {
                let delta = ends(fitness, days)?;
                change_words(ctx, "metrics.fitness", id, period_days, days, delta, false)
            },
        ),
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
