//! The in-app summary card entries and the figures they print.

use super::*;

// ---------------------------------------------------------------------------
// Summary card
// ---------------------------------------------------------------------------

/// The metrics a summary card or a widget's own picker offers as its hero, in its picker's order.
pub(super) const SUMMARY_HERO_IDS: [&str; 4] = ["fitness", "form", "hrv", "weekHours"];

/// The metrics the in-app summary card offers, in the order its picker lists them.
pub(super) const SUMMARY_METRIC_IDS: [&str; 10] = [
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

/// The week's time, which reads `0 min` for an empty week and never `0 s`.
pub(super) fn week_duration(ctx: &FfiWidgetContext, seconds: f64) -> String {
    if seconds.is_finite() && seconds >= 1.0 {
        return duration_human(ctx, seconds);
    }
    fill(ctx, "units.minutesValue", &[("value", "0".to_string())])
        .unwrap_or_else(|| "0 min".to_string())
}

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
    // The week's time has no plot of its own, so none is drawn under it.
    let (sparkline, hero_sparkline) = if prefs.show_sparkline && hero.id != "weekHours" {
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
pub(super) fn hero_series(data: &FfiWidgetSnapshotData, id: &str) -> Vec<i32> {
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
pub(super) fn summary_entry(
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
                week_duration(ctx, summary.current_week.total_duration),
                from_glyph(trend.as_deref(), true),
                "default",
            )
        }
        "weekCount" => {
            let trend = summary.week_count_trend.clone();
            entry(
                translate(ctx, "metrics.activityCount"),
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
pub(super) fn display_weight(kg: f64, is_metric: bool) -> (f64, &'static str) {
    let unit = if is_metric {
        WeightUnit::Kilogram
    } else {
        WeightUnit::Pound
    };
    (strength_weight::weight_in_unit(kg, unit), unit.symbol())
}

/// Weight to one decimal at most, a space before the unit.
pub(super) fn weight_text(kg: f64, ctx: &FfiWidgetContext) -> String {
    let (value, unit) = display_weight(kg, ctx.is_metric);
    let rounded = js_round(value * 10.0) / 10.0;
    format!("{} {unit}", number_text(&rounded.to_string(), ctx))
}

pub(super) fn int_text(v: f64) -> String {
    let n = js_round(v);
    if n == 0.0 {
        "0".to_string()
    } else {
        format!("{n}")
    }
}
