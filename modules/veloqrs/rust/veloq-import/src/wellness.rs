//! The wellness days an account export holds.
//!
//! A whole-account export keeps the athlete's days beside their rides: daily
//! summaries with steps and the day's resting heart rate, nights of sleep,
//! weighings, overnight HRV and VO2max readings, each family in JSON files of a
//! few months each. A record is told by its keys, never by the file's path or
//! the product that wrote it, and units are converted here, so what leaves
//! this module is in the units the library stores.
//!
//! Neighbouring files cover overlapping ranges, so one day can be read twice.
//! The days merge figure by figure: a later value fills a gap and replaces an
//! earlier one, and a missing value never blanks one already read.

use crate::walk::{self, WalkError};
use crate::wellness_fit::FitWellness;
use chrono::{NaiveDate, NaiveDateTime};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;

/// What one day of an export says of the athlete, in stored units.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WellnessDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    pub steps: Option<u32>,
    /// The day's own resting heart rate in bpm.
    pub resting_hr: Option<f64>,
    /// Deep, light and REM sleep together, in seconds.
    pub sleep_secs: Option<i64>,
    /// 0 to 100.
    pub sleep_score: Option<f64>,
    /// Overnight RMSSD in ms.
    pub hrv_rmssd: Option<f64>,
    pub weight_kg: Option<f64>,
    /// Percent.
    pub body_fat: Option<f64>,
    /// ml/kg/min.
    pub vo2max: Option<f64>,
}

impl WellnessDay {
    fn has_figure(&self) -> bool {
        self.steps.is_some()
            || self.resting_hr.is_some()
            || self.sleep_secs.is_some()
            || self.sleep_score.is_some()
            || self.hrv_rmssd.is_some()
            || self.weight_kg.is_some()
            || self.body_fat.is_some()
            || self.vo2max.is_some()
    }

    /// Take each figure `later` holds, keeping this day's where it holds none.
    fn fill_from(&mut self, later: &WellnessDay) {
        fn take<T: Copy>(mine: &mut Option<T>, theirs: Option<T>) {
            if theirs.is_some() {
                *mine = theirs;
            }
        }
        take(&mut self.steps, later.steps);
        take(&mut self.resting_hr, later.resting_hr);
        take(&mut self.sleep_secs, later.sleep_secs);
        take(&mut self.sleep_score, later.sleep_score);
        take(&mut self.hrv_rmssd, later.hrv_rmssd);
        take(&mut self.weight_kg, later.weight_kg);
        take(&mut self.body_fat, later.body_fat);
        take(&mut self.vo2max, later.vo2max);
    }
}

/// The most JSON files one export is read for wellness. A family is split
/// into files of about three months, so ten years of half a dozen families
/// is some 240 files; this leaves room for the rest of an export's JSON
/// without reading a folder of thousands whole.
const MAX_WELLNESS_FILES: usize = 2_048;

/// The key every wellness record carries its day under, alone or inside the
/// record's metadata. A file without it holds no wellness and is not parsed.
const DATE_KEY: &[u8] = b"\"calendarDate\"";

/// The longest night read as sleep. Longer windows hold stages no night can,
/// a light stage of a whole day among them.
pub(crate) const MAX_NIGHT_SECS: f64 = 16.0 * 3_600.0;

/// Records inside records, counting the file's top level.
const MAX_DEPTH: u32 = 4;

/// One day as read so far, with the cycling VO2max held apart so the running
/// reading leads whichever file came first, and when the day's weighing was
/// taken, so the last of several leads.
#[derive(Debug, Clone, Default)]
struct Slot {
    day: WellnessDay,
    cycling_vo2max: Option<f64>,
    weighed_at: Option<NaiveDateTime>,
}

/// The wellness days read so far, by date: the export's JSON records, and the
/// FIT files that fill the days and figures the JSON lacks.
#[derive(Debug, Clone, Default)]
pub struct Wellness {
    days: BTreeMap<NaiveDate, Slot>,
    fit: FitWellness,
}

impl Wellness {
    /// Read the wellness records in one JSON file's bytes into the days held.
    /// Returns whether the file held any. A file of any other shape adds
    /// nothing and is no error.
    pub fn add_file(&mut self, bytes: &[u8]) -> bool {
        if !bytes.windows(DATE_KEY.len()).any(|w| w == DATE_KEY) {
            return false;
        }
        let Ok(value) = serde_json::from_slice::<Value>(bytes) else {
            return false;
        };
        let before = self.days.len();
        let mut held = false;
        self.visit(&value, 0, &mut held);
        held || self.days.len() != before
    }

    /// Read one FIT file's wellness into the days held, when it is a file of
    /// a wellness type. Returns whether it held any. Any other file is not
    /// decoded past its first message.
    pub fn add_fit(&mut self, bytes: &[u8]) -> bool {
        self.fit.add(bytes)
    }

    /// The days read, oldest first. Where the JSON and the FIT files both
    /// give a figure of a day, the JSON's leads; sleep and its score, and a
    /// weight and its body fat, are taken as pairs.
    pub fn into_days(self) -> Vec<WellnessDay> {
        let mut days: BTreeMap<NaiveDate, WellnessDay> = self
            .days
            .into_iter()
            .map(|(date, slot)| {
                let mut day = slot.day;
                day.vo2max = day.vo2max.or(slot.cycling_vo2max);
                (date, day)
            })
            .collect();
        for (date, fit) in self.fit.into_days() {
            let day = days.entry(date).or_insert_with(|| WellnessDay {
                date: date.format("%Y-%m-%d").to_string(),
                ..WellnessDay::default()
            });
            day.steps = day.steps.or(fit.steps());
            day.resting_hr = day.resting_hr.or(fit.resting_hr.map(|(_, bpm)| bpm));
            day.hrv_rmssd = day.hrv_rmssd.or(fit.hrv.map(|(_, ms)| ms));
            if day.sleep_secs.is_none()
                && let Some((_, (secs, score))) = fit.sleep
            {
                day.sleep_secs = Some(secs);
                day.sleep_score = score;
            }
            if day.weight_kg.is_none()
                && let Some((_, (kg, body_fat))) = fit.weight
            {
                day.weight_kg = Some(kg);
                day.body_fat = body_fat;
            }
        }
        days.into_values().filter(WellnessDay::has_figure).collect()
    }

    /// Every record under the arrays and objects around them. A record is not
    /// looked into, since a night's naps carry a day of their own.
    fn visit(&mut self, value: &Value, depth: u32, held: &mut bool) {
        if depth > MAX_DEPTH {
            return;
        }
        match value {
            Value::Array(items) => {
                for item in items {
                    self.visit(item, depth + 1, held);
                }
            }
            Value::Object(fields) => {
                if let Some((date, record)) = record_of(fields) {
                    *held = true;
                    let slot = self.days.entry(date).or_insert_with(|| Slot {
                        day: WellnessDay {
                            date: date.format("%Y-%m-%d").to_string(),
                            ..WellnessDay::default()
                        },
                        cycling_vo2max: None,
                        weighed_at: None,
                    });
                    let mut day = record.day;
                    if day.weight_kg.is_some() {
                        if slot.weighed_at.is_some() && record.weighed_at < slot.weighed_at {
                            day.weight_kg = None;
                            day.body_fat = None;
                        } else {
                            slot.weighed_at = record.weighed_at;
                        }
                    }
                    slot.day.fill_from(&day);
                    if record.cycling_vo2max.is_some() {
                        slot.cycling_vo2max = record.cycling_vo2max;
                    }
                    return;
                }
                for inner in fields.values() {
                    if inner.is_array() || inner.is_object() {
                        self.visit(inner, depth + 1, held);
                    }
                }
            }
            _ => {}
        }
    }
}

type Fields = serde_json::Map<String, Value>;

/// A number above zero: -1 and 0 stand for no value wherever a figure cannot
/// be zero.
fn positive(value: Option<&Value>) -> Option<f64> {
    value?.as_f64().filter(|v| v.is_finite() && *v > 0.0)
}

/// The day a record's date names, in any of the forms an export writes:
/// `YYYY-MM-DD`, an ISO datetime, epoch milliseconds, `[y, m, d, ...]`, or
/// any of them wrapped as `{"date": ...}`. A datetime is read as written, so
/// the day is the one its label shows.
fn date_of(value: &Value) -> Option<NaiveDate> {
    match value {
        Value::String(text) => NaiveDate::parse_from_str(text.get(..10)?, "%Y-%m-%d").ok(),
        Value::Number(n) => {
            let millis = n.as_i64()?;
            chrono::DateTime::from_timestamp_millis(millis).map(|at| at.date_naive())
        }
        Value::Array(parts) => {
            let part = |i: usize| parts.get(i).and_then(Value::as_i64);
            NaiveDate::from_ymd_opt(
                i32::try_from(part(0)?).ok()?,
                u32::try_from(part(1)?).ok()?,
                u32::try_from(part(2)?).ok()?,
            )
        }
        Value::Object(wrapper) => date_of(wrapper.get("date")?),
        _ => None,
    }
}

/// What one record gives its day.
struct Record {
    day: WellnessDay,
    cycling_vo2max: Option<f64>,
    weighed_at: Option<NaiveDateTime>,
}

/// The day an object records and what it says of it, when it is a wellness
/// record holding any figure.
fn record_of(fields: &Fields) -> Option<(NaiveDate, Record)> {
    let date = fields
        .get("calendarDate")
        .or_else(|| fields.get("metaData")?.get("calendarDate"))
        .and_then(date_of)?;
    let mut record = Record {
        day: WellnessDay::default(),
        cycling_vo2max: None,
        weighed_at: None,
    };
    daily_summary(fields, &mut record.day);
    sleep(fields, &mut record.day);
    health_status(fields, &mut record.day);
    record.weighed_at = weighing(fields, &mut record.day);
    if let Some(vo2max) = positive(fields.get("vo2MaxValue")) {
        match fields.get("sport").and_then(Value::as_str) {
            Some("RUNNING") | None => record.day.vo2max = Some(vo2max),
            Some("CYCLING") => record.cycling_vo2max = Some(vo2max),
            Some(_) => {}
        }
    }
    (record.day.has_figure() || record.cycling_vo2max.is_some()).then_some((date, record))
}

/// A daily summary's steps and the day's own resting heart rate. Its
/// `restingHeartRate` is the average of the last seven days, so it is never
/// read as the day's.
fn daily_summary(fields: &Fields, day: &mut WellnessDay) {
    day.steps = positive(fields.get("totalSteps"))
        .filter(|steps| *steps <= f64::from(u32::MAX))
        .map(|steps| steps.round() as u32);
    day.resting_hr = positive(fields.get("currentDayRestingHeartRate"));
}

/// A confirmed night's sleep, as deep, light and REM together, since a night
/// carries no total. An unconfirmed window is a placeholder and an off-wrist
/// one holds nothing.
fn sleep(fields: &Fields, day: &mut WellnessDay) {
    const STAGES: [&str; 3] = ["deepSleepSeconds", "lightSleepSeconds", "remSleepSeconds"];
    if !STAGES.iter().any(|stage| fields.contains_key(*stage)) {
        return;
    }
    let confirmation = fields
        .get("sleepWindowConfirmationType")
        .and_then(Value::as_str)
        .unwrap_or("");
    if matches!(confirmation, "UNCONFIRMED" | "OFF_WRIST") {
        return;
    }
    let secs: f64 = STAGES
        .iter()
        .filter_map(|stage| positive(fields.get(*stage)))
        .sum();
    day.sleep_secs = (secs > 0.0 && secs <= MAX_NIGHT_SECS).then_some(secs.round() as i64);
    day.sleep_score = day.sleep_secs.and(positive(
        fields
            .get("sleepScores")
            .and_then(|s| s.get("overallScore")),
    ));
}

/// The overnight HRV of a day's health status, an RMSSD in ms.
fn health_status(fields: &Fields, day: &mut WellnessDay) {
    let Some(metrics) = fields.get("metrics").and_then(Value::as_array) else {
        return;
    };
    day.hrv_rmssd = metrics
        .iter()
        .filter(|m| m.get("type").and_then(Value::as_str) == Some("HRV"))
        .find_map(|m| positive(m.get("value")));
}

/// A weighing, its weight written in grams, and when it was taken. A profile
/// setting is the weight the athlete typed once and a change log records an
/// edit, so neither is a weighing.
fn weighing(fields: &Fields, day: &mut WellnessDay) -> Option<NaiveDateTime> {
    let weight = fields.get("weight").and_then(Value::as_object)?;
    let source = weight.get("sourceType").and_then(Value::as_str);
    if matches!(source, Some("USER_SETTING" | "CHANGE_LOG")) {
        return None;
    }
    day.weight_kg = positive(weight.get("weight")).map(|grams| grams / 1_000.0);
    day.body_fat = day.weight_kg.and(positive(weight.get("bodyFat")));
    day.weight_kg?;
    weight
        .get("timestampGMT")
        .or_else(|| fields.get("metaData")?.get("calendarDate"))
        .and_then(moment_of)
}

/// The moment a timestamp names: an ISO datetime as written, or epoch
/// milliseconds.
fn moment_of(value: &Value) -> Option<NaiveDateTime> {
    match value {
        Value::String(text) => NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M:%S%.f").ok(),
        Value::Number(n) => {
            chrono::DateTime::from_timestamp_millis(n.as_i64()?).map(|at| at.naive_utc())
        }
        Value::Object(wrapper) => moment_of(wrapper.get("date")?),
        _ => None,
    }
}

/// Read the wellness days the JSON files of the export at `root` hold, with
/// the error that stopped the walk early, if one did. What was read before it
/// is kept. The export's FIT files are read in the walk of its rides, through
/// [`Wellness::add_fit`].
pub fn read(root: &Path) -> (Wellness, Option<WalkError>) {
    let mut wellness = Wellness::default();
    let mut read = 0;
    let walked = walk::walk_indexes(root, &mut |name, bytes| {
        if read >= MAX_WELLNESS_FILES || !name.to_ascii_lowercase().ends_with(".json") {
            return;
        }
        if bytes.windows(DATE_KEY.len()).any(|w| w == DATE_KEY) {
            read += 1;
            wellness.add_file(bytes);
        }
    });
    (wellness, walked.err())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(date: &str) -> WellnessDay {
        WellnessDay {
            date: date.to_string(),
            ..WellnessDay::default()
        }
    }

    fn read_files(files: &[&str]) -> Vec<WellnessDay> {
        let mut wellness = Wellness::default();
        for file in files {
            wellness.add_file(file.as_bytes());
        }
        wellness.into_days()
    }

    #[test]
    fn export_records_read_in_stored_units_and_merge_by_day() {
        let cases: Vec<(&str, Vec<&str>, Vec<WellnessDay>)> = vec![
            (
                "a daily summary gives steps and the day's resting HR, never the 7-day average",
                vec![
                    r#"[{"calendarDate":"2026-03-01","totalSteps":11234,"restingHeartRate":48,"currentDayRestingHeartRate":52,"includesWellnessData":true},{"retro":false}]"#,
                ],
                vec![WellnessDay {
                    steps: Some(11_234),
                    resting_hr: Some(52.0),
                    ..day("2026-03-01")
                }],
            ),
            (
                "the 7-day average alone gives no resting HR",
                vec![r#"[{"calendarDate":"2026-03-01","totalSteps":900,"restingHeartRate":48}]"#],
                vec![WellnessDay {
                    steps: Some(900),
                    ..day("2026-03-01")
                }],
            ),
            (
                "sleep is deep, light and REM together, its score kept",
                vec![
                    r#"[{"calendarDate":"2026-03-02","deepSleepSeconds":5400,"lightSleepSeconds":14400,"remSleepSeconds":7200,"awakeSleepSeconds":600,"sleepWindowConfirmationType":"ENHANCED_CONFIRMED_FINAL","sleepScores":{"overallScore":81}}]"#,
                ],
                vec![WellnessDay {
                    sleep_secs: Some(27_000),
                    sleep_score: Some(81.0),
                    ..day("2026-03-02")
                }],
            ),
            (
                "an unconfirmed night and an off-wrist night are no sleep",
                vec![
                    r#"[{"calendarDate":"2026-03-02","deepSleepSeconds":3600,"lightSleepSeconds":10800,"remSleepSeconds":3600,"sleepWindowConfirmationType":"UNCONFIRMED"},
                        {"calendarDate":"2026-03-03","deepSleepSeconds":0,"lightSleepSeconds":0,"remSleepSeconds":0,"sleepWindowConfirmationType":"OFF_WRIST"}]"#,
                ],
                vec![],
            ),
            (
                "the last weighing of a day leads, a change log and a row without a weighing are none",
                vec![
                    r#"[{"metaData":{"userProfilePK":1,"calendarDate":"2026-03-04T18:40:00.500","sequence":2},"weight":{"weight":71800.0,"bodyFat":18.1,"sourceType":"INDEX_SCALE","timestampGMT":"2026-03-04T17:40:00.0"}},
                        {"metaData":{"userProfilePK":1,"calendarDate":"2026-03-04T07:12:00.830","sequence":1},"weight":{"weight":72500.0,"bodyFat":18.5,"sourceType":"INDEX_SCALE","timestampGMT":"2026-03-04T06:12:00.0"}},
                        {"metaData":{"userProfilePK":1,"calendarDate":"2026-03-05T09:00:00.0","sequence":1},"weight":{"weight":90000.0,"sourceType":"CHANGE_LOG","timestampGMT":"2026-03-05T08:00:00.0"}},
                        {"metaData":{"userProfilePK":1,"calendarDate":"2026-03-05T09:00:00.0","sequence":2},"vo2MaxRunning":52.0}]"#,
                ],
                vec![WellnessDay {
                    weight_kg: Some(71.8),
                    body_fat: Some(18.1),
                    ..day("2026-03-04")
                }],
            ),
            (
                "a night missing its REM counts it as none, a night past 16 hours is not a night",
                vec![
                    r#"[{"calendarDate":"2026-03-20","deepSleepSeconds":7200,"lightSleepSeconds":18000,"sleepWindowConfirmationType":"MANUALLY_CONFIRMED","sleepScores":{"overallScore":70}},
                        {"calendarDate":"2026-03-21","deepSleepSeconds":3600,"lightSleepSeconds":87000,"remSleepSeconds":3600,"sleepWindowConfirmationType":"ENHANCED_CONFIRMED_FINAL"}]"#,
                ],
                vec![WellnessDay {
                    sleep_secs: Some(25_200),
                    sleep_score: Some(70.0),
                    ..day("2026-03-20")
                }],
            ),
            (
                "a weighing in grams is kilograms, a profile setting is no weighing",
                vec![
                    r#"[{"metaData":{"calendarDate":"2026-03-04T07:12:00.0","sequence":1},"weight":{"weight":72500.0,"bodyFat":18.5,"sourceType":"INDEX_SCALE"}},
                        {"metaData":{"calendarDate":"2026-03-05T00:00:00.0"},"weight":{"weight":80000.0,"sourceType":"USER_SETTING"}}]"#,
                ],
                vec![WellnessDay {
                    weight_kg: Some(72.5),
                    body_fat: Some(18.5),
                    ..day("2026-03-04")
                }],
            ),
            (
                "overnight HRV comes from the health status metrics",
                vec![
                    r#"[{"calendarDate":"2026-03-06","metrics":[{"type":"HR","value":50},{"type":"HRV","value":63.0,"status":"IN_RANGE"}]}]"#,
                ],
                vec![WellnessDay {
                    hrv_rmssd: Some(63.0),
                    ..day("2026-03-06")
                }],
            ),
            (
                "VO2max takes the running reading, else the cycling one, never another sport's",
                vec![
                    r#"[{"calendarDate":"2026-03-07","vo2MaxValue":55.0,"sport":"CYCLING","subSport":"GENERIC"},{"calendarDate":"2026-03-07","vo2MaxValue":51.0,"sport":"RUNNING","subSport":"GENERIC"},{"calendarDate":"2026-03-07","vo2MaxValue":40.0,"sport":"WALKING"},{"calendarDate":"2026-03-08","vo2MaxValue":56.0,"sport":"CYCLING"},{"calendarDate":"2026-03-08","vo2MaxValue":30.0,"sport":"WALKING"}]"#,
                ],
                vec![
                    WellnessDay {
                        vo2max: Some(51.0),
                        ..day("2026-03-07")
                    },
                    WellnessDay {
                        vo2max: Some(56.0),
                        ..day("2026-03-08")
                    },
                ],
            ),
            (
                "-1 and 0 where no value is possible are no value",
                vec![
                    r#"[{"calendarDate":"2026-03-09","totalSteps":-1,"currentDayRestingHeartRate":0},
                        {"calendarDate":"2026-03-09","metrics":[{"type":"HRV","value":-1}]},
                        {"calendarDate":"2026-03-09","vo2MaxValue":0},
                        {"calendarDate":"2026-03-09","deepSleepSeconds":3600,"lightSleepSeconds":-1,"remSleepSeconds":null,"sleepScores":{"overallScore":0}}]"#,
                ],
                vec![WellnessDay {
                    sleep_secs: Some(3_600),
                    ..day("2026-03-09")
                }],
            ),
            (
                "every date form names the same day",
                vec![
                    r#"[{"calendarDate":"2026-03-10","totalSteps":1},
                        {"calendarDate":"2026-03-11T05:54:27.0","totalSteps":2},
                        {"calendarDate":1773273600000,"totalSteps":3},
                        {"calendarDate":[2026,3,13],"totalSteps":4},
                        {"calendarDate":{"date":"2026-03-14T00:00:00.0"},"totalSteps":5},
                        {"calendarDate":"not a date","totalSteps":6},
                        {"totalSteps":7}]"#,
                ],
                vec![
                    WellnessDay {
                        steps: Some(1),
                        ..day("2026-03-10")
                    },
                    WellnessDay {
                        steps: Some(2),
                        ..day("2026-03-11")
                    },
                    WellnessDay {
                        steps: Some(3),
                        ..day("2026-03-12")
                    },
                    WellnessDay {
                        steps: Some(4),
                        ..day("2026-03-13")
                    },
                    WellnessDay {
                        steps: Some(5),
                        ..day("2026-03-14")
                    },
                ],
            ),
            (
                "overlapping files fill each other's gaps and never blank a value",
                vec![
                    r#"[{"calendarDate":"2026-03-15","totalSteps":4000,"currentDayRestingHeartRate":50}]"#,
                    r#"[{"calendarDate":"2026-03-15","totalSteps":4200,"currentDayRestingHeartRate":null},
                        {"calendarDate":"2026-03-16","totalSteps":800}]"#,
                    r#"[{"calendarDate":"2026-03-15","metrics":[{"type":"HRV","value":58}]}]"#,
                ],
                vec![
                    WellnessDay {
                        steps: Some(4_200),
                        resting_hr: Some(50.0),
                        hrv_rmssd: Some(58.0),
                        ..day("2026-03-15")
                    },
                    WellnessDay {
                        steps: Some(800),
                        ..day("2026-03-16")
                    },
                ],
            ),
            (
                "an activity summary and a file of another shape add nothing",
                vec![
                    r#"[{"summarizedActivitiesExport":[{"name":"Ridge","beginTimestamp":1700000123456}]}]"#,
                    r#"{"calendarDate":"2026-03-17"}"#,
                    "not json at all",
                ],
                vec![],
            ),
        ];
        for (scenario, files, expected) in cases {
            assert_eq!(read_files(&files), expected, "{scenario}");
        }
    }

    /// Scenario: an athlete ten hours east of UTC exports a monitoring file,
    /// two nights of sleep, a night of HRV and a weighing as FIT files, beside
    /// JSON that holds some of the same days.
    /// Expected behaviour: each FIT figure lands on the local day it belongs
    /// to, in stored units, and fills only what the JSON lacks.
    #[test]
    fn export_fit_files_fill_the_days_the_json_lacks() {
        use crate::testkit::{FitField as F, FitMessage as M, fit_of, fit_time, not_activity_fit};
        const EAST: i64 = 10 * 3_600;
        let at = |d: u32, h: u32, m: u32| {
            NaiveDate::from_ymd_opt(2026, 3, d)
                .unwrap()
                .and_hms_opt(h, m, 0)
                .unwrap()
                .and_utc()
                .timestamp()
                - EAST
        };
        let walking = |unix: i64, steps: u64| {
            M::new(55, vec![F::timestamp(unix), F::u8(5, 6), F::u32(3, steps)])
        };
        let monitoring = fit_of(
            32,
            &[
                M::new(
                    103,
                    vec![
                        F::timestamp(at(2, 0, 0)),
                        F::u32(0, fit_time(at(2, 0, 0) + EAST)),
                    ],
                ),
                walking(at(2, 8, 0), 1_000),
                walking(at(2, 20, 0), 8_000),
                M::new(
                    55,
                    vec![F::timestamp(at(2, 18, 0)), F::u8(5, 1), F::u32(3, 2_000)],
                ),
                M::new(
                    211,
                    vec![F::timestamp(at(2, 23, 0)), F::u8(0, 52), F::u8(1, 47)],
                ),
                walking(at(3, 9, 0), 500),
            ],
        );
        let hrv = fit_of(
            68,
            &[M::new(
                370,
                vec![
                    F::timestamp(at(2, 6, 30)),
                    F::u16(0, 70 * 128),
                    F::u16(1, 8_000),
                ],
            )],
        );
        let level = |unix: i64, level: u64| M::new(275, vec![F::timestamp(unix), F::u8(0, level)]);
        let first_night = fit_of(49, &[level(at(2, 23, 0), 2), level(at(3, 6, 0), 1)]);
        let second_night = fit_of(
            49,
            &[
                level(at(3, 23, 0), 2),
                level(at(4, 1, 0), 3),
                level(at(4, 3, 0), 4),
                level(at(4, 5, 0), 1),
                level(at(4, 5, 30), 2),
                level(at(4, 6, 30), 1),
                M::new(346, vec![F::timestamp(at(4, 6, 30)), F::u8(6, 78)]),
            ],
        );
        let weighing = fit_of(
            9,
            &[M::new(
                30,
                vec![
                    F::timestamp(at(4, 7, 0)),
                    F::u16(0, 7_250),
                    F::u16(1, 1_850),
                ],
            )],
        );

        let mut wellness = Wellness::default();
        for file in [&hrv, &first_night, &second_night, &weighing, &monitoring] {
            assert!(wellness.add_fit(file), "a wellness FIT is read");
        }
        for other in [
            not_activity_fit(4),
            not_activity_fit(44),
            b"not a fit".to_vec(),
        ] {
            assert!(!wellness.add_fit(&other), "another file adds nothing");
        }
        wellness.add_file(
            br#"[{"calendarDate":"2026-03-02","totalSteps":9999},
                 {"calendarDate":"2026-03-03","deepSleepSeconds":7200,"lightSleepSeconds":12800,"sleepWindowConfirmationType":"ENHANCED_CONFIRMED_FINAL","sleepScores":{"overallScore":70}}]"#,
        );

        assert_eq!(
            wellness.into_days(),
            vec![
                WellnessDay {
                    steps: Some(9_999),
                    resting_hr: Some(47.0),
                    hrv_rmssd: Some(62.5),
                    ..day("2026-03-02")
                },
                WellnessDay {
                    steps: Some(500),
                    sleep_secs: Some(20_000),
                    sleep_score: Some(70.0),
                    ..day("2026-03-03")
                },
                WellnessDay {
                    sleep_secs: Some(25_200),
                    sleep_score: Some(78.0),
                    weight_kg: Some(72.5),
                    body_fat: Some(18.5),
                    ..day("2026-03-04")
                },
            ]
        );
    }

    /// Scenario: a watch's monitoring file counts 9,000 steps at 23:59, 9,100
    /// at local midnight and 40 at 00:15 the next morning.
    /// Expected behaviour: the count stamped at midnight is the finished day's
    /// total, so that day reads 9,100 and the new day starts from 40.
    #[test]
    fn a_step_count_at_local_midnight_belongs_to_the_day_it_ends() {
        use crate::testkit::{FitField as F, FitMessage as M, fit_of};
        let at = |d: u32, h: u32, m: u32| {
            NaiveDate::from_ymd_opt(2026, 3, d)
                .unwrap()
                .and_hms_opt(h, m, 0)
                .unwrap()
                .and_utc()
                .timestamp()
        };
        let walking = |unix: i64, steps: u64| {
            M::new(55, vec![F::timestamp(unix), F::u8(5, 6), F::u32(3, steps)])
        };
        let monitoring = fit_of(
            32,
            &[
                walking(at(2, 23, 59), 9_000),
                walking(at(3, 0, 0), 9_100),
                walking(at(3, 0, 15), 40),
            ],
        );
        let mut wellness = Wellness::default();
        assert!(wellness.add_fit(&monitoring), "a monitoring FIT is read");
        assert_eq!(
            wellness.into_days(),
            vec![
                WellnessDay {
                    steps: Some(9_100),
                    ..day("2026-03-02")
                },
                WellnessDay {
                    steps: Some(40),
                    ..day("2026-03-03")
                },
            ]
        );
    }
}
