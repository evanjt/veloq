use super::super::*;

use std::fmt;

use serde::de::{Deserializer, MapAccess, SeqAccess, Visitor};

use crate::{
    FfiActivityMetrics, FfiClaimBasis, FfiFtpTrend, FfiPaceTrend, FfiPeriodStats,
    FfiWellnessSparklines, WidgetLatestComparison, WidgetRouteStanding, WidgetSummaryCardData,
};

// Midnight plus 53 minutes on the wall clock, so a ride 3000 s earlier is today
// and one 3600 s earlier is yesterday.
const NOW: i64 = 1_733_360_000;

// The two clocks agree at offset zero, which is the case these were written for.
const CLOCK: Clock = Clock {
    now_seconds: NOW,
    now_wall_seconds: NOW,
};

const LABELS: &[(&str, &str)] = &[
    ("metrics.form", "Form"),
    ("metrics.fitness", "Fitness"),
    ("metrics.fatigue", "Fatigue"),
    ("metrics.hrv", "HRV"),
    ("metrics.rhr", "RHR"),
    ("metrics.week", "Week"),
    ("recording.startActivity", "Start Activity"),
    ("fitnessScreen.perWeek", "/Woche"),
    ("fitnessScreen.rampRate", "Ramp"),
    ("metrics.eftp", "eFTP"),
    ("metrics.pace", "Pace"),
    ("metrics.css", "CSS"),
    ("metrics.weight", "Weight"),
    ("formZones.highRisk", "High Risk"),
    ("formZones.optimal", "Optimal"),
    ("formZones.greyZone", "Grey Zone"),
    ("formZones.fresh", "Fresh"),
    ("formZones.transition", "Transition"),
    ("time.today", "Today"),
    ("time.yesterday", "Yesterday"),
    ("systemSurfaces.latest.rank", "{{rank}} of {{total}}"),
    ("systemSurfaces.latest.fastest", "Your fastest"),
    ("systemSurfaces.latest.offBest", "{{gap}} off your best"),
    ("systemSurfaces.latest.load", "Load"),
    (
        "systemSurfaces.latest.loadVsTypical",
        "{{percent}} vs your typical load",
    ),
    ("systemSurfaces.latest.sectionPrs", "Section PRs {{number}}"),
];

/// The engine data and app settings one snapshot is composed from.
#[derive(Clone)]
struct Raw {
    sparklines: Option<FfiWellnessSparklines>,
    summary: Option<WidgetSummaryCardData>,
    latest: Option<FfiActivityMetrics>,
    latest_is_pr: bool,
    comparison: WidgetLatestComparison,
    ramp_rate: Option<f64>,
    summary_prefs: Option<SummaryPrefs>,
    form_as_percent: bool,
    is_metric: bool,
    weight_kg: Option<f64>,
}

fn series(
    fitness: &[i32],
    fatigue: &[i32],
    form: &[i32],
    hrv: &[i32],
    rhr: &[i32],
) -> FfiWellnessSparklines {
    FfiWellnessSparklines {
        fitness: fitness.to_vec(),
        fatigue: fatigue.to_vec(),
        form: form.to_vec(),
        hrv: hrv.to_vec(),
        rhr: rhr.to_vec(),
        ..Default::default()
    }
}

/// Every series held at one value per day, beside the given fitness.
fn steady_beside(fitness: &[i32]) -> FfiWellnessSparklines {
    let n = fitness.len();
    series(
        fitness,
        &vec![20; n],
        &vec![5; n],
        &vec![60; n],
        &vec![50; n],
    )
}

fn make_raw() -> Raw {
    Raw {
        // Oldest first, the last entry today, as the engine returns them.
        sparklines: Some(series(
            &[66, 67, 68, 69, 70, 71, 72],
            &[66, 68, 70, 72, 74, 76, 80],
            &[0, -1, -2, -3, -4, -5, -8],
            &[62, 63, 67, 64, 66, 65, 68],
            &[47, 48, 49, 50, 48, 49, 48],
        )),
        summary: Some(WidgetSummaryCardData {
            current_week: FfiPeriodStats {
                count: 4,
                total_duration: 23_400.0,
                total_distance: 184_000.0,
                total_tss: 412.0,
                loadless_count: 0,
            },
            prev_week: FfiPeriodStats {
                count: 3,
                total_duration: 19_000.0,
                total_distance: 150_000.0,
                total_tss: 349.0,
                loadless_count: 0,
            },
            ftp_trend: FfiFtpTrend {
                latest_ftp: Some(251),
                previous_ftp: Some(245),
                glyph: Some("↑".to_string()),
                ..Default::default()
            },
            run_pace_trend: FfiPaceTrend {
                latest_pace: Some(3.4),
                previous_pace: Some(3.3),
                ..Default::default()
            },
            ..Default::default()
        }),
        latest: Some(FfiActivityMetrics {
            activity_id: "i123".to_string(),
            name: "Morning Ride".to_string(),
            // Earlier today, so the impact applies.
            date: (NOW - 3000) as f64,
            distance: 42_100.0,
            moving_time: 5660,
            training_load: Some(62.0),
            sport_type: "Ride".to_string(),
            ..Default::default()
        }),
        latest_is_pr: false,
        comparison: WidgetLatestComparison::default(),
        ramp_rate: None,
        summary_prefs: Some(SummaryPrefs {
            enabled: true,
            hero_metric: "fitness".to_string(),
            show_sparkline: true,
            show_fatigue_line: false,
            supporting_metrics: ["fitness", "ftp", "weekHours", "weight"]
                .map(String::from)
                .to_vec(),
            period: "1m".to_string(),
        }),
        form_as_percent: false,
        is_metric: true,
        weight_kg: None,
    }
}

fn english_dates() -> DateWords {
    let literal = |kind: &str, value: &str| DatePart {
        r#type: kind.to_string(),
        value: value.to_string(),
    };
    DateWords {
        weekdays: [
            "Sunday",
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
        ]
        .map(String::from)
        .to_vec(),
        month_day: DatePattern {
            parts: vec![
                literal("month", ""),
                literal("literal", " "),
                literal("day", ""),
            ],
            months: [
                "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
            ]
            .map(String::from)
            .to_vec(),
        },
        ..Default::default()
    }
}

fn context(raw: &Raw) -> FfiWidgetContext {
    FfiWidgetContext {
        locale: "en-AU".to_string(),
        is_metric: raw.is_metric,
        strings: LABELS
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        dates: english_dates(),
        summary_card: raw.summary_prefs.clone(),
        theme: WidgetTheme {
            light: Some(WidgetPalette {
                primary: "#0D9488".to_string(),
                gold: "#D4AF37".to_string(),
                form_optimal: "#66BB6A".to_string(),
                fatigue: "#A855F7".to_string(),
                ..WidgetPalette::default()
            }),
            dark: Some(WidgetPalette {
                primary: "#2DD4BF".to_string(),
                form_optimal: "#66BB6A".to_string(),
                fatigue: "#C084FC".to_string(),
                ..WidgetPalette::default()
            }),
        },
        activity_tints: [
            ("Ride", "#3B82F6"),
            ("Run", "#F97316"),
            ("Other", "#64748B"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect(),
        ..Default::default()
    }
}

/// Stands in for the engine's wellness summary: each value is the newest
/// sparkline entry and each arrow the sign of its move from the entry before.
fn engine_wellness(sp: &FfiWellnessSparklines) -> WidgetWellnessSummary {
    let last = |s: &[i32]| s.last().map(|v| f64::from(*v));
    let previous = |s: &[i32]| (s.len() >= 2).then(|| f64::from(s[s.len() - 2]));
    let arrow = |s: &[i32]| {
        let glyph = match s {
            [.., before, today] if today > before => "↑",
            [.., before, today] if today < before => "↓",
            _ => "→",
        };
        Some(glyph.to_string())
    };
    WidgetWellnessSummary {
        fitness: last(&sp.fitness),
        fitness_trend: arrow(&sp.fitness),
        form: last(&sp.form),
        form_trend: arrow(&sp.form),
        hrv: last(&sp.hrv),
        hrv_trend: arrow(&sp.hrv),
        rhr: last(&sp.rhr),
        rhr_trend: arrow(&sp.rhr),
        fatigue: last(&sp.fatigue),
        fitness_previous: previous(&sp.fitness),
        fatigue_previous: previous(&sp.fatigue),
        form_previous: previous(&sp.form),
        hrv_previous: previous(&sp.hrv),
        rhr_previous: previous(&sp.rhr),
        fatigue_basis: earlier(&sp.fatigue),
        ..Default::default()
    }
}

/// Every entry before the newest as an earlier reading, which is what the
/// engine counts toward its floor.
fn earlier(s: &[i32]) -> Option<FfiClaimBasis> {
    Some(FfiClaimBasis {
        baseline: "earlierReading".to_string(),
        population: s.len().saturating_sub(1) as u32,
    })
}

fn compose_raw(raw: &Raw) -> WidgetSnapshot {
    compose(&data_of(raw), &context(raw), CLOCK)
}

fn data_of(raw: &Raw) -> FfiWidgetSnapshotData {
    let mut summary = raw.summary.clone().unwrap_or_default();
    // The engine has no wellness summary to give without a summary or a series.
    if let (Some(sp), Some(_)) = (&raw.sparklines, &raw.summary) {
        summary.wellness = engine_wellness(sp);
        summary.wellness.weight = raw.weight_kg;
        summary.wellness.weight_trend = raw.weight_kg.map(|_| "↓".to_string());
    }
    FfiWidgetSnapshotData {
        form_as_percent: raw.form_as_percent,
        sparklines: raw.sparklines.clone(),
        summary,
        latest: raw.latest.clone(),
        latest_is_pr: raw.latest_is_pr,
        latest_comparison: raw.comparison.clone(),
        latest_gps: Vec::new(),
        ramp_rate: raw.ramp_rate,
        ..Default::default()
    }
}

fn snapshot() -> WidgetSnapshot {
    compose_raw(&make_raw())
}

fn with_latest_date(date: i64) -> Raw {
    let mut raw = make_raw();
    raw.latest.as_mut().unwrap().date = date as f64;
    raw
}

fn sparklines_mut(raw: &mut Raw) -> &mut FfiWellnessSparklines {
    raw.sparklines.as_mut().unwrap()
}

fn json(snapshot: &WidgetSnapshot) -> serde_json::Value {
    serde_json::to_value(snapshot).unwrap()
}

/// Counts the non-finite numbers in a value. JSON writes NaN as null, so the
/// scan goes through MessagePack, which keeps the float as it is.
struct NonFinite(usize);

impl<'de> serde::Deserialize<'de> for NonFinite {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_any(NonFiniteVisitor)
    }
}

struct NonFiniteVisitor;

impl<'de> Visitor<'de> for NonFiniteVisitor {
    type Value = NonFinite;

    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("any value")
    }

    fn visit_bool<E>(self, _: bool) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_i64<E>(self, _: i64) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_u64<E>(self, _: u64) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_f64<E>(self, v: f64) -> Result<NonFinite, E> {
        Ok(NonFinite(usize::from(!v.is_finite())))
    }

    fn visit_str<E>(self, _: &str) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_bytes<E>(self, _: &[u8]) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_unit<E>(self) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_none<E>(self) -> Result<NonFinite, E> {
        Ok(NonFinite(0))
    }

    fn visit_some<D: Deserializer<'de>>(self, d: D) -> Result<NonFinite, D::Error> {
        serde::Deserialize::deserialize(d)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<NonFinite, A::Error> {
        let mut n = 0;
        while let Some(NonFinite(k)) = seq.next_element()? {
            n += k;
        }
        Ok(NonFinite(n))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<NonFinite, A::Error> {
        let mut n = 0;
        while let Some((NonFinite(k), NonFinite(v))) = map.next_entry()? {
            n += k + v;
        }
        Ok(NonFinite(n))
    }
}

fn assert_all_finite(snapshot: &WidgetSnapshot) {
    let bytes = rmp_serde::to_vec_named(snapshot).unwrap();
    let NonFinite(n) = rmp_serde::from_slice(&bytes).unwrap();
    assert_eq!(n, 0, "the snapshot carries {n} non-finite numbers");
}

// ---------------------------------------------------------------------------
// The composed snapshot
// ---------------------------------------------------------------------------

#[test]
fn computes_today_against_yesterday_trends_with_a_deadband() {
    let s = snapshot();
    assert_eq!(
        s.metrics.form,
        MetricValue {
            value: -8.0,
            trend_dir: "down",
            verdict: "moved",
            delta_vs_yesterday: Some(-3.0),
            zone: Some("greyZone"),
            text: Some("-8".to_string()),
            spoken: "Form -8".to_string(),
        }
    );
    assert_eq!(
        s.metrics.fitness,
        MetricValue {
            value: 72.0,
            trend_dir: "up",
            verdict: "improved",
            delta_vs_yesterday: Some(1.0),
            zone: None,
            text: None,
            spoken: "Fitness 72".to_string(),
        }
    );
    assert_eq!(s.metrics.fatigue.trend_dir, "up");
}

#[test]
fn assigns_the_form_zone_from_the_intervals_icu_tsb_boundaries() {
    let zone_for = |tsb: i32| {
        let mut raw = make_raw();
        sparklines_mut(&mut raw).form = vec![tsb, tsb];
        compose_raw(&raw).metrics.form.zone
    };
    assert_eq!(zone_for(-35), Some("highRisk"));
    assert_eq!(zone_for(-20), Some("optimal"));
    assert_eq!(zone_for(0), Some("greyZone"));
    assert_eq!(zone_for(10), Some("fresh"));
    assert_eq!(zone_for(30), Some("transition"));
}

#[test]
fn expresses_the_latest_activity_impact_on_the_trend() {
    let impact = snapshot().impact.expect("an impact");
    assert_eq!(impact.form_before, -5.0);
    assert_eq!(impact.form_after, -8.0);
    assert_eq!(impact.form_before_text, "-5");
    assert_eq!(impact.form_after_text, "-8");
    assert_eq!(impact.form_before_zone, Some("greyZone"));
    assert_eq!(impact.form_after_zone, Some("greyZone"));
    assert_eq!(impact.ctl_delta, 1.0);
    assert_eq!(impact.atl_delta, 4.0);
    assert_eq!(impact.tss_added, Some(62.0));
    assert_eq!(impact.date_label, "Today");
}

#[test]
fn pairs_a_ride_from_yesterday_with_the_points_ending_on_its_own_day() {
    // 23:53 yesterday on the wall clock.
    let s = compose_raw(&with_latest_date(NOW - 3600));
    let impact = s.impact.expect("an impact");
    assert_eq!(impact.form_before, -4.0);
    assert_eq!(impact.form_after, -5.0);
    assert_eq!(impact.ctl_delta, 1.0);
    assert_eq!(impact.atl_delta, 2.0);
    assert_eq!(impact.tss_added, Some(62.0));
    assert_eq!(
        s.display.impact_line.as_deref(),
        Some("Form -4 → -5 · +62 TSS")
    );
}

#[test]
fn pairs_a_ride_from_two_days_ago_with_the_points_ending_on_that_day() {
    let impact = compose_raw(&with_latest_date(NOW - 86_400 - 3600))
        .impact
        .expect("an impact");
    assert_eq!(impact.form_before, -3.0);
    assert_eq!(impact.form_after, -4.0);
    assert_eq!(impact.ctl_delta, 1.0);
    assert_eq!(impact.atl_delta, 2.0);
}

#[test]
fn suppresses_the_impact_when_the_ride_day_has_no_earlier_point_in_the_series() {
    let mut raw = with_latest_date(NOW - 86_400 - 3600);
    let sp = sparklines_mut(&mut raw);
    sp.form = vec![-5, -8];
    sp.fitness = vec![71, 72];
    sp.fatigue = vec![76, 80];
    assert_eq!(compose_raw(&raw).impact, None);
}

#[test]
fn zones_the_impact_before_and_after_values_independently() {
    let mut raw = make_raw();
    sparklines_mut(&mut raw).form = vec![-2, 0, 2, 4, 6, 8, -12];
    let impact = compose_raw(&raw).impact.expect("an impact");
    // 8 yesterday, -12 today.
    assert_eq!(impact.form_before_zone, Some("fresh"));
    assert_eq!(impact.form_after_zone, Some("optimal"));
}

#[test]
fn suppresses_the_impact_and_its_line_for_a_stale_latest_activity() {
    let s = compose_raw(&with_latest_date(NOW - 5 * 86_400));
    assert_eq!(s.impact, None);
    assert_eq!(s.display.impact_line, None);
    let shape = json(&s);
    assert!(shape["impact"].is_null());
    assert!(shape["display"]["impactLine"].is_null());
}

#[test]
fn computes_the_weekly_delta_percent_and_none_when_last_week_had_no_load() {
    assert_eq!(snapshot().weekly.delta_pct, Some(18));
    let mut no_prev = make_raw();
    no_prev.summary.as_mut().unwrap().prev_week.total_tss = 0.0;
    let s = compose_raw(&no_prev);
    assert_eq!(s.weekly.delta_pct, None);
    assert!(json(&s)["weekly"]["deltaPct"].is_null());
}

#[test]
fn is_null_safe_with_no_engine_data_and_never_emits_a_non_finite_number() {
    let ctx = FfiWidgetContext {
        locale: "en-US".to_string(),
        is_metric: true,
        ..Default::default()
    };
    let s = compose(&FfiWidgetSnapshotData::default(), &ctx, CLOCK);
    assert_eq!(
        s.metrics.form,
        MetricValue {
            value: 0.0,
            trend_dir: "flat",
            verdict: "flat",
            delta_vs_yesterday: None,
            zone: None,
            text: Some("-".to_string()),
            spoken: "metrics.form".to_string(),
        }
    );
    assert_eq!(s.metrics.ramp_rate.value, 0.0);
    assert_eq!(s.weekly.tss, 0);
    assert_eq!(s.weekly.count, 0);
    assert_eq!(s.weekly.delta_pct, None);
    assert_eq!(s.latest, None);
    assert_eq!(s.impact, None);
    assert_all_finite(&s);
}

// ---------------------------------------------------------------------------
// The route outline
// ---------------------------------------------------------------------------

// A real intervals.icu week, where fitness falls and form rises, so reading
// the series newest first would be unmistakable rather than off by a little.
#[test]
fn reports_the_newest_day_matching_what_the_fitness_tab_shows() {
    let mut raw = make_raw();
    raw.sparklines = Some(series(
        &[37, 36, 35, 34, 35, 34, 33, 32],
        &[34, 29, 25, 22, 25, 21, 19, 16],
        &[3, 7, 10, 12, 10, 13, 14, 16],
        &[60, 61, 62, 63, 64, 65, 66, 67],
        &[50, 50, 49, 49, 48, 48, 47, 46],
    ));
    let s = compose_raw(&raw);

    assert_eq!(s.metrics.fitness.value, 32.0);
    assert_eq!(s.metrics.fatigue.value, 16.0);
    assert_eq!(s.metrics.form.value, 16.0);
    assert_eq!(s.metrics.hrv.value, 67.0);
    assert_eq!(s.metrics.rhr.value, 46.0);

    assert_eq!(s.metrics.fitness.trend_dir, "down");
    assert_eq!(s.metrics.form.trend_dir, "up");
}

// ---------------------------------------------------------------------------
// One entry per calendar day: the last is today, the one before yesterday
// ---------------------------------------------------------------------------

/// Thirty days of fitness, climbing by one a day to 60 today.
fn thirty_days() -> Vec<i32> {
    (31..=60).collect()
}

fn snapshot_of_fitness(fitness: &[i32]) -> WidgetSnapshot {
    let mut raw = make_raw();
    raw.sparklines = Some(steady_beside(fitness));
    compose_raw(&raw)
}

#[test]
fn takes_yesterday_from_the_entry_before_last() {
    let s = snapshot_of_fitness(&thirty_days());
    assert_eq!(s.metrics.fitness.value, 60.0);
    assert_eq!(s.metrics.fitness.delta_vs_yesterday, Some(1.0));
}

#[test]
fn reads_a_flat_stretch_as_flat_rather_than_as_missing_days() {
    let mut flat_end = thirty_days()[..27].to_vec();
    flat_end.extend([58, 58, 58]);
    let s = snapshot_of_fitness(&flat_end);
    assert_eq!(s.metrics.fitness.delta_vs_yesterday, Some(0.0));
    assert_eq!(s.metrics.fitness.trend_dir, "flat");
}

#[test]
fn answers_on_a_series_shorter_than_the_ramp_window() {
    assert_eq!(
        snapshot_of_fitness(&[40, 42, 44]).metrics.fitness.value,
        44.0
    );
}

// ---------------------------------------------------------------------------
// The ramp rate is the stored figure, never one derived from the sparkline
// ---------------------------------------------------------------------------

fn snapshot_of_ramp(ramp_rate: Option<f64>) -> WidgetSnapshot {
    let mut raw = make_raw();
    raw.ramp_rate = ramp_rate;
    // Climbing one a day, so a ramp derived from the sparkline would read 6.
    raw.sparklines = Some(steady_beside(&thirty_days()));
    compose_raw(&raw)
}

#[test]
fn takes_the_stored_ramp_rather_than_the_sparkline_it_sits_beside() {
    assert_eq!(snapshot_of_ramp(Some(2.3)).metrics.ramp_rate.value, 2.3);
}

#[test]
fn carries_a_negative_ramp_through() {
    assert_eq!(snapshot_of_ramp(Some(-4.6)).metrics.ramp_rate.value, -4.6);
}

#[test]
fn reads_a_zero_ramp_before_wellness_has_synced_never_nan() {
    let s = snapshot_of_ramp(None);
    assert_eq!(s.metrics.ramp_rate.value, 0.0);
    assert_all_finite(&s);
}

// ---------------------------------------------------------------------------
// Form readouts under the percentage setting
// ---------------------------------------------------------------------------

fn snapshot_of_form(fitness_today: i32, as_percent: bool) -> WidgetSnapshot {
    let mut raw = make_raw();
    raw.form_as_percent = as_percent;
    let sp = sparklines_mut(&mut raw);
    sp.fitness = vec![40, fitness_today];
    sp.fatigue = vec![44, fitness_today + 8];
    sp.form = vec![-4, -8];
    raw.summary_prefs.as_mut().unwrap().supporting_metrics = vec!["form".to_string()];
    compose_raw(&raw)
}

fn form_entry(s: &WidgetSnapshot) -> &SummaryEntry {
    let card = s.summary_card.as_ref().expect("a summary card");
    card.entries
        .iter()
        .find(|e| e.id == "form")
        .expect("a form entry")
}

#[test]
fn prints_every_form_readout_as_a_percentage_of_fitness() {
    let s = snapshot_of_form(40, true);
    let impact = s.impact.as_ref().expect("an impact");
    assert_eq!(s.metrics.form.text.as_deref(), Some("-20%"));
    assert_eq!(form_entry(&s).value, "-20%");
    assert_eq!(impact.form_before_text, "-10%");
    assert_eq!(impact.form_after_text, "-20%");
    assert_eq!(
        s.display.impact_line.as_deref(),
        Some("Form -10% → -20% · +62 TSS")
    );
}

#[test]
fn prints_no_number_and_no_zone_when_the_denominator_is_zero() {
    let s = snapshot_of_form(0, true);
    let impact = s.impact.as_ref().expect("an impact");
    assert_eq!(s.metrics.form.text.as_deref(), Some("-"));
    assert_eq!(s.metrics.form.zone, None);
    let shape = json(&s);
    let form = shape["metrics"]["form"].as_object().unwrap();
    assert!(
        !form.contains_key("zone"),
        "a form with no zone must omit the field"
    );
    assert_eq!(form_entry(&s).value, "-");
    assert_eq!(impact.form_after_text, "-");
    let line = s.display.impact_line.as_deref().expect("an impact line");
    assert!(!line.contains("-8"), "the line printed a raw TSB: {line}");
}

#[test]
fn restores_the_absolute_readouts_with_the_setting_off() {
    let s = snapshot_of_form(40, false);
    let impact = s.impact.as_ref().expect("an impact");
    assert_eq!(s.metrics.form.text.as_deref(), Some("-8"));
    assert_eq!(form_entry(&s).value, "-8");
    assert_eq!(impact.form_before_text, "-4");
    assert_eq!(impact.form_after_text, "-8");
    assert_eq!(
        s.display.impact_line.as_deref(),
        Some("Form -4 → -8 · +62 TSS")
    );
}

// ---------------------------------------------------------------------------
// The empty library flag
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The summary card's chosen hero, its sparkline and its supporting metrics
// ---------------------------------------------------------------------------

fn prefs(hero: &str, supporting: &[&str]) -> SummaryPrefs {
    SummaryPrefs {
        enabled: true,
        hero_metric: hero.to_string(),
        show_sparkline: true,
        show_fatigue_line: false,
        supporting_metrics: supporting.iter().map(|id| id.to_string()).collect(),
        period: "1m".to_string(),
    }
}

fn card_of(raw: &Raw) -> SummaryCard {
    compose_raw(raw).summary_card.expect("a summary card")
}

#[test]
fn carries_the_fatigue_line_choice_and_reads_off_when_the_pref_lacks_it() {
    let mut raw = make_raw();
    raw.summary_prefs = Some(SummaryPrefs {
        show_fatigue_line: true,
        ..prefs("fitness", &["rhr"])
    });
    assert!(card_of(&raw).fatigue_line);
    raw.summary_prefs = Some(prefs("fitness", &["rhr"]));
    assert!(!card_of(&raw).fatigue_line);

    let from_old: SummaryPrefs = serde_json::from_str(
        r#"{"enabled":true,"heroMetric":"hrv","showSparkline":false,"supportingMetrics":["rhr"]}"#,
    )
    .unwrap();
    assert!(!from_old.show_fatigue_line);
    assert!(!from_old.show_sparkline, "the other choices are kept");
}

#[test]
fn leaves_weight_out_with_no_reading_as_the_app_card_does_never_a_zero() {
    let mut raw = make_raw();
    raw.summary_prefs = Some(prefs("hrv", &["rhr", "weight", "ftp"]));
    raw.weight_kg = None;
    let card = card_of(&raw);
    let ids: Vec<&str> = card.entries.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(ids, ["rhr", "ftp"]);
    assert!(card.entries.iter().all(|e| e.value != "0"));
}

// ---------------------------------------------------------------------------
// What the latest activity is compared against
// ---------------------------------------------------------------------------

/// The 2nd fastest of 14 attempts: 13 other times, one of them the best.
fn standing_second_of_fourteen() -> WidgetRouteStanding {
    WidgetRouteStanding {
        route_name: "Lake loop".to_string(),
        rank: Some(2),
        attempt_count: 14,
        time_delta_seconds: Some(95),
        prior_attempt_seconds: (0..13).map(|i| 5565 + i * 20).collect(),
    }
}

fn latest_of(raw: &Raw) -> Latest {
    compose_raw(raw).latest.expect("a latest activity")
}

fn with_sport(sport: &str, edit: impl FnOnce(&mut FfiActivityMetrics)) -> Raw {
    let mut raw = make_raw();
    let latest = raw.latest.as_mut().unwrap();
    latest.sport_type = sport.to_string();
    edit(latest);
    raw
}

#[test]
fn the_latest_activity_takes_the_tint_of_its_sport_family() {
    let run = latest_of(&with_sport("TrailRun", |_| {}));
    assert_eq!(run.tint_hex, "#F97316");
    let unlisted = latest_of(&with_sport("Quidditch", |_| {}));
    assert_eq!(unlisted.tint_hex, "#64748B");
}

#[test]
fn an_activity_second_fastest_of_fourteen_attempts_composes_rank_two_and_the_gap_to_the_fastest() {
    let mut raw = make_raw();
    raw.comparison.route = Some(standing_second_of_fourteen());
    let latest = latest_of(&raw);

    let route = latest.route.expect("a matched route");
    assert_eq!(route.name, "Lake loop");
    assert_eq!(route.rank, Some(2));
    assert_eq!(route.attempt_count, 14);
    assert_eq!(route.gap_seconds, Some(95));
    assert_eq!(route.gap_label.as_deref(), Some("1:35"));
    assert_eq!(
        latest.load_vs_typical, None,
        "a matched route needs no fallback"
    );
}

#[test]
fn a_route_record_has_no_gap_to_close_and_an_unranked_attempt_has_no_rank() {
    let mut raw = make_raw();
    raw.comparison.route = Some(WidgetRouteStanding {
        rank: Some(1),
        time_delta_seconds: Some(0),
        ..standing_second_of_fourteen()
    });
    let route = latest_of(&raw).route.expect("a matched route");
    assert_eq!(route.rank, Some(1));
    assert_eq!(route.gap_seconds, Some(0));
    assert_eq!(route.gap_label.as_deref(), Some("0:00"));

    raw.comparison.route = Some(WidgetRouteStanding {
        rank: None,
        time_delta_seconds: None,
        ..standing_second_of_fourteen()
    });
    let route = latest_of(&raw).route.expect("a matched route");
    assert_eq!(route.rank, None);
    assert_eq!(route.gap_seconds, None);
    assert_eq!(route.gap_label, None);
}

#[test]
fn an_unmatched_activity_composes_the_load_against_its_typical_load_and_no_rank() {
    let mut raw = make_raw();
    raw.comparison.typical_load = Some(50.0);
    let latest = latest_of(&raw);

    assert_eq!(latest.route, None);
    let load = latest.load_vs_typical.expect("the load fallback");
    assert_eq!(load.typical, 50.0);
    assert_eq!(load.delta_pct, 24, "62 against 50 is 24 per cent over");
    let value = json(&compose_raw(&raw));
    assert!(value["latest"]["route"].is_null());
}

#[test]
fn a_load_below_the_typical_load_reads_as_a_negative_percentage() {
    let mut raw = make_raw();
    raw.comparison.typical_load = Some(124.0);
    let load = latest_of(&raw).load_vs_typical.expect("the load fallback");
    assert_eq!(load.delta_pct, -50);
}

#[test]
fn no_fallback_without_a_typical_load_or_without_a_load_of_its_own() {
    let mut raw = make_raw();
    assert_eq!(latest_of(&raw).load_vs_typical, None, "no typical load");

    raw.comparison.typical_load = Some(50.0);
    raw.latest.as_mut().unwrap().training_load = None;
    assert_eq!(latest_of(&raw).load_vs_typical, None, "no load recorded");

    raw.latest.as_mut().unwrap().training_load = Some(62.0);
    raw.comparison.typical_load = Some(0.0);
    assert_eq!(
        latest_of(&raw).load_vs_typical,
        None,
        "a typical of zero divides nothing"
    );
}

// ---------------------------------------------------------------------------
// What the Last activity widget leads with
// ---------------------------------------------------------------------------

#[test]
fn the_headline_reaches_the_natives_under_the_names_they_read() {
    let mut raw = make_raw();
    raw.comparison.route = Some(standing_second_of_fourteen());
    let value = json(&compose_raw(&raw));
    let headline = &value["latest"]["headline"];
    assert_eq!(headline["kind"], "route");
    assert_eq!(headline["hero"], "2 of 14");
    assert_eq!(headline["dots"].as_array().map(Vec::len), Some(14));
    assert_eq!(headline["dots"][13]["current"], true);
    assert_eq!(value["latest"]["loadText"], "Load 62");
}

/// Rank 2 of 25, where the record is the oldest attempt and so falls outside
/// the newest twenty that the dots draw.
#[test]
fn a_record_outside_the_drawn_attempts_marks_no_dot_gold() {
    let mut raw = make_raw();
    raw.latest.as_mut().unwrap().moving_time = 3_350;
    raw.comparison.route = Some(WidgetRouteStanding {
        route_name: "Lake loop".to_string(),
        rank: Some(2),
        attempt_count: 25,
        time_delta_seconds: Some(350),
        prior_attempt_seconds: std::iter::once(3_000)
            .chain((0..23).map(|i| 3_400 + i * 10))
            .collect(),
    });
    let value = json(&compose_raw(&raw));
    let headline = &value["latest"]["headline"];
    assert_eq!(headline["hero"], "2 of 25");
    let dots = headline["dots"].as_array().unwrap();
    assert_eq!(dots.len(), 21);
    assert!(dots.iter().all(|d| d["record"] == false), "{dots:?}");
    assert_eq!(dots[20]["current"], true);
}

/// The record is an earlier attempt inside the drawn window, so exactly that
/// dot is gold and the latest is not.
#[test]
fn a_record_inside_the_drawn_attempts_marks_only_that_dot_gold() {
    let mut raw = make_raw();
    raw.latest.as_mut().unwrap().moving_time = 3_350;
    raw.comparison.route = Some(WidgetRouteStanding {
        route_name: "Lake loop".to_string(),
        rank: Some(2),
        attempt_count: 25,
        time_delta_seconds: Some(350),
        prior_attempt_seconds: (0..24)
            .map(|i| if i == 10 { 3_000 } else { 3_400 + i * 10 })
            .collect(),
    });
    let value = json(&compose_raw(&raw));
    let dots = value["latest"]["headline"]["dots"].as_array().unwrap();
    // The drawn window is prior attempts 4 to 23, so the record at 10 is dot 6.
    let gold: Vec<usize> = dots
        .iter()
        .enumerate()
        .filter(|(_, d)| d["record"] == true)
        .map(|(i, _)| i)
        .collect();
    assert_eq!(gold, [6]);
    assert_eq!(dots[20]["current"], true);
}

/// The latest is the record, beating a window of earlier attempts that all
/// sit outside it, so it alone is gold.
#[test]
fn a_latest_record_beating_a_long_history_is_the_only_gold_dot() {
    let mut raw = make_raw();
    raw.latest.as_mut().unwrap().moving_time = 3_000;
    raw.comparison.route = Some(WidgetRouteStanding {
        route_name: "Lake loop".to_string(),
        rank: Some(1),
        attempt_count: 25,
        time_delta_seconds: Some(0),
        prior_attempt_seconds: (0..24).map(|i| 3_400 + i * 10).collect(),
    });
    let value = json(&compose_raw(&raw));
    let dots = value["latest"]["headline"]["dots"].as_array().unwrap();
    let gold: Vec<usize> = dots
        .iter()
        .enumerate()
        .filter(|(_, d)| d["record"] == true)
        .map(|(i, _)| i)
        .collect();
    assert_eq!(gold, [20]);
}

fn stat_pairs(latest: &Latest) -> Vec<(&str, &str)> {
    latest
        .stats
        .iter()
        .map(|s| (s.id, s.value.as_str()))
        .collect()
}

#[test]
fn a_ride_carries_distance_moving_time_elevation_gain_and_average_power() {
    let raw = with_sport("Ride", |a| {
        a.elevation_gain = 612.4;
        a.avg_power = Some(231);
    });
    let latest = latest_of(&raw);
    assert_eq!(
        stat_pairs(&latest),
        [
            ("distance", "42.1 km"),
            ("movingTime", "1:34:20"),
            ("elevationGain", "612 m"),
            ("avgPower", "231 W"),
        ]
    );
    assert_eq!(latest.stats[0].label, "activity.distance");
    assert_eq!(latest.stats[3].label, "activity.power");
}

#[test]
fn a_ride_without_power_or_climbing_leaves_those_stats_out_rather_than_printing_zero() {
    let raw = with_sport("Ride", |a| {
        a.elevation_gain = 0.0;
        a.avg_power = None;
    });
    assert_eq!(
        stat_pairs(&latest_of(&raw)),
        [("distance", "42.1 km"), ("movingTime", "1:34:20")]
    );
}

#[test]
fn a_run_carries_distance_moving_time_and_pace_per_kilometre() {
    let raw = with_sport("Run", |a| {
        a.distance = 10_000.0;
        a.moving_time = 3000;
    });
    let latest = latest_of(&raw);
    assert_eq!(
        stat_pairs(&latest),
        [
            ("distance", "10.0 km"),
            ("movingTime", "50:00"),
            ("pace", "5:00 /km"),
        ]
    );
    assert_eq!(latest.stats[2].label, "Pace", "the app's own word for it");
}

#[test]
fn a_swim_carries_distance_moving_time_and_pace_per_hundred_metres() {
    let raw = with_sport("Swim", |a| {
        a.distance = 1500.0;
        a.moving_time = 1800;
    });
    let latest = latest_of(&raw);
    assert_eq!(
        stat_pairs(&latest),
        [
            ("distance", "1.5 km"),
            ("movingTime", "30:00"),
            ("pace", "2:00 /100 m"),
        ]
    );
}

#[test]
fn a_run_with_no_distance_or_time_has_no_pace_to_print() {
    let raw = with_sport("Run", |a| {
        a.distance = 0.0;
        a.moving_time = 0;
    });
    let latest = latest_of(&raw);
    assert!(latest.stats.iter().all(|s| s.id != "pace"));
}

/// Scenario: a library with no fitness leads with the week's time and its
/// count, and the week is empty.
///
/// Expected behaviour: no plot is drawn under the headline, the empty week
/// reads in minutes and the count carries its word.
#[test]
fn a_week_headline_has_no_plot_and_an_empty_week_reads_in_minutes() {
    let mut raw = make_raw();
    raw.summary_prefs = Some(prefs("weekHours", &["weekCount"]));
    let card = card_of(&raw);
    assert_eq!(card.sparkline, "none");
    assert!(card.hero_sparkline.is_empty());
    assert_ne!(card.entries[0].label, "#");

    raw.summary.as_mut().unwrap().current_week.total_duration = 0.0;
    let card = card_of(&raw);
    assert_eq!(card.hero.value, "0 min");
}

/// Scenario: a widget's own headline picker lists the snapshot's hero ids.
///
/// Expected behaviour: the week sits beside fitness, form and HRV.
#[test]
fn the_hero_list_offers_the_week() {
    let snapshot = compose_raw(&make_raw());
    assert_eq!(snapshot.summary_heroes, ["fitness", "form", "hrv", "weekHours"]);
}
