//! The five Garmin wellness answers folded into one record a day.

use super::wire::{DailySummary, HrvSummary, MaxMetDay, SleepSummary, WeightSummary};
use std::collections::BTreeMap;

/// What Garmin holds for one day, read raw: the provider's own figures before
/// any of them is stored as a wellness row. Every figure is optional, since a
/// day appears in whichever answers carry it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct GarminDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// Beats per minute.
    pub resting_hr: Option<f64>,
    /// Overnight average, milliseconds.
    pub hrv: Option<f64>,
    pub sleep_secs: Option<f64>,
    pub sleep_score: Option<f64>,
    /// Kilograms.
    pub weight_kg: Option<f64>,
    /// Percent.
    pub body_fat: Option<f64>,
    pub vo2max: Option<f64>,
    pub steps: Option<f64>,
}

fn day_of<'a>(
    days: &'a mut BTreeMap<String, GarminDay>,
    date: &Option<String>,
) -> Option<&'a mut GarminDay> {
    let date = date.as_ref()?;
    Some(days.entry(date.clone()).or_insert_with(|| GarminDay {
        date: date.clone(),
        ..GarminDay::default()
    }))
}

/// Fold the five answers into one record per day, ordered by date. A day in any
/// answer appears once. Garmin's grams become kilograms here and nowhere else.
pub fn fold_days(
    summaries: &[DailySummary],
    hrv: &[HrvSummary],
    sleep: &[SleepSummary],
    weight: &[WeightSummary],
    maxmet: &[MaxMetDay],
) -> Vec<GarminDay> {
    let mut days: BTreeMap<String, GarminDay> = BTreeMap::new();
    for s in summaries {
        if let Some(d) = day_of(&mut days, &s.calendar_date) {
            d.resting_hr = s.heart_rate.as_ref().and_then(|h| h.resting_value);
            d.steps = s
                .movement
                .as_ref()
                .and_then(|m| m.steps.as_ref())
                .and_then(|v| v.value);
        }
    }
    for h in hrv {
        if let Some(d) = day_of(&mut days, &h.calendar_date) {
            d.hrv = h.last_night_avg;
        }
    }
    for s in sleep {
        if let Some(d) = day_of(&mut days, &s.calendar_date) {
            d.sleep_secs = s.sleep_time_seconds;
            d.sleep_score = s
                .sleep_scores
                .as_ref()
                .and_then(|x| x.overall.as_ref())
                .and_then(|v| v.value);
        }
    }
    for w in weight {
        if let Some(d) = day_of(&mut days, &w.summary_date) {
            let latest = w.latest_weight.as_ref();
            d.weight_kg = latest.and_then(|l| l.weight).map(|g| g / 1000.0);
            d.body_fat = latest.and_then(|l| l.body_fat);
        }
    }
    for m in maxmet {
        if let Some(g) = &m.generic
            && let Some(d) = day_of(&mut days, &g.calendar_date)
        {
            d.vo2max = g.vo2_max_precise_value;
        }
    }
    days.into_values().collect()
}
