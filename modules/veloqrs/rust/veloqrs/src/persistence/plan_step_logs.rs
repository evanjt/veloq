//! When each followed step of a recording began and ended, one log per activity.
//!
//! The phone logs a step's start and end as the step ends, and the save keeps
//! them with the activity in seconds of the saved activity, beside what each
//! step planned. Nothing else says where a step was once the ride is saved.
//!
//! The body is bounded, so a backup with activity data never nears what a
//! restore reads: past [`MAX_BODY_BYTES`] the words go first, and a log that
//! still does not fit is not kept while the activity is. The averages each
//! step shows are read from the streams every time and never stored.

use rusqlite::{Connection, OptionalExtension, params};

use super::calendar::{FfiStepTarget, FfiTargetMetric};

/// The most a log may hold, as stored.
pub const MAX_BODY_BYTES: usize = 16 * 1024;

/// One step of a followed plan as the recording kept it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiLoggedStep {
    /// The step's words as the plan wrote them, empty once a long log dropped them.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    /// Recovery between efforts.
    #[serde(default)]
    pub rest: bool,
    /// Unit: second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub planned_metres: Option<f64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub targets: Vec<FfiStepTarget>,
    /// When the step began, in seconds of the saved activity. None for a step
    /// the recording never reached.
    /// Unit: second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_seconds: Option<f64>,
    /// When the step ended, in seconds of the saved activity.
    /// Unit: second.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_seconds: Option<f64>,
}

/// One step of an activity as its page shows it: what was planned and what was done.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStepRow {
    pub text: String,
    pub rest: bool,
    /// Unit: second.
    pub planned_seconds: Option<f64>,
    /// Unit: metre.
    pub planned_metres: Option<f64>,
    pub targets: Vec<FfiStepTarget>,
    /// False for a step after the end of the recording.
    pub reached: bool,
    /// How long the step lasted in the saved activity. None when not reached.
    /// Unit: second.
    pub done_seconds: Option<f64>,
    /// What the step averaged in each target's measure, in the order of `targets`.
    pub done_averages: Vec<FfiStepAverage>,
}

/// The plain average over one step of the stream in a target's measure.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
pub struct FfiStepAverage {
    /// Watts, beats a minute, or metres a second for pace. None where the
    /// stream holds no sample inside the step.
    /// Unit: FfiTargetMetric.
    pub value: Option<f64>,
    /// A pace average as text per kilometre, per 100 m in the water, no unit.
    /// None for any other measure and for a sport read as a speed.
    pub pace_metric_text: Option<String>,
    /// The same per mile, per 100 yd in the water.
    pub pace_imperial_text: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Body {
    steps: Vec<FfiLoggedStep>,
}

fn positive(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v > 0.0)
}

fn at_or_after_zero(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v >= 0.0)
}

/// A step with every figure a reader can trust: no figure that is not finite,
/// a start and end only together and in order, and no target with a bound
/// that is not a number.
fn sound(step: &FfiLoggedStep) -> FfiLoggedStep {
    let (start, end) = match (
        at_or_after_zero(step.start_seconds),
        at_or_after_zero(step.end_seconds),
    ) {
        (Some(start), Some(end)) if end >= start => (Some(start), Some(end)),
        _ => (None, None),
    };
    FfiLoggedStep {
        text: step.text.clone(),
        rest: step.rest,
        planned_seconds: positive(step.planned_seconds),
        planned_metres: positive(step.planned_metres),
        targets: step
            .targets
            .iter()
            .filter(|t| t.low.is_finite() && t.high.is_finite())
            .filter(|t| {
                t.absolute
                    .as_ref()
                    .is_none_or(|a| a.low.is_finite() && a.high.is_finite())
            })
            .cloned()
            .collect(),
        start_seconds: start,
        end_seconds: end,
    }
}

/// The body kept for `steps`: whole, else without the words, else none.
pub(crate) fn bounded_body(steps: &[FfiLoggedStep]) -> Option<String> {
    let whole = serde_json::to_string(&Body {
        steps: steps.to_vec(),
    })
    .ok()?;
    if whole.len() <= MAX_BODY_BYTES {
        return Some(whole);
    }
    let bare: Vec<FfiLoggedStep> = steps
        .iter()
        .cloned()
        .map(|mut step| {
            step.text.clear();
            step
        })
        .collect();
    let bare = serde_json::to_string(&Body { steps: bare }).ok()?;
    (bare.len() <= MAX_BODY_BYTES).then_some(bare)
}

fn parse(activity_id: &str, body: &str) -> Option<Vec<FfiLoggedStep>> {
    match serde_json::from_str::<Body>(body) {
        Ok(body) => Some(body.steps),
        Err(e) => {
            log::warn!("veloqrs: [plan] the step log of {activity_id} did not read: {e}");
            None
        }
    }
}

/// Keep the steps of a saved recording. Answers whether a log was kept: one
/// with no step, or too large even without its words, is not, and the
/// activity stands either way.
pub fn store(
    conn: &Connection,
    activity_id: &str,
    steps: &[FfiLoggedStep],
    now: i64,
) -> rusqlite::Result<bool> {
    if steps.is_empty() {
        return Ok(false);
    }
    let steps: Vec<FfiLoggedStep> = steps.iter().map(sound).collect();
    let Some(body) = bounded_body(&steps) else {
        log::warn!(
            "veloqrs: [plan] the step log of {activity_id} is past {MAX_BODY_BYTES} bytes, not kept"
        );
        return Ok(false);
    };
    conn.execute(
        "INSERT INTO plan_step_logs (activity_id, body, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (activity_id) DO UPDATE SET body = excluded.body,
                                                 updated_at = excluded.updated_at",
        params![activity_id, body, now],
    )?;
    Ok(true)
}

/// The key a step lap carries in the interval body, so a second read finds it.
const STEP_LAP_KEY: &str = "veloq_step";

/// Turn the step runs a watch's file recorded into step rows and laps, beside the file's own laps.
/// A log the activity already holds and laps already marked as steps stand, so reading the same
/// file again changes nothing.
pub(crate) fn keep_followed_file(
    conn: &Connection,
    activity_id: &str,
    spans: &[super::intervals::StepSpan],
    now: i64,
) -> rusqlite::Result<()> {
    if spans.is_empty() {
        return Ok(());
    }
    if steps_of(conn, activity_id)?.is_none() {
        let steps: Vec<FfiLoggedStep> = spans
            .iter()
            .map(|span| FfiLoggedStep {
                text: String::new(),
                rest: false,
                planned_seconds: None,
                planned_metres: None,
                targets: Vec::new(),
                start_seconds: Some(span.start),
                end_seconds: Some(span.end),
            })
            .collect();
        store(conn, activity_id, &steps, now)?;
    }
    let held: Option<String> = conn
        .query_row(
            "SELECT raw FROM interval_bodies WHERE activity_id = ?1",
            [activity_id],
            |row| row.get(0),
        )
        .optional()?;
    let mut body = held
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(
            || serde_json::json!({ "icu_intervals": [], "icu_groups": [], "source": "veloq" }),
        );
    let Some(intervals) = body
        .get_mut("icu_intervals")
        .and_then(serde_json::Value::as_array_mut)
    else {
        return Ok(());
    };
    if intervals.iter().any(|i| i.get(STEP_LAP_KEY).is_some()) {
        return Ok(());
    }
    let mut id = intervals
        .iter()
        .filter_map(|i| i.get("id").and_then(serde_json::Value::as_f64))
        .fold(0.0, f64::max);
    for (at, span) in spans.iter().enumerate() {
        id += 1.0;
        let mut lap = serde_json::json!({
            "id": id,
            "type": "lap",
            "start_time": span.start,
            "end_time": span.end,
            "start_index": span.first,
            "end_index": span.last,
            "moving_time": span.end - span.start,
        });
        lap[STEP_LAP_KEY] = (at + 1).into();
        intervals.push(lap);
    }
    conn.execute(
        "INSERT INTO interval_bodies (activity_id, raw, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT (activity_id) DO UPDATE SET raw = excluded.raw,
                                                 updated_at = excluded.updated_at",
        params![activity_id, body.to_string(), now],
    )?;
    Ok(())
}

/// The steps kept for an activity, none when it has no log or the log does not read.
pub fn steps_of(
    conn: &Connection,
    activity_id: &str,
) -> rusqlite::Result<Option<Vec<FfiLoggedStep>>> {
    let body: Option<String> = conn
        .query_row(
            "SELECT body FROM plan_step_logs WHERE activity_id = ?1",
            [activity_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(body.and_then(|body| parse(activity_id, &body)))
}

/// Place a log a backup carried. The one this library holds wins, and a body
/// that does not read is dropped as placed rather than holding the restore.
pub(crate) fn place(
    conn: &Connection,
    activity_id: &str,
    body: &str,
    updated_at: i64,
) -> rusqlite::Result<()> {
    if parse(activity_id, body).is_none() {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO plan_step_logs (activity_id, body, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (activity_id) DO NOTHING",
        params![activity_id, body, updated_at],
    )?;
    Ok(())
}

/// Move the log to the key the ride settles on. A log the staying key holds stands.
pub(crate) fn rehome(conn: &Connection, from: &str, to: &str) -> rusqlite::Result<()> {
    if from == to {
        return Ok(());
    }
    conn.execute(
        "UPDATE OR IGNORE plan_step_logs SET activity_id = ?2 WHERE activity_id = ?1",
        params![from, to],
    )?;
    conn.execute("DELETE FROM plan_step_logs WHERE activity_id = ?1", [from])?;
    Ok(())
}

/// Let the log go with an activity that is removed.
pub(crate) fn forget(conn: &Connection, activity_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM plan_step_logs WHERE activity_id = ?1",
        [activity_id],
    )?;
    Ok(())
}

/// The stored series a target's measure is averaged over.
fn stream_of(metric: FfiTargetMetric) -> &'static str {
    match metric {
        FfiTargetMetric::Power => "watts",
        FfiTargetMetric::HeartRate => "heartrate",
        FfiTargetMetric::Pace => "velocity_smooth",
    }
}

/// The plain average of `series` over the samples whose time falls in
/// `[start, end)`, or at `end` for a step that closes the activity. None
/// where no sample inside holds a value.
fn average(
    time: &[Option<f64>],
    series: &[Option<f64>],
    start: f64,
    end: f64,
    last: bool,
) -> Option<f64> {
    let mut sum = 0.0;
    let mut count = 0u32;
    for (at, value) in time.iter().zip(series) {
        let (Some(at), Some(value)) = (at, value) else {
            continue;
        };
        let inside = *at >= start && (*at < end || (last && *at <= end));
        if inside && value.is_finite() {
            sum += value;
            count += 1;
        }
    }
    (count > 0).then(|| sum / f64::from(count))
}

/// The rows of a log over an activity's samples. `time` is seconds of the
/// activity per sample, and `series` answers the samples of a stored series
/// in the same index, none where the activity holds none. `sport` words a
/// pace average.
pub fn step_rows<'a>(
    steps: &[FfiLoggedStep],
    sport: &str,
    time: &[Option<f64>],
    series: impl Fn(&str) -> Option<&'a [Option<f64>]>,
) -> Vec<FfiStepRow> {
    let last_end = steps
        .iter()
        .filter_map(|step| step.end_seconds)
        .fold(f64::NEG_INFINITY, f64::max);
    steps
        .iter()
        .map(|step| {
            let span = step.start_seconds.zip(step.end_seconds);
            let done_averages = step
                .targets
                .iter()
                .map(|target| {
                    let value = span.and_then(|(start, end)| {
                        let values = series(stream_of(target.metric))?;
                        average(time, values, start, end, end >= last_end)
                    });
                    let pace = value
                        .filter(|_| target.metric == FfiTargetMetric::Pace)
                        .and_then(|speed| crate::units::sport_pace_text(speed, sport));
                    FfiStepAverage {
                        value,
                        pace_metric_text: pace.as_ref().map(|(metric, _)| metric.clone()),
                        pace_imperial_text: pace.map(|(_, imperial)| imperial),
                    }
                })
                .collect();
            FfiStepRow {
                text: step.text.clone(),
                rest: step.rest,
                planned_seconds: step.planned_seconds,
                planned_metres: step.planned_metres,
                targets: step.targets.clone(),
                reached: span.is_some(),
                done_seconds: span.map(|(start, end)| end - start),
                done_averages,
            }
        })
        .collect()
}

/// The seconds of each sample of an activity: its stored time series, else the
/// clock its track was stored with.
fn sample_times(conn: &Connection, activity_id: &str) -> Option<Vec<Option<f64>>> {
    super::streams::pooled::activity_series(conn, activity_id, "time").or_else(|| {
        super::fitness::performances::laps::time_stream(conn, activity_id)
            .map(|(times, _)| times.into_iter().map(|t| Some(f64::from(t))).collect())
    })
}

/// The step rows of an activity's page, empty when it kept no log. An activity
/// with no log is never lined up with its plan by its laps.
pub fn rows_of(conn: &Connection, activity_id: &str) -> Vec<FfiStepRow> {
    let steps = match steps_of(conn, activity_id) {
        Ok(Some(steps)) if !steps.is_empty() => steps,
        Ok(_) => return Vec::new(),
        Err(e) => {
            log::warn!("veloqrs: [plan] the step log of {activity_id} was not read: {e}");
            return Vec::new();
        }
    };
    let time = sample_times(conn, activity_id).unwrap_or_default();
    let mut kinds: Vec<&'static str> = steps
        .iter()
        .flat_map(|step| step.targets.iter().map(|t| stream_of(t.metric)))
        .collect();
    kinds.sort_unstable();
    kinds.dedup();
    let held: Vec<(&'static str, Vec<Option<f64>>)> = if time.is_empty() {
        Vec::new()
    } else {
        kinds
            .into_iter()
            .filter_map(|kind| {
                super::streams::pooled::activity_series(conn, activity_id, kind)
                    .map(|values| (kind, values))
            })
            .collect()
    };
    let sport = super::activities::pooled::activity_sport(conn, activity_id).unwrap_or_default();
    step_rows(&steps, &sport, &time, |kind| {
        held.iter()
            .find(|(held_kind, _)| *held_kind == kind)
            .map(|(_, values)| values.as_slice())
    })
}
