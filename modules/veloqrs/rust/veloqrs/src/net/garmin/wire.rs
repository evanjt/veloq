//! The bodies Garmin's Personal API answers with, reduced to the fields read.
//! A wellness entry is also kept whole, since a day stores what Garmin said
//! of it and not only the figures read out of it.

use serde::Deserialize;
use serde::de::{DeserializeOwned, Deserializer, Error as _};

/// One entry of an answer: the fields read out of it, and the entry whole as
/// Garmin sent it.
#[derive(Debug, Clone, PartialEq)]
pub struct Kept<T> {
    pub read: T,
    pub whole: serde_json::Value,
}

impl<'de, T: DeserializeOwned> Deserialize<'de> for Kept<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let whole = serde_json::Value::deserialize(deserializer)?;
        let read = T::deserialize(&whole).map_err(D::Error::custom)?;
        Ok(Self { read, whole })
    }
}

impl<T> std::ops::Deref for Kept<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.read
    }
}

/// One entry of the activity list.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedActivity {
    pub activity_id: i64,
    /// The start on the athlete's wall clock, `YYYY-MM-DD HH:MM:SS`.
    #[serde(default)]
    pub start_time_local: Option<String>,
    /// The start in UTC, `YYYY-MM-DD HH:MM:SS`.
    #[serde(default, rename = "startTimeGMT")]
    pub start_time_gmt: Option<String>,
    /// The name the athlete or the device gave it.
    #[serde(default)]
    pub activity_name: Option<String>,
    /// The note the athlete wrote on it, which only an export carries.
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub activity_type: Option<ActivityType>,
    /// Moving time, seconds.
    #[serde(default)]
    pub duration: Option<f64>,
    /// Elapsed time, seconds.
    #[serde(default)]
    pub elapsed_duration: Option<f64>,
    /// Metres.
    #[serde(default)]
    pub distance: Option<f64>,
    #[serde(default)]
    pub manual_activity: Option<bool>,
}

/// One entry of the activity list as it arrives: read, or kept whole when it
/// does not read, so one entry the reader cannot take does not fail its page.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(untagged)]
pub enum ListEntry {
    Read(ListedActivity),
    Unread(serde_json::Value),
}

/// One page of the activity list: the entries that read, and how many entries
/// the page held, which is what decides whether another page follows.
#[derive(Debug, Clone, PartialEq)]
pub struct ActivityPage {
    pub listed: Vec<ListedActivity>,
    pub held: usize,
}

impl ActivityPage {
    pub fn of(entries: Vec<ListEntry>) -> Self {
        let held = entries.len();
        let listed = entries
            .into_iter()
            .filter_map(|entry| match entry {
                ListEntry::Read(listed) => Some(listed),
                ListEntry::Unread(whole) => {
                    log::warn!(
                        "veloqrs: [garmin] a listed activity did not read and is skipped: {}",
                        whole.get("activityId").unwrap_or(&whole)
                    );
                    None
                }
            })
            .collect();
        Self { listed, held }
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityType {
    pub type_key: String,
}

/// One day of the daily summaries. The answer wraps its days in `data`, and a
/// bare array is read the same.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(untagged)]
pub enum DailySummaries {
    Wrapped { data: Vec<Kept<DailySummary>> },
    Bare(Vec<Kept<DailySummary>>),
}

impl DailySummaries {
    pub fn into_days(self) -> Vec<Kept<DailySummary>> {
        match self {
            DailySummaries::Wrapped { data } | DailySummaries::Bare(data) => data,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailySummary {
    #[serde(default)]
    pub calendar_date: Option<String>,
    #[serde(default)]
    pub heart_rate: Option<HeartRateBlock>,
    #[serde(default)]
    pub movement: Option<MovementBlock>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartRateBlock {
    /// Beats per minute.
    #[serde(default)]
    pub resting_value: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct MovementBlock {
    #[serde(default)]
    pub steps: Option<ValueBlock>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct ValueBlock {
    #[serde(default)]
    pub value: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HrvAnswer {
    #[serde(default)]
    pub hrv_summaries: Vec<Kept<HrvSummary>>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HrvSummary {
    #[serde(default)]
    pub calendar_date: Option<String>,
    /// Milliseconds.
    #[serde(default)]
    pub last_night_avg: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SleepSummary {
    #[serde(default)]
    pub calendar_date: Option<String>,
    #[serde(default)]
    pub sleep_time_seconds: Option<f64>,
    #[serde(default)]
    pub sleep_scores: Option<SleepScores>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct SleepScores {
    #[serde(default)]
    pub overall: Option<ValueBlock>,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeightAnswer {
    #[serde(default)]
    pub daily_weight_summaries: Vec<Kept<WeightSummary>>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeightSummary {
    #[serde(default)]
    pub summary_date: Option<String>,
    #[serde(default)]
    pub latest_weight: Option<LatestWeight>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestWeight {
    /// Grams.
    #[serde(default)]
    pub weight: Option<f64>,
    /// Percent.
    #[serde(default)]
    pub body_fat: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct MaxMetDay {
    #[serde(default)]
    pub generic: Option<MaxMetGeneric>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaxMetGeneric {
    #[serde(default)]
    pub calendar_date: Option<String>,
    #[serde(default)]
    pub vo2_max_precise_value: Option<f64>,
}
