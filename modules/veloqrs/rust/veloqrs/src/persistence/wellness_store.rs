//! Where each source's wellness days are kept, and the one writer of
//! `wellness`, which holds each day as it resolves from them.
//!
//! intervals.icu's days sit in `wellness_intervals` as served, a Garmin key's
//! and a health platform's in `wellness_upstream` under their source, and the
//! fitness series and eFTP earlier builds worked out in `wellness_computed`,
//! which the pass at open clears. Each writer
//! replaces its own rows and resolves the dates it touched in the same
//! savepoint, so a source never overwrites another's value and `wellness` is
//! never a mix of the two halves of a write. A day is written to `wellness`
//! only when what it shows changed.

use std::collections::{BTreeSet, HashMap};

use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::wellness::WellnessRow;
use super::wellness_resolve::{DaySources, ResolvedDay, Source, SourceDay, resolve_day};

/// The `schema_info` key the migration that split the sources sets, and the
/// first open clears once every day is resolved.
const RESOLVE_PENDING: &str = "wellness_resolve_pending";

/// What a Garmin key, a health platform or a file gave of one day.
#[derive(Debug, Clone, Default)]
pub(crate) struct UpstreamDay {
    pub date: String,
    pub hrv: Option<f64>,
    /// `rmssd` or `sdnn`, or `None` when the source does not say.
    pub hrv_method: Option<String>,
    pub resting_hr: Option<f64>,
    pub weight: Option<f64>,
    pub sleep_secs: Option<i64>,
    pub sleep_score: Option<f64>,
    pub steps: Option<f64>,
    pub vo2max: Option<f64>,
    pub body_fat: Option<f64>,
    /// What the source answered of the day, whole, as JSON text; `None` for a
    /// source that gives only its figures.
    pub raw: Option<String>,
}

/// One figure an earlier build worked out of a day, which tests plant to stand
/// for a library that build left.
#[cfg(test)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Computed {
    /// Fitness, fatigue and ramp rate folded from the day's loads.
    Load { ctl: f64, atl: f64, ramp_rate: f64 },
}

fn finite(v: Option<f64>) -> Option<f64> {
    v.filter(|x| x.is_finite())
}

/// A number the body holds under `key`.
fn body_figure(body: Option<&serde_json::Value>, key: &str) -> Option<f64> {
    finite(body?.get(key)?.as_f64())
}

/// Run `work` inside a savepoint named `name`, undoing all of it on an error.
pub(crate) fn in_savepoint<T>(
    conn: &Connection,
    name: &str,
    work: impl FnOnce(&Connection) -> SqlResult<T>,
) -> SqlResult<T> {
    conn.execute_batch(&format!("SAVEPOINT {name}"))?;
    match work(conn) {
        Ok(value) => {
            conn.execute_batch(&format!("RELEASE {name}"))?;
            Ok(value)
        }
        Err(error) => {
            let _ = conn.execute_batch(&format!("ROLLBACK TO {name}; RELEASE {name}"));
            Err(error)
        }
    }
}

/// Store the days intervals.icu served, each replacing what it served of that
/// day before, and resolve them. A row with no body keeps the body stored for
/// the day. Steps, VO2max and body fat are read out of the body. Answers the
/// dates whose shown day changed.
pub(crate) fn write_intervals_days(
    conn: &Connection,
    rows: &[WellnessRow],
) -> SqlResult<Vec<String>> {
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    in_savepoint(conn, "wellness_intervals_write", |conn| {
        let mut stored =
            conn.prepare_cached("SELECT raw FROM wellness_intervals WHERE date = ?1")?;
        let mut put = conn.prepare_cached(
            "INSERT OR REPLACE INTO wellness_intervals (
                date, ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score,
                soreness, fatigue, stress, mood, motivation, steps, vo2max, body_fat, raw,
                updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                       strftime('%s', 'now'))",
        )?;
        for row in rows {
            let raw: Option<String> = match &row.raw {
                Some(raw) => Some(raw.clone()),
                None => stored
                    .query_row([&row.date], |r| r.get(0))
                    .optional()?
                    .flatten(),
            };
            let body: Option<serde_json::Value> = raw
                .as_deref()
                .and_then(|r| serde_json::from_str(r).ok())
                .filter(serde_json::Value::is_object);
            put.execute(params![
                row.date,
                finite(row.ctl),
                finite(row.atl),
                finite(row.ramp_rate),
                finite(row.hrv),
                finite(row.resting_hr),
                finite(row.weight),
                row.sleep_secs,
                finite(row.sleep_score),
                row.soreness,
                row.fatigue,
                row.stress,
                row.mood,
                row.motivation,
                body_figure(body.as_ref(), "steps"),
                body_figure(body.as_ref(), "vo2max"),
                body_figure(body.as_ref(), "bodyFat"),
                raw,
            ])?;
        }
        resolve_dates(conn, rows.iter().map(|r| r.date.as_str()))
    })
}

/// Store the days `source` gave, each replacing what that source gave of the
/// day before, and resolve them. Answers the dates whose shown day changed.
pub(crate) fn write_upstream_days(
    conn: &Connection,
    source: Source,
    days: &[UpstreamDay],
) -> SqlResult<Vec<String>> {
    if days.is_empty() {
        return Ok(Vec::new());
    }
    in_savepoint(conn, "wellness_upstream_write", |conn| {
        let mut put = conn.prepare_cached(
            "INSERT OR REPLACE INTO wellness_upstream (
                date, source, hrv, hrv_method, resting_hr, weight, sleep_secs, sleep_score,
                steps, vo2max, body_fat, raw, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))",
        )?;
        for day in days {
            let hrv = finite(day.hrv);
            put.execute(params![
                day.date,
                source.as_str(),
                hrv,
                hrv.and(day.hrv_method.as_deref()),
                finite(day.resting_hr),
                finite(day.weight),
                day.sleep_secs,
                finite(day.sleep_score),
                finite(day.steps),
                finite(day.vo2max),
                finite(day.body_fat),
                day.raw,
            ])?;
        }
        resolve_dates(conn, days.iter().map(|d| d.date.as_str()))
    })
}

/// Store the days an export's files gave, under files. A day already held
/// from files keeps each figure the new day does not give, since a later
/// export may hold only part of what an earlier one did. Steps count up from
/// midnight in every file, so a day that holds steps keeps the higher count of
/// the two, and a later export that ends earlier in the day cannot lower it.
/// Answers the dates whose shown day changed.
pub(crate) fn write_file_days(conn: &Connection, days: &[UpstreamDay]) -> SqlResult<Vec<String>> {
    let mut days = days.to_vec();
    {
        let mut held = conn.prepare_cached(
            "SELECT steps FROM wellness_upstream WHERE date = ?1 AND source = ?2",
        )?;
        for day in &mut days {
            let stored: Option<f64> = held
                .query_row(params![day.date, Source::FILES.as_str()], |r| r.get(0))
                .optional()?
                .flatten();
            if let Some(stored) = stored {
                day.steps = Some(day.steps.map_or(stored, |steps| steps.max(stored)));
            }
        }
    }
    write_merged_days(conn, Source::FILES, &days)
}

/// Store the days `source` gave, each keeping the figures the source's stored
/// day holds that the new day does not give. A source that is read again over
/// a window leaves out a figure whose permission was revoked since, and that
/// absence is not the source taking the figure back. Answers the dates whose
/// shown day changed.
pub(crate) fn write_merged_days(
    conn: &Connection,
    source: Source,
    days: &[UpstreamDay],
) -> SqlResult<Vec<String>> {
    let mut held = conn.prepare_cached(
        "SELECT hrv, hrv_method, resting_hr, weight, sleep_secs, sleep_score, steps, vo2max,
                body_fat
         FROM wellness_upstream WHERE date = ?1 AND source = ?2",
    )?;
    let mut merged = Vec::with_capacity(days.len());
    for day in days {
        let stored = held
            .query_row(params![day.date, source.as_str()], |r| {
                Ok(UpstreamDay {
                    date: day.date.clone(),
                    hrv: r.get(0)?,
                    hrv_method: r.get(1)?,
                    resting_hr: r.get(2)?,
                    weight: r.get(3)?,
                    sleep_secs: r.get(4)?,
                    sleep_score: r.get(5)?,
                    steps: r.get(6)?,
                    vo2max: r.get(7)?,
                    body_fat: r.get(8)?,
                    raw: None,
                })
            })
            .optional()?;
        let Some(stored) = stored else {
            merged.push(day.clone());
            continue;
        };
        let (hrv, hrv_method) = if day.hrv.is_some() {
            (day.hrv, day.hrv_method.clone())
        } else {
            (stored.hrv, stored.hrv_method)
        };
        merged.push(UpstreamDay {
            date: day.date.clone(),
            hrv,
            hrv_method,
            resting_hr: day.resting_hr.or(stored.resting_hr),
            weight: day.weight.or(stored.weight),
            sleep_secs: day.sleep_secs.or(stored.sleep_secs),
            sleep_score: day.sleep_score.or(stored.sleep_score),
            steps: day.steps.or(stored.steps),
            vo2max: day.vo2max.or(stored.vo2max),
            body_fat: day.body_fat.or(stored.body_fat),
            raw: None,
        });
    }
    write_upstream_days(conn, source, &merged)
}

/// Clear the figures `source` holds for the days of `coverage` that the read
/// did not give: for each covered type, each stored day in the span whose
/// figure is absent from `given`. A row left holding nothing is removed. Answers
/// the dates whose shown day changed.
pub(crate) fn clear_uncovered(
    conn: &Connection,
    source: Source,
    coverage: &super::wellness::HealthReadCoverage,
    given: &[UpstreamDay],
) -> SqlResult<Vec<String>> {
    let mut columns: Vec<(&str, &str, &str)> = Vec::new();
    for kind in &coverage.kinds {
        columns.push(match kind.as_str() {
            "hrv" => ("hrv", "hrv = NULL, hrv_method = NULL", "hrv"),
            "restingHr" => ("resting_hr", "resting_hr = NULL", "restingHr"),
            "weight" => ("weight", "weight = NULL", "weight"),
            "sleep" => ("sleep_secs", "sleep_secs = NULL", "sleep"),
            "steps" => ("steps", "steps = NULL", "steps"),
            other => {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "{other} is no health figure"
                )));
            }
        });
    }
    let gives = |kind: &str, d: &UpstreamDay| match kind {
        "hrv" => d.hrv.is_some(),
        "restingHr" => d.resting_hr.is_some(),
        "weight" => d.weight.is_some(),
        "sleep" => d.sleep_secs.is_some(),
        _ => d.steps.is_some(),
    };
    in_savepoint(conn, "wellness_upstream_clear_uncovered", |conn| {
        let mut touched: BTreeSet<String> = BTreeSet::new();
        for (column, clear, kind) in &columns {
            let kept: BTreeSet<&str> = given
                .iter()
                .filter(|d| gives(kind, d))
                .map(|d| d.date.as_str())
                .collect();
            let mut held = conn.prepare_cached(&format!(
                "SELECT date FROM wellness_upstream
                 WHERE source = ?1 AND date BETWEEN ?2 AND ?3 AND {column} IS NOT NULL"
            ))?;
            let dates: Vec<String> = held
                .query_map(
                    params![source.as_str(), coverage.from, coverage.to],
                    |r| r.get(0),
                )?
                .collect::<SqlResult<_>>()?;
            for date in dates.into_iter().filter(|d| !kept.contains(d.as_str())) {
                conn.execute(
                    &format!(
                        "UPDATE wellness_upstream SET {clear} WHERE date = ?1 AND source = ?2"
                    ),
                    params![date, source.as_str()],
                )?;
                touched.insert(date);
            }
        }
        for date in &touched {
            conn.execute(
                "DELETE FROM wellness_upstream
                 WHERE date = ?1 AND source = ?2 AND hrv IS NULL AND resting_hr IS NULL
                   AND weight IS NULL AND sleep_secs IS NULL AND sleep_score IS NULL
                   AND steps IS NULL AND vo2max IS NULL AND body_fat IS NULL AND raw IS NULL",
                params![date, source.as_str()],
            )?;
        }
        resolve_dates(conn, touched.iter().map(String::as_str))
    })
}

/// Store figures as an earlier build worked them out, each replacing the same
/// figure of that day, and resolve them. Nothing writes them now; tests plant
/// them to stand for a library that build left.
/// Answers the dates whose shown day changed.
#[cfg(test)]
pub(crate) fn write_computed_days(
    conn: &Connection,
    days: &[(String, Computed)],
) -> SqlResult<Vec<String>> {
    if days.is_empty() {
        return Ok(Vec::new());
    }
    in_savepoint(conn, "wellness_computed_write", |conn| {
        let mut load = conn.prepare_cached(
            "INSERT INTO wellness_computed (date, ctl, atl, ramp_rate, updated_at)
             VALUES (?1, ?2, ?3, ?4, strftime('%s', 'now'))
             ON CONFLICT(date) DO UPDATE SET
                ctl = excluded.ctl,
                atl = excluded.atl,
                ramp_rate = excluded.ramp_rate,
                updated_at = excluded.updated_at",
        )?;
        for (date, figure) in days {
            let Computed::Load {
                ctl,
                atl,
                ramp_rate,
            } = *figure;
            load.execute(params![
                date,
                finite(Some(ctl)),
                finite(Some(atl)),
                finite(Some(ramp_rate))
            ])?;
        }
        resolve_dates(conn, days.iter().map(|(date, _)| date.as_str()))
    })
}

/// Remove the fitness, fatigue and ramp rate an earlier build worked out for
/// `dates`, keeping each day's eFTP, and resolve those days.
pub(crate) fn clear_computed_load(conn: &Connection, dates: &[String]) -> SqlResult<Vec<String>> {
    if dates.is_empty() {
        return Ok(Vec::new());
    }
    in_savepoint(conn, "wellness_computed_clear_load", |conn| {
        for date in dates {
            conn.execute(
                "UPDATE wellness_computed SET ctl = NULL, atl = NULL, ramp_rate = NULL
                  WHERE date = ?1",
                [date],
            )?;
            conn.execute(
                "DELETE FROM wellness_computed WHERE date = ?1 AND eftp IS NULL",
                [date],
            )?;
        }
        resolve_dates(conn, dates.iter().map(String::as_str))
    })
}

/// Remove the eFTP an earlier build worked out for `dates`, keeping their load
/// figures, and resolve those days.
pub(crate) fn clear_computed_eftp_on(
    conn: &Connection,
    dates: &[String],
) -> SqlResult<Vec<String>> {
    if dates.is_empty() {
        return Ok(Vec::new());
    }
    in_savepoint(conn, "wellness_computed_clear_eftp_on", |conn| {
        for date in dates {
            conn.execute(
                "UPDATE wellness_computed SET eftp = NULL WHERE date = ?1",
                [date],
            )?;
            conn.execute(
                "DELETE FROM wellness_computed
                  WHERE date = ?1 AND ctl IS NULL AND atl IS NULL AND ramp_rate IS NULL
                    AND eftp IS NULL",
                [date],
            )?;
        }
        resolve_dates(conn, dates.iter().map(String::as_str))
    })
}

/// Resolve every day any table holds, once, after the migration that split
/// the sources, and clear its flag.
///
/// The resolve fills each day's provenance, which no linked reader has seen
/// before, so a day whose figures and body read the same afterwards keeps the
/// change-feed mark it had: a linked copy holds that day as it still is.
pub(crate) fn resolve_if_pending(conn: &Connection) -> SqlResult<()> {
    if super::schema_info::get(conn, RESOLVE_PENDING)?.is_none() {
        return Ok(());
    }
    in_savepoint(conn, "wellness_resolve_pending", |conn| {
        let marks = feed_marks(conn)?;
        let before = read_figures(conn)?;
        resolve_all(conn)?;
        let after = read_figures(conn)?;
        let moved: BTreeSet<&String> = before
            .keys()
            .chain(after.keys())
            .filter(|date| before.get(*date) != after.get(*date))
            .collect();
        for (item, _) in feed_marks(conn)? {
            let held = if item.is_empty() {
                moved.is_empty()
            } else {
                !moved.contains(&item)
            };
            if !held {
                continue;
            }
            match marks.get(&item) {
                Some(was) => {
                    conn.execute(
                        "UPDATE link_marks SET revision = ?2, gone = ?3, gone_at = ?4
                          WHERE domain = 'wellness' AND item = ?1",
                        params![item, was[0], was[1], was[2]],
                    )?;
                }
                None => {
                    conn.execute(
                        "DELETE FROM link_marks WHERE domain = 'wellness' AND item = ?1",
                        [&item],
                    )?;
                }
            }
        }
        super::schema_info::delete(conn, RESOLVE_PENDING)
    })
}

/// The wellness domain's change-feed marks, by item: revision, gone, gone at.
fn feed_marks(conn: &Connection) -> SqlResult<HashMap<String, [Value; 3]>> {
    conn.prepare("SELECT item, revision, gone, gone_at FROM link_marks WHERE domain = 'wellness'")?
        .query_map([], |r| Ok((r.get(0)?, [r.get(1)?, r.get(2)?, r.get(3)?])))?
        .collect()
}

/// The figures and body each shown day holds, the columns a reader read before
/// the sources were split, by date.
fn read_figures(conn: &Connection) -> SqlResult<HashMap<String, Vec<Value>>> {
    let figures = &SHOWN[..=SHOWN.iter().position(|c| *c == "raw").unwrap_or(0)];
    conn.prepare(&format!(
        "SELECT date, {} FROM wellness",
        figures.join(", ")
    ))?
    .query_map([], |r| {
        Ok((
            r.get(0)?,
            (1..=figures.len())
                .map(|i| r.get(i))
                .collect::<SqlResult<_>>()?,
        ))
    })?
    .collect()
}

/// Resolve every day `wellness` or a source table holds.
pub(crate) fn resolve_all(conn: &Connection) -> SqlResult<Vec<String>> {
    let dates: Vec<String> = conn
        .prepare(
            "SELECT date FROM wellness
             UNION SELECT date FROM wellness_intervals
             UNION SELECT date FROM wellness_upstream
             UNION SELECT date FROM wellness_computed",
        )?
        .query_map([], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    resolve_dates(conn, dates.iter().map(String::as_str))
}

fn upstream_source(word: &str) -> Option<Source> {
    [
        Source::GARMIN,
        Source::HEALTH_CONNECT,
        Source::APPLE_HEALTH,
        Source::FILES,
    ]
    .into_iter()
    .find(|source| source.as_str() == word)
}

/// Every source row that holds `date`.
fn day_sources(conn: &Connection, date: &str) -> SqlResult<DaySources> {
    let mut rows = Vec::new();
    let intervals = conn
        .prepare_cached(
            "SELECT ctl, atl, ramp_rate, hrv, resting_hr, weight, sleep_secs, sleep_score,
                    soreness, fatigue, stress, mood, motivation, steps, vo2max, body_fat,
                    raw, updated_at, departed_at IS NOT NULL
               FROM wellness_intervals WHERE date = ?1",
        )?
        .query_row([date], |r| {
            Ok(SourceDay {
                source: Source::INTERVALS,
                ctl: r.get(0)?,
                atl: r.get(1)?,
                ramp_rate: r.get(2)?,
                hrv: r.get(3)?,
                resting_hr: r.get(4)?,
                weight: r.get(5)?,
                sleep_secs: r.get(6)?,
                sleep_score: r.get(7)?,
                soreness: r.get(8)?,
                fatigue: r.get(9)?,
                stress: r.get(10)?,
                mood: r.get(11)?,
                motivation: r.get(12)?,
                steps: r.get(13)?,
                vo2max: r.get(14)?,
                body_fat: r.get(15)?,
                raw: r.get(16)?,
                updated_at: r.get(17)?,
                departed: r.get(18)?,
                ..SourceDay::default()
            })
        })
        .optional()?;
    rows.extend(intervals);
    let mut upstream = conn.prepare_cached(
        "SELECT source, hrv, hrv_method, resting_hr, weight, sleep_secs, sleep_score,
                steps, vo2max, body_fat, updated_at
           FROM wellness_upstream WHERE date = ?1",
    )?;
    let found = upstream.query_map([date], |r| {
        let word: String = r.get(0)?;
        let Some(source) = upstream_source(&word) else {
            return Ok(None);
        };
        Ok(Some(SourceDay {
            source,
            hrv: r.get(1)?,
            hrv_method: r.get(2)?,
            resting_hr: r.get(3)?,
            weight: r.get(4)?,
            sleep_secs: r.get(5)?,
            sleep_score: r.get(6)?,
            steps: r.get(7)?,
            vo2max: r.get(8)?,
            body_fat: r.get(9)?,
            updated_at: r.get(10)?,
            ..SourceDay::default()
        }))
    })?;
    for row in found {
        rows.extend(row?);
    }
    let computed = conn
        .prepare_cached(
            "SELECT ctl, atl, ramp_rate, eftp, updated_at FROM wellness_computed WHERE date = ?1",
        )?
        .query_row([date], |r| {
            Ok(SourceDay {
                source: Source::Veloq,
                ctl: r.get(0)?,
                atl: r.get(1)?,
                ramp_rate: r.get(2)?,
                eftp: r.get(3)?,
                updated_at: r.get(4)?,
                ..SourceDay::default()
            })
        })
        .optional()?;
    rows.extend(computed);
    Ok(DaySources {
        date: date.to_string(),
        rows,
    })
}

/// The columns of `wellness` a resolve writes, in the order [`shown`] gives
/// their values. The date and the stamp are not among them.
const SHOWN: &[&str] = &[
    "ctl",
    "atl",
    "ramp_rate",
    "hrv",
    "hrv_method",
    "resting_hr",
    "weight",
    "sleep_secs",
    "sleep_score",
    "soreness",
    "fatigue",
    "stress",
    "mood",
    "motivation",
    "steps",
    "vo2max",
    "body_fat",
    "raw",
    "source",
    "load_from",
    "eftp_from",
    "hrv_from",
    "resting_hr_from",
    "sleep_from",
    "steps_from",
    "vo2max_from",
    "weight_from",
    "body_fat_from",
    "self_report_from",
];

fn real(v: Option<f64>) -> Value {
    v.map_or(Value::Null, Value::Real)
}

fn integer(v: Option<i64>) -> Value {
    v.map_or(Value::Null, Value::Integer)
}

fn text(v: Option<&str>) -> Value {
    v.map_or(Value::Null, |s| Value::Text(s.to_string()))
}

fn from(v: Option<Source>) -> Value {
    text(v.map(Source::as_str))
}

/// The values of [`SHOWN`] for a resolved day.
///
/// `source` is `veloq` when the load is Veloq's.
fn shown(day: &ResolvedDay) -> Vec<Value> {
    let source = (day.load_from == Some(Source::Veloq)).then_some(Source::Veloq.as_str());
    vec![
        real(day.ctl),
        real(day.atl),
        real(day.ramp_rate),
        real(day.hrv),
        text(day.hrv_method.as_deref()),
        real(day.resting_hr),
        real(day.weight),
        integer(day.sleep_secs),
        real(day.sleep_score),
        integer(day.soreness.map(i64::from)),
        integer(day.fatigue.map(i64::from)),
        integer(day.stress.map(i64::from)),
        integer(day.mood.map(i64::from)),
        integer(day.motivation.map(i64::from)),
        real(day.steps),
        real(day.vo2max),
        real(day.body_fat),
        text(day.raw.as_deref()),
        text(source),
        from(day.load_from),
        from(day.eftp_from),
        from(day.hrv_from),
        from(day.resting_hr_from),
        from(day.sleep_from),
        from(day.steps_from),
        from(day.vo2max_from),
        from(day.weight_from),
        from(day.body_fat_from),
        from(day.self_report_from),
    ]
}

/// Resolve each of `dates` from its source rows and write the days whose
/// shown values changed, removing a day no source holds any more. Answers
/// those dates, oldest first.
pub(crate) fn resolve_dates<'a>(
    conn: &Connection,
    dates: impl IntoIterator<Item = &'a str>,
) -> SqlResult<Vec<String>> {
    let dates: BTreeSet<&str> = dates.into_iter().collect();
    let order = super::wellness_order::resolver_order(conn)?;
    let columns = SHOWN.join(", ");
    let mut read =
        conn.prepare_cached(&format!("SELECT {columns} FROM wellness WHERE date = ?1"))?;
    let placeholders = vec!["?"; SHOWN.len() + 2].join(", ");
    let updates: Vec<String> = SHOWN
        .iter()
        .chain(std::iter::once(&"updated_at"))
        .map(|c| format!("{c} = excluded.{c}"))
        .collect();
    let mut write = conn.prepare_cached(&format!(
        "INSERT INTO wellness (date, {columns}, updated_at) VALUES ({placeholders})
         ON CONFLICT(date) DO UPDATE SET {}",
        updates.join(", ")
    ))?;
    let mut remove = conn.prepare_cached("DELETE FROM wellness WHERE date = ?1")?;
    let mut changed = Vec::new();
    for date in dates {
        let held: Option<Vec<Value>> = read
            .query_row([date], |r| (0..SHOWN.len()).map(|i| r.get(i)).collect())
            .optional()?;
        match resolve_day(&day_sources(conn, date)?, &order) {
            None => {
                if held.is_some() {
                    remove.execute([date])?;
                    changed.push(date.to_string());
                }
            }
            Some(day) => {
                let values = shown(&day);
                if held.as_ref() == Some(&values) {
                    continue;
                }
                let stamp = if day.updated_at > 0 {
                    day.updated_at
                } else {
                    chrono::Utc::now().timestamp()
                };
                let mut all = Vec::with_capacity(SHOWN.len() + 2);
                all.push(Value::Text(date.to_string()));
                all.extend(values);
                all.push(Value::Integer(stamp));
                write.execute(rusqlite::params_from_iter(all))?;
                changed.push(date.to_string());
            }
        }
    }
    Ok(changed)
}
