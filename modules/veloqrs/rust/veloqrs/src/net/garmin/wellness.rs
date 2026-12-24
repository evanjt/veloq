//! The five Garmin wellness answers folded into one record a day.

use super::wire::{DailySummary, HrvSummary, Kept, MaxMetDay, SleepSummary, WeightSummary};
use std::collections::BTreeMap;

/// The key each answer's entry for a day is kept under in [`GarminDay::answer`].
const DAILY_SUMMARY: &str = "dailySummary";
const HRV: &str = "hrv";
const SLEEP: &str = "sleep";
const WEIGHT: &str = "weight";
const MAXMET: &str = "maxmet";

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
    /// Each answer's entry for the day whole as Garmin sent it, keyed by the
    /// answer it came in: what the figures above are read from, and what no
    /// figure reads (stress, Body Battery, respiration, pulse-ox, the HRV
    /// baseline and status). An answer that held nothing of the day is absent.
    pub answer: serde_json::Map<String, serde_json::Value>,
}

impl GarminDay {
    /// The answers as the text a row stores, or `None` when no answer is held.
    pub(crate) fn answer_text(&self) -> Option<String> {
        if self.answer.is_empty() {
            return None;
        }
        serde_json::to_string(&self.answer).ok()
    }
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

/// What a wellness request over a range gave: the days folded from the answers
/// that came back, and the kinds that did not.
#[derive(Debug, Default)]
pub struct WellnessAnswer {
    pub days: Vec<GarminDay>,
    /// The answers that failed, by kind. The days they would have given are
    /// still owed.
    pub failed: Vec<&'static str>,
}

/// Fold the five answers into one record per day, ordered by date. A day in any
/// answer appears once, holding each answer's entry for it whole. Garmin's
/// grams become kilograms here and nowhere else.
pub fn fold_days(
    summaries: &[Kept<DailySummary>],
    hrv: &[Kept<HrvSummary>],
    sleep: &[Kept<SleepSummary>],
    weight: &[Kept<WeightSummary>],
    maxmet: &[Kept<MaxMetDay>],
) -> Vec<GarminDay> {
    let mut days: BTreeMap<String, GarminDay> = BTreeMap::new();
    for s in summaries {
        if let Some(d) = day_of(&mut days, &s.calendar_date) {
            d.answer.insert(DAILY_SUMMARY.into(), s.whole.clone());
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
            d.answer.insert(HRV.into(), h.whole.clone());
            d.hrv = h.last_night_avg;
        }
    }
    for s in sleep {
        if let Some(d) = day_of(&mut days, &s.calendar_date) {
            d.answer.insert(SLEEP.into(), s.whole.clone());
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
            d.answer.insert(WEIGHT.into(), w.whole.clone());
            let latest = w.latest_weight.as_ref();
            d.weight_kg = latest.and_then(|l| l.weight).map(|g| g / 1000.0);
            d.body_fat = latest.and_then(|l| l.body_fat);
        }
    }
    for m in maxmet {
        if let Some(g) = &m.generic
            && let Some(d) = day_of(&mut days, &g.calendar_date)
        {
            d.answer.insert(MAXMET.into(), m.whole.clone());
            d.vo2max = g.vo2_max_precise_value;
        }
    }
    days.into_values().collect()
}
