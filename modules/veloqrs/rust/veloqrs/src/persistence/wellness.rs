//! Wellness: persisted daily fitness/recovery metrics.
//!
//! Rows mirror the intervals.icu `/wellness` endpoint. Persisting them in
//! SQLite lets Rust atomics compute sparklines and HRV trends without
//! round-tripping the full array through FFI each render.

use rusqlite::{Result as SqlResult, params};

use super::PersistentEngine;

/// The smallest HRV move called a trend, as a fraction of the earlier mean.
/// It is only the floor: the move also has to clear the spread of the
/// athlete's own readings, see [`hrv_verdict`].
const HRV_TREND_FLOOR: f64 = 0.02;

/// The smallest HRV move called a trend, in standard deviations of the
/// athlete's own day-to-day readings across the window.
const HRV_WORTHWHILE_SPREADS: f64 = 0.5;

/// One wellness record - shape used by upsert and range queries, and the row
/// the app hands over from an intervals.icu sync. Fields outside this subset
/// (sleepQuality, spO2, etc.) aren't persisted yet.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWellnessRow")]
pub struct WellnessRow {
    /// ISO-8601 YYYY-MM-DD
    pub date: String,
    pub ctl: Option<f64>,
    pub atl: Option<f64>,
    pub ramp_rate: Option<f64>,
    pub hrv: Option<f64>,
    pub resting_hr: Option<f64>,
    pub weight: Option<f64>,
    pub sleep_secs: Option<crate::WholeNumber>,
    pub sleep_score: Option<f64>,
    pub soreness: Option<i32>,
    pub fatigue: Option<i32>,
    pub stress: Option<i32>,
    pub mood: Option<i32>,
    pub motivation: Option<i32>,
    /// The untyped intervals.icu body for this day. The typed columns above
    /// are what Rust computes on; the UI reads fields beyond them. A row the
    /// app hands over without one leaves any previously stored body intact.
    pub raw: Option<String>,
}

/// One day a health platform measured: the fields it can give, and how its
/// HRV was measured. A platform writes no load, score or self-report.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiHealthPlatformDay")]
pub struct HealthPlatformDay {
    /// ISO-8601 YYYY-MM-DD
    pub date: String,
    pub hrv: Option<f64>,
    /// `rmssd` or `sdnn`; anything else is stored as unknown.
    pub hrv_method: Option<String>,
    pub resting_hr: Option<f64>,
    pub weight: Option<f64>,
    pub sleep_secs: Option<crate::WholeNumber>,
}

/// The HRV methods a day can be stored under. RMSSD and SDNN are on different
/// scales, so a trend never mixes them.
fn known_hrv_method(method: Option<&str>) -> Option<&'static str> {
    match method?.trim().to_ascii_lowercase().as_str() {
        "rmssd" => Some("rmssd"),
        "sdnn" => Some("sdnn"),
        _ => None,
    }
}

/// Blanks the HRV of every day not measured by the method most days carry.
/// `methods` runs parallel to `days`. A day with no HRV votes for nothing, a
/// tie goes to the method of the newest day, and a day of unknown method is a
/// method of its own: it compares with the others of its kind only.
///
/// The one place a reader of `hrv` decides which days compare.
fn keep_main_hrv_method<T>(
    days: &mut [T],
    methods: &[Option<String>],
    hrv: impl Fn(&mut T) -> &mut Option<f64>,
) {
    let mut tally: Vec<(Option<&str>, usize, usize)> = Vec::new();
    for (i, (day, method)) in days.iter_mut().zip(methods).enumerate() {
        if hrv(day).is_none() {
            continue;
        }
        let method = method.as_deref();
        match tally.iter_mut().find(|(m, _, _)| *m == method) {
            Some(entry) => {
                entry.1 += 1;
                entry.2 = i;
            }
            None => tally.push((method, 1, i)),
        }
    }
    let Some(main) = tally
        .iter()
        .max_by_key(|(_, count, last)| (*count, *last))
        .map(|(m, _, _)| m.map(str::to_string))
    else {
        return;
    };
    for (day, method) in days.iter_mut().zip(methods) {
        if *method != main {
            *hrv(day) = None;
        }
    }
}

/// Whether the athlete reads form as a share of fitness, from the stored
/// profile; absent reads as absolute TSB.
pub(crate) fn reads_form_as_percent(conn: &rusqlite::Connection) -> bool {
    super::settings::athlete_profile(conn)
        .and_then(|profile| profile.form_as_percent)
        .unwrap_or(false)
}

/// Today in the athlete's own timezone, which is the day their wellness rows
/// are stamped with.
pub(crate) fn today_iso() -> String {
    chrono::Local::now().date_naive().to_string()
}

/// `days` days after `date`, or `date` itself when it cannot be read.
fn iso_days_after(date: &str, days: u32) -> String {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map(|d| (d + chrono::Duration::days(i64::from(days))).to_string())
        .unwrap_or_else(|_| date.to_string())
}

/// `days` days before `date`, or `date` itself when it cannot be read.
fn iso_days_before(date: &str, days: u32) -> String {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map(|d| (d - chrono::Duration::days(i64::from(days))).to_string())
        .unwrap_or_else(|_| date.to_string())
}

/// Drop non-finite floats (NaN / +/-Inf) to NULL so corrupt API values never
/// reach the form charts that subtract and plot them.
fn finite(v: Option<f64>) -> Option<f64> {
    v.filter(|x| x.is_finite())
}

/// The per-sport load entries of a stored body, dropping any that carry
/// neither a sport nor a number. A body that will not parse has none: a
/// corrupt row is a day with no breakdown, not a failed read.
fn sport_load(raw: &str) -> Vec<crate::FfiSportLoad> {
    let Ok(body) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(entries) = body.get("sportInfo").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    entries
        .iter()
        .map(|e| crate::FfiSportLoad {
            sport_group: e
                .get("type")
                .or_else(|| e.get("sportGroup"))
                .and_then(|v| v.as_str())
                .map(str::to_string),
            load: finite(e.get("load").and_then(serde_json::Value::as_f64)),
        })
        .filter(|e| e.sport_group.is_some() || e.load.is_some())
        .collect()
}

/// The mark a wellness day carries in `vitals_source` when a Garmin key served
/// its vitals.
pub(crate) const VITALS_GARMIN: &str = "garmin";

/// Write Garmin's vitals for each day intervals.icu did not serve.
fn write_garmin_vitals(
    conn: &rusqlite::Connection,
    days: &[crate::net::garmin::wellness::GarminDay],
) -> SqlResult<usize> {
    use rusqlite::OptionalExtension;
    let mut body_of = conn.prepare_cached("SELECT raw FROM wellness WHERE date = ?1")?;
    let mut upsert = conn.prepare_cached(
        "INSERT INTO wellness (
            date, hrv, resting_hr, weight, sleep_secs, sleep_score, raw,
            vitals_source, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%s', 'now'))
         ON CONFLICT(date) DO UPDATE SET
            hrv = excluded.hrv,
            resting_hr = excluded.resting_hr,
            weight = excluded.weight,
            sleep_secs = excluded.sleep_secs,
            sleep_source = NULL,
            sleep_score = excluded.sleep_score,
            raw = excluded.raw,
            vitals_source = excluded.vitals_source,
            updated_at = excluded.updated_at",
    )?;
    let mut written = 0;
    for day in days {
        if super::fitness::curves_local::day_is_from_server(conn, &day.date)? {
            continue;
        }
        let stored: Option<String> = body_of
            .query_row([&day.date], |row| row.get(0))
            .optional()?
            .flatten();
        upsert.execute(params![
            day.date,
            finite(day.hrv),
            finite(day.resting_hr),
            finite(day.weight_kg),
            // The column is whole seconds; SQLite stores a whole REAL as one.
            finite(day.sleep_secs).map(f64::round),
            finite(day.sleep_score),
            vitals_body(stored.as_deref(), day),
            VITALS_GARMIN,
        ])?;
        written += 1;
    }
    Ok(written)
}

/// A day's stored body with Garmin's steps, VO2max and body fat set under the
/// intervals.icu body's names, and any it no longer gives removed. Every other
/// key stays. A body that does not read as an object is kept as it is.
fn vitals_body(
    stored: Option<&str>,
    day: &crate::net::garmin::wellness::GarminDay,
) -> Option<String> {
    use serde_json::{Map, Number, Value};
    let mut body = match stored {
        None => Map::new(),
        Some(raw) => match serde_json::from_str::<Value>(raw) {
            Ok(Value::Object(map)) => map,
            _ => return Some(raw.to_string()),
        },
    };
    for (key, value) in [
        ("steps", day.steps),
        ("vo2max", day.vo2max),
        ("bodyFat", day.body_fat),
    ] {
        match finite(value).and_then(Number::from_f64) {
            Some(n) => body.insert(key.to_string(), Value::Number(n)),
            None => body.remove(key),
        };
    }
    (!body.is_empty()).then(|| Value::Object(body).to_string())
}

impl PersistentEngine {
    /// Upsert a batch of wellness rows in one transaction. Idempotent on
    /// `date`: re-syncing overwrites prior values.
    pub fn upsert_wellness(&mut self, rows: &[WellnessRow]) -> SqlResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let tx = self.db.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO wellness (
                    date, ctl, atl, ramp_rate, hrv, resting_hr, weight,
                    sleep_secs, sleep_score, soreness, fatigue, stress,
                    mood, motivation, raw, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))
                 ON CONFLICT(date) DO UPDATE SET
                    ctl = excluded.ctl,
                    atl = excluded.atl,
                    ramp_rate = excluded.ramp_rate,
                    hrv = excluded.hrv,
                    -- intervals.icu does not say how it measured HRV.
                    hrv_method = NULL,
                    resting_hr = excluded.resting_hr,
                    weight = excluded.weight,
                    sleep_secs = excluded.sleep_secs,
                    sleep_source = NULL,
                    sleep_score = excluded.sleep_score,
                    soreness = excluded.soreness,
                    fatigue = excluded.fatigue,
                    stress = excluded.stress,
                    mood = excluded.mood,
                    motivation = excluded.motivation,
                    -- A caller that only has typed values must not erase a
                    -- body a previous sync stored.
                    raw = COALESCE(excluded.raw, wellness.raw),
                    -- What intervals.icu served is never marked as Veloq's,
                    -- nor its vitals as another source's.
                    source = NULL,
                    vitals_source = NULL,
                    updated_at = excluded.updated_at",
            )?;
            for row in rows {
                stmt.execute(params![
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
                    row.raw,
                ])?;
            }
        }
        tx.commit()?;
        // A library that now holds intervals.icu wellness shows none of
        // Veloq's figures, as one that holds an intervals.icu activity.
        let rewritten = self.drop_veloq_figures()?;
        for metric in rewritten {
            self.cache_metrics(metric);
        }
        Ok(())
    }

    /// Store the vitals a Garmin key served, a day at a time: resting heart
    /// rate, HRV, weight and sleep into their columns, and steps, VO2max and
    /// body fat into the day's stored body under the names an intervals.icu
    /// body gives them, each day marked as Garmin's. Fitness, fatigue, ramp
    /// rate, their mark and the self-report stay as they are. A day
    /// intervals.icu served is left whole. Returns the days written.
    pub fn store_garmin_vitals(
        &mut self,
        days: &[crate::net::garmin::wellness::GarminDay],
    ) -> SqlResult<usize> {
        if days.is_empty() {
            return Ok(0);
        }
        let tx = self.db.transaction()?;
        let written = write_garmin_vitals(&tx, days)?;
        tx.commit()?;
        Ok(written)
    }

    /// Store the days a health platform measured. Each field fills a day only
    /// where the day holds none: a value intervals.icu served, or an earlier
    /// platform write, is never replaced, except a sleep total a platform
    /// wrote, which its corrected total replaces, and what the platform cannot give
    /// (load, scores, self-report) stays empty. The HRV's method is stored
    /// with the HRV it describes.
    pub fn upsert_health_platform_wellness(&mut self, days: &[HealthPlatformDay]) -> SqlResult<()> {
        if days.is_empty() {
            return Ok(());
        }
        let tx = self.db.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO wellness (
                    date, hrv, hrv_method, resting_hr, weight, sleep_secs, sleep_source,
                    updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?,
                    CASE WHEN ?6 IS NULL THEN NULL ELSE 'platform' END,
                    strftime('%s', 'now'))
                 ON CONFLICT(date) DO UPDATE SET
                    hrv_method = CASE WHEN wellness.hrv IS NULL
                                      THEN excluded.hrv_method
                                      ELSE wellness.hrv_method END,
                    hrv = COALESCE(wellness.hrv, excluded.hrv),
                    resting_hr = COALESCE(wellness.resting_hr, excluded.resting_hr),
                    weight = COALESCE(wellness.weight, excluded.weight),
                    -- A total a platform wrote is replaced by its corrected one,
                    -- any other is kept.
                    sleep_source = CASE
                        WHEN wellness.sleep_secs IS NULL
                          OR (wellness.sleep_source IS NOT NULL AND excluded.sleep_secs IS NOT NULL)
                        THEN excluded.sleep_source ELSE wellness.sleep_source END,
                    sleep_secs = CASE
                        WHEN wellness.sleep_secs IS NULL
                          OR (wellness.sleep_source IS NOT NULL AND excluded.sleep_secs IS NOT NULL)
                        THEN excluded.sleep_secs ELSE wellness.sleep_secs END,
                    updated_at = excluded.updated_at",
            )?;
            for day in days {
                let hrv = finite(day.hrv);
                let method = hrv.and(known_hrv_method(day.hrv_method.as_deref()));
                stmt.execute(params![
                    day.date,
                    hrv,
                    method,
                    finite(day.resting_hr),
                    finite(day.weight),
                    day.sleep_secs,
                ])?;
            }
        }
        tx.commit()
    }

    /// Trailing N-day wellness rows ending on `today`, oldest first. `days`
    /// includes today, and the tests pin the end.
    ///
    /// A day the athlete has no row for is a gap, not a shorter window: rows
    /// exist only for the days intervals.icu has data for, so taking the last
    /// N rows spans as much calendar time as the gaps require and every
    /// caller reading position as date reads across them.
    pub fn get_wellness_window_to(&self, days: u32, today: &str) -> SqlResult<Vec<WellnessRow>> {
        pooled::window_to(&self.db, days, today)
    }

    /// Stored wellness days over an inclusive date window, oldest first.
    ///
    /// Typed, so no screen parses JSON to draw a chart. The per-sport loads
    /// are lifted out of the stored body, which is the only field the screens
    /// read that has no column of its own; a day synced before the body column
    /// existed simply has none.
    pub fn get_wellness_days(
        &self,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<Vec<crate::FfiWellnessDay>> {
        pooled::wellness_days(&self.db, oldest, newest)
    }

    /// The newest stored wellness date, or `None` when nothing has synced.
    ///
    /// A scalar, so the insights panel can date a sync it has dropped the form
    /// cards for without pulling the rows and their CTL back across the FFI:
    /// quoting those as today's figures is the thing to avoid.
    pub fn latest_wellness_date(&self) -> SqlResult<Option<String>> {
        pooled::latest_date(&self.db)
    }

    /// The summary card's five numbers and the arrow beside each.
    ///
    /// The card derived these in TypeScript from a month of parsed bodies on
    /// every wellness invalidation, for values already stored as columns.
    pub fn wellness_summary(&self) -> crate::FfiWellnessSummary {
        pooled::summary(&self.db)
    }

    /// Sparkline arrays for the summary card: fitness/fatigue/form/hrv/rhr
    /// over the trailing `days` window. Null/missing values are forward-filled
    /// so sparkline renderers get continuous lines (matches prior TS behaviour).
    /// Returns `None` when no wellness data has been synced yet.
    pub fn get_wellness_sparklines(
        &self,
        days: u32,
    ) -> SqlResult<Option<crate::FfiWellnessSparklines>> {
        self.get_wellness_sparklines_to(days, &today_iso())
    }

    /// The same sparklines ending on `today`, which the tests pin.
    ///
    /// One entry per calendar day from the athlete's first row in the window
    /// to `today`, so a caller indexing by position reads a date: the last
    /// entry is today, the one before it is yesterday, and seven back is a
    /// week. A day with no row at all carries the last value forward, which is
    /// what a line chart draws between two points anyway.
    pub fn get_wellness_sparklines_to(
        &self,
        days: u32,
        today: &str,
    ) -> SqlResult<Option<crate::FfiWellnessSparklines>> {
        pooled::sparklines_to(&self.db, days, today)
    }

    /// The ramp rate intervals.icu computed, off the newest day in the window
    /// that carries one.
    ///
    /// Forward-filled like the sparklines rather than read off today alone: a
    /// day the athlete has not synced has no row, and the last figure they
    /// actually had is the honest answer where a zero is not.
    /// HRV trend over the trailing window. Compares the window's halves and
    /// flags a consecutive-day decline, each judged against the spread of the
    /// readings themselves. Returns `None` when there are fewer than 5 valid
    /// HRV days.
    pub fn compute_hrv_trend(&self, days: u32) -> SqlResult<Option<crate::FfiHrvTrend>> {
        self.compute_hrv_trend_to(days, &today_iso())
    }

    /// The same trend ending on `today`, which the tests pin.
    pub fn compute_hrv_trend_to(
        &self,
        days: u32,
        today: &str,
    ) -> SqlResult<Option<crate::FfiHrvTrend>> {
        pooled::hrv_trend_to(&self.db, days, today)
    }

    /// See [`pooled::hrv_withheld_since_to`].
    pub fn hrv_withheld_since_to(&self, days: u32, today: &str) -> SqlResult<Option<String>> {
        pooled::hrv_withheld_since_to(&self.db, days, today)
    }
}

/// Each value, with a missing one holding the last real value before it.
/// Empty when nothing in the series is real.
/// A day is marked when fitness rose on the day before by more than this many
/// CTL points. The figure is the summary card plan's.
const RISE_DAY_THRESHOLD: f64 = 1.0;

/// Last plotted value minus the first, `None` below two values.
fn series_delta(series: &[i32]) -> Option<i32> {
    match (series.first(), series.last()) {
        (Some(first), Some(last)) if series.len() >= 2 => Some(last - first),
        _ => None,
    }
}

/// Indices of the days whose load rose over the day before by more than
/// `RISE_DAY_THRESHOLD`.
fn rise_days(load: &[f64]) -> Vec<u32> {
    load.windows(2)
        .enumerate()
        .filter(|(_, w)| w[1] - w[0] > RISE_DAY_THRESHOLD)
        .map(|(i, _)| (i + 1) as u32)
        .collect()
}

fn forward_fill<I>(iter: I) -> Vec<f64>
where
    I: Iterator<Item = Option<f64>>,
{
    let raw: Vec<Option<f64>> = iter.collect();
    let Some(mut last) = raw.iter().copied().find(|v| v.is_some()).flatten() else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(raw.len());
    for v in raw {
        if let Some(val) = v {
            last = val;
        }
        out.push(last);
    }
    out
}

/// Which days of a filled series had a reading of their own, empty when the
/// series is.
fn read_days<I>(filled: &[i32], iter: I) -> Vec<bool>
where
    I: Iterator<Item = Option<f64>>,
{
    if filled.is_empty() {
        return Vec::new();
    }
    iter.map(|v| v.is_some()).collect()
}

fn forward_fill_round<I>(iter: I) -> Vec<i32>
where
    I: Iterator<Item = Option<f64>>,
{
    let raw: Vec<Option<f64>> = iter.collect();
    let first_real = raw.iter().copied().find(|v| v.is_some()).flatten();
    let Some(mut last) = first_real else {
        // Every value missing - mirror TS's `undefined` return via empty Vec.
        return Vec::new();
    };
    let mut out = Vec::with_capacity(raw.len());
    for v in raw {
        if let Some(val) = v {
            last = val;
        }
        out.push(last.round() as i32);
    }
    out
}

/// The index where the later half of `len` readings starts.
fn halves_split(len: usize) -> usize {
    len / 2
}

/// A stored `YYYY-MM-DD` day as epoch seconds at its UTC midnight, the form
/// every dated series leaves the engine in. `0.0` for a day that cannot be read.
fn date_epoch(date: &str) -> f64 {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map_or(0.0, |t| t.and_utc().timestamp() as f64)
}

/// The window's verdict, its mean, and which rule produced the verdict, split
/// out from [`PersistentEngine::compute_hrv_trend`] so the rule itself can be
/// tested without a database. `None` when the window is too short to say
/// anything.
///
/// The reason is not decoration: `trendingDown` has two causes and they are
/// different claims. `halves` is the newer half of the window sitting apart
/// from the older one. `lastTwoDays` is a window that did not move, ending on
/// two consecutive readings that fell below its mean and sit apart from the
/// readings before them. The card says which, so it never reports a falling
/// average that did not fall.
///
/// Both rules judge a move by the same test: its 95 per cent interval, from
/// the spread of the readings themselves, excludes zero, and it is larger
/// than half a standard deviation of that spread and two per cent of the
/// earlier mean. Day-to-day rMSSD varies by several times two per cent, so a
/// fixed percentage alone read an ordinary week as a trend.
fn hrv_verdict(
    values: &[f64],
    last_two_are_consecutive_days: bool,
) -> Option<(&'static str, f64, &'static str)> {
    if values.len() < 5 {
        return None;
    }
    let avg = values.iter().sum::<f64>() / values.len() as f64;
    if avg <= 0.0 {
        return None;
    }

    // Higher HRV is the better direction, so a rise is up.
    let moved = |older: &[f64], newer: &[f64]| {
        let older_mean = crate::signal::mean(older)?;
        let change = crate::trend::mean_shift(older, newer)?;
        let floor = (HRV_TREND_FLOOR * older_mean).max(HRV_WORTHWHILE_SPREADS * change.spread);
        Some(crate::trend::classify_estimate(&change, floor))
    };

    let mid = halves_split(values.len());
    let verdict = moved(&values[..mid], &values[mid..]).unwrap_or(0);

    let split = values.len() - 2;
    let last_two = &values[split..];
    let consecutive_decline = last_two_are_consecutive_days
        && last_two[0] > last_two[1]
        && last_two[1] < avg
        && moved(&values[..split], last_two) == Some(-1);

    let (label, reason) = if verdict > 0 {
        ("trendingUp", "halves")
    } else if verdict < 0 {
        ("trendingDown", "halves")
    } else if consecutive_decline {
        ("trendingDown", "lastTwoDays")
    } else {
        ("stable", "halves")
    };
    Some((label, avg, reason))
}

/// Wellness reads that need no engine, only its database.
///
/// The engine methods above are these same reads on the write connection, so
/// a pooled reader and a lock holder cannot answer differently.
pub(crate) mod pooled {
    use rusqlite::{Connection, Result as SqlResult, params};

    use crate::form::{FORM_ZONE_EDGES, form_reading, form_text, form_zone, load_text};
    use crate::persistence::fitness::fitness_series::UnservedShare;

    use super::{
        WellnessRow, finite, forward_fill, forward_fill_round, iso_days_after, iso_days_before,
        read_days, rise_days, series_delta, sport_load,
    };

    /// The window's days with how much of it the stored rows cover, as the
    /// wellness screens read them together.
    pub(crate) fn days_with_coverage(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<crate::FfiWellnessDays> {
        let days = wellness_days(conn, oldest, newest)?;
        let form_as_percent = super::reads_form_as_percent(conn);
        let readings: Vec<_> = days
            .iter()
            .map(|day| form_reading(day.ctl, day.atl, form_as_percent))
            .collect();
        let tsb_text = days
            .iter()
            .map(|day| form_reading(day.ctl, day.atl, false).map(|r| r.text))
            .collect();
        let fitness_text = days.iter().map(|day| load_text(day.ctl)).collect();
        let fatigue_text = days.iter().map(|day| load_text(day.atl)).collect();
        Ok(crate::FfiWellnessDays {
            days,
            coverage: coverage(conn, oldest, newest),
            form: readings
                .iter()
                .map(|r| r.as_ref().map(|r| r.value))
                .collect(),
            form_zone: readings
                .iter()
                .map(|r| r.as_ref().map(|r| r.zone.to_string()))
                .collect(),
            form_text: readings
                .iter()
                .map(|r| r.as_ref().map(|r| r.text.clone()))
                .collect(),
            tsb_text,
            fitness_text,
            fatigue_text,
            form_as_percent,
            form_zone_edges: FORM_ZONE_EDGES.to_vec(),
        })
    }

    /// Stored wellness days over an inclusive date window, oldest first, with
    /// the per-sport loads lifted out of each stored body, and the share of
    /// the rides intervals.icu does not serve added to its figures.
    pub(crate) fn wellness_days(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<Vec<crate::FfiWellnessDay>> {
        let mut stmt = conn.prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight,
                    sleep_secs, sleep_score, soreness, fatigue, stress,
                    mood, motivation, raw, source
             FROM wellness
             WHERE date >= ? AND date <= ?
             ORDER BY date ASC",
        )?;
        let rows = stmt.query_map(params![oldest, newest], |r| {
            let raw: Option<String> = r.get(14)?;
            Ok(crate::FfiWellnessDay {
                date: r.get(0)?,
                ctl: finite(r.get(1)?),
                atl: finite(r.get(2)?),
                ramp_rate: finite(r.get(3)?),
                hrv: finite(r.get(4)?),
                resting_hr: finite(r.get(5)?),
                weight: finite(r.get(6)?),
                sleep_secs: r.get(7)?,
                sleep_score: finite(r.get(8)?),
                soreness: r.get(9)?,
                fatigue: r.get(10)?,
                stress: r.get(11)?,
                mood: r.get(12)?,
                motivation: r.get(13)?,
                sport_load: raw.as_deref().map(sport_load).unwrap_or_default(),
                source: r.get(15)?,
            })
        })?;
        let mut days = rows.collect::<SqlResult<Vec<_>>>()?;
        if let Some(share) = UnservedShare::read(conn, newest)? {
            for day in &mut days {
                share.add(
                    &day.date,
                    day.source.as_deref(),
                    &mut day.ctl,
                    &mut day.atl,
                    &mut day.ramp_rate,
                );
            }
        }
        Ok(days)
    }

    /// The stored days of a window with the HRV of one method only, for the
    /// readers that compare HRV across days rather than draw it.
    pub(crate) fn wellness_days_of_one_hrv_method(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<Vec<crate::FfiWellnessDay>> {
        let mut days = wellness_days(conn, oldest, newest)?;
        let mut stmt = conn.prepare(
            "SELECT hrv_method FROM wellness
             WHERE date >= ? AND date <= ? ORDER BY date ASC",
        )?;
        let methods = stmt
            .query_map(params![oldest, newest], |r| r.get::<_, Option<String>>(0))?
            .collect::<SqlResult<Vec<_>>>()?;
        super::keep_main_hrv_method(&mut days, &methods, |d| &mut d.hrv);
        Ok(days)
    }

    /// HRV trend over the trailing window ending on `today`. Compares the
    /// window's halves and flags a consecutive-day decline, each judged against
    /// the spread of the readings themselves (`hrv_verdict`). `None` when there
    /// are fewer than 5 valid HRV days.
    ///
    /// Read through the pool as well as through the engine, because the
    /// insights bundle carries it and is served from the pool's connection.
    pub(crate) fn hrv_trend_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Option<crate::FfiHrvTrend>> {
        let window: Vec<WellnessRow> = stored_window_to(conn, days, today)?
            .into_iter()
            .map(|(row, _)| row)
            .collect();
        // A decline is two days running, so the pair the flag reads has to be
        // two days running. Rows either side of a gap are adjacent in the
        // array and days apart on the calendar.
        let last_two_adjacent = window
            .iter()
            .rev()
            .filter(|w| w.hrv.is_some_and(|v| v > 0.0))
            .take(2)
            .map(|w| w.date.clone())
            .collect::<Vec<_>>();
        let consecutive = match last_two_adjacent.as_slice() {
            [newer, older] => iso_days_before(newer, 1) == *older,
            _ => false,
        };
        let readings: Vec<(&str, f64)> = window
            .iter()
            .filter_map(|w| Some((w.date.as_str(), w.hrv?)))
            .filter(|(_, v)| *v > 0.0)
            .collect();
        let values: Vec<f64> = readings.iter().map(|(_, v)| *v).collect();
        let Some((label, avg, reason)) = super::hrv_verdict(&values, consecutive) else {
            return Ok(None);
        };

        let latest = *values.last().unwrap_or(&0.0);
        Ok(Some(crate::FfiHrvTrend {
            label: label.to_string(),
            reason: reason.to_string(),
            avg,
            latest,
            data_points: values.len() as u32,
            signal_delta: crate::signal::signal_delta(latest, avg, &values),
            window_split: (reason == "halves")
                .then(|| {
                    readings
                        .get(super::halves_split(values.len()))
                        .map(|(d, _)| super::date_epoch(d))
                })
                .flatten(),
            sparkline: readings
                .iter()
                .map(|(date, value)| crate::FfiSeriesPoint {
                    value: *value,
                    date: super::date_epoch(date),
                    activity_id: None,
                    metric_text: None,
                    imperial_text: None,
                })
                .collect(),
        }))
    }

    /// The summary card's five numbers and five glyphs.
    ///
    /// Each metric takes its baseline from its own nearest row, inside a
    /// window of one lookback either side of the day it stands for: weight
    /// moves too little day to day to read, so it looks back a week, and the
    /// rest look back a day. A metric with no row in its window gets no arrow,
    /// which is not the same as a flat move, and neither does one with fewer
    /// than [`crate::claim::MIN_PRIOR_READINGS`] earlier readings in its
    /// evidence window: a week before the day, a fortnight for weight.
    pub(crate) fn summary(conn: &Connection) -> crate::FfiWellnessSummary {
        let as_percent = super::reads_form_as_percent(conn);
        let w = widget_summary(conn);
        let (fitness, fitness_previous) = (w.fitness, w.fitness_previous);
        let (form, form_previous) = (w.form, w.form_previous);
        let mut summary: crate::FfiWellnessSummary = w.into();
        summary.form_zone =
            form.and_then(|f| form_zone(f, fitness, as_percent).map(str::to_string));
        summary.form_text = form.and_then(|f| form_text(f, fitness, as_percent));
        summary.form_previous_text =
            form_previous.and_then(|f| form_text(f, fitness_previous, as_percent));
        summary
    }

    /// Wellness values with the baselines used by native widget composition.
    pub(crate) fn widget_summary(conn: &Connection) -> crate::WidgetWellnessSummary {
        let rows = newest_first(conn);
        let Some(latest) = rows.first() else {
            return crate::WidgetWellnessSummary::default();
        };

        let fitness = latest.ctl.map(f64::round);
        let fatigue = latest.atl.map(f64::round);

        let form = fitness.zip(fatigue).map(|(c, a)| c - a);

        // One row answers for both loads, the way the card's own baseline does:
        // form is a difference, so mixing two days into it would compare a
        // number against one that never existed.
        let load_baseline = baseline_on_or_before(&rows, &latest.date, DAY, |r| r.ctl);
        let prev_fitness = load_baseline.and_then(|r| r.ctl).map(f64::round);
        let prev_fatigue = load_baseline.and_then(|r| r.atl).map(f64::round);
        let prev_form = prev_fitness.zip(prev_fatigue).map(|(c, a)| c - a);

        let hrv_baseline = baseline_on_or_before(&rows, &latest.date, DAY, |r| r.hrv);
        let rhr_baseline = baseline_on_or_before(&rows, &latest.date, DAY, |r| r.resting_hr);
        let weight_baseline = baseline_on_or_before(&rows, &latest.date, WEEK, |r| r.weight);
        let prev_hrv = hrv_baseline.and_then(|r| r.hrv);
        let prev_rhr = rhr_baseline.and_then(|r| r.resting_hr);
        let prev_weight = weight_baseline.and_then(|r| r.weight);
        // The day a baseline was read, so a surface can say what an arrow
        // compares against rather than leave "the day before" implied.
        let read_on = |row: Option<&WellnessRow>| row.map(|r| super::date_epoch(&r.date));

        let both_loads = |r: &WellnessRow| r.ctl.zip(r.atl).map(|(c, _)| c);
        let fitness_basis = fitness.and(basis(&rows, &latest.date, DAY, |r| r.ctl));
        let fatigue_basis = fatigue.and(basis(&rows, &latest.date, DAY, |r| r.atl));
        let form_basis = form.and(basis(&rows, &latest.date, DAY, both_loads));
        let hrv_basis = latest.hrv.and(basis(&rows, &latest.date, DAY, |r| r.hrv));
        let rhr_basis = latest
            .resting_hr
            .and(basis(&rows, &latest.date, DAY, |r| r.resting_hr));
        let weight_basis = latest
            .weight
            .and(basis(&rows, &latest.date, WEEK, |r| r.weight));

        crate::WidgetWellnessSummary {
            fitness,
            fitness_trend: judged("fitness", fitness, prev_fitness, fitness_basis.as_ref()),
            form,
            form_trend: judged("form", form, prev_form, form_basis.as_ref()),
            hrv: latest.hrv,
            hrv_trend: judged("hrv", latest.hrv, prev_hrv, hrv_basis.as_ref()),
            rhr: latest.resting_hr,
            rhr_trend: judged("rhr", latest.resting_hr, prev_rhr, rhr_basis.as_ref()),
            weight: latest.weight,
            weight_trend: judged("weight", latest.weight, prev_weight, weight_basis.as_ref()),
            fatigue,
            fitness_previous: prev_fitness,
            fatigue_previous: prev_fatigue,
            form_previous: prev_form,
            hrv_previous: prev_hrv,
            rhr_previous: prev_rhr,
            weight_previous: prev_weight,
            load_previous_date: read_on(load_baseline),
            hrv_previous_date: read_on(hrv_baseline),
            rhr_previous_date: read_on(rhr_baseline),
            weight_previous_date: read_on(weight_baseline),
            fitness_basis,
            fatigue_basis,
            form_basis,
            hrv_basis,
            rhr_basis,
            weight_basis,
        }
    }

    /// How far back a summary arrow looks for its baseline, and how many days
    /// before the reading its earlier readings are counted over.
    #[derive(Clone, Copy)]
    struct Reach {
        lookback_days: i64,
        window_days: i64,
    }

    /// A metric read every day: the day before, out of the week before.
    const DAY: Reach = Reach {
        lookback_days: 1,
        window_days: 7,
    };

    /// Weight: a week before, out of the fortnight before.
    const WEEK: Reach = Reach {
        lookback_days: 7,
        window_days: 14,
    };

    /// The earlier readings of `field` inside the window before `latest`.
    fn basis(
        rows: &[WellnessRow],
        latest: &str,
        reach: Reach,
        field: impl Fn(&WellnessRow) -> Option<f64>,
    ) -> Option<crate::FfiClaimBasis> {
        let oldest = shift_days(latest, reach.window_days)?;
        let population = rows
            .iter()
            .filter(|r| r.date.as_str() < latest && r.date >= oldest && field(r).is_some())
            .count();
        Some(crate::FfiClaimBasis {
            baseline: crate::claim::EARLIER_READING.to_string(),
            population: population as u32,
        })
    }

    /// The glyph for a move of `current` against `baseline`, or none when the
    /// basis does not carry a claim.
    fn judged(
        name: &str,
        current: Option<f64>,
        baseline: Option<f64>,
        basis: Option<&crate::FfiClaimBasis>,
    ) -> Option<String> {
        if !crate::claim::holds(basis) {
            return None;
        }
        crate::trend_table::glyph(name, current, baseline)
    }

    /// Fitness and fatigue, as the newest day in the window has them with the
    /// share of the rides intervals.icu does not serve, or `None` when the
    /// window holds no day at all.
    ///
    /// The newest day is the reading whether or not it carries figures: a day
    /// logged without an upstream fitness number reads as zero, which is what
    /// the screens deriving this in JavaScript did, and reaching past it would
    /// date the reading wrong.
    pub(crate) fn latest_form(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> Option<crate::FfiInsightForm> {
        let mut stmt = conn
            .prepare(
                "SELECT date, ctl, atl, source FROM wellness
                 WHERE date >= ?1 AND date <= ?2
                 ORDER BY date DESC LIMIT 1",
            )
            .ok()?;
        let row = stmt
            .query_row(params![oldest, newest], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<f64>>(1)?,
                    r.get::<_, Option<f64>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .ok()?;

        let mut ctl = Some(row.1.unwrap_or(0.0));
        let mut atl = Some(row.2.unwrap_or(0.0));
        if let Some(share) = UnservedShare::read_or_none(conn, &row.0) {
            share.add(&row.0, row.3.as_deref(), &mut ctl, &mut atl, &mut None);
        }
        let ctl = ctl.unwrap_or(0.0);
        let atl = atl.unwrap_or(0.0);
        let form_as_percent = super::reads_form_as_percent(conn);
        let reading = form_reading(Some(ctl), Some(atl), form_as_percent);
        Some(crate::FfiInsightForm {
            date: row.0,
            ctl,
            atl,
            form: reading.as_ref().map(|r| r.value),
            form_zone: reading.as_ref().map(|r| r.zone.to_string()),
            form_text: reading.map(|r| r.text),
            form_as_percent,
        })
    }

    /// Every stored row, newest first, which is the order the baselines walk,
    /// with the share of the rides intervals.icu does not serve added.
    fn newest_first(conn: &Connection) -> Vec<WellnessRow> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight, source, hrv_method
             FROM wellness ORDER BY date DESC",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |r| {
            let row = WellnessRow {
                date: r.get(0)?,
                ctl: r.get(1)?,
                atl: r.get(2)?,
                ramp_rate: r.get(3)?,
                hrv: r.get(4)?,
                resting_hr: r.get(5)?,
                weight: r.get(6)?,
                sleep_secs: None,
                sleep_score: None,
                soreness: None,
                fatigue: None,
                stress: None,
                mood: None,
                motivation: None,
                raw: None,
            };
            Ok((
                (row, r.get::<_, Option<String>>(7)?),
                r.get::<_, Option<String>>(8)?,
            ))
        });
        let (mut rows, methods): (Vec<_>, Vec<_>) =
            rows.map(|iter| iter.flatten().unzip()).unwrap_or_default();
        // The rows run newest first, so a tie reads the newest day's method
        // from the front: reverse for the tally and back again.
        rows.reverse();
        let methods: Vec<_> = methods.into_iter().rev().collect();
        super::keep_main_hrv_method(&mut rows, &methods, |r| &mut r.0.hrv);
        rows.reverse();
        composed(conn, rows)
    }

    /// The rows with the share of the rides intervals.icu does not serve added
    /// to each, read through the newest of them.
    fn composed(conn: &Connection, rows: Vec<(WellnessRow, Option<String>)>) -> Vec<WellnessRow> {
        let newest = rows.iter().map(|(row, _)| row.date.as_str()).max();
        let share = newest.and_then(|newest| UnservedShare::read_or_none(conn, newest));
        rows.into_iter()
            .map(|(mut row, source)| {
                if let Some(share) = &share {
                    share.add(
                        &row.date,
                        source.as_deref(),
                        &mut row.ctl,
                        &mut row.atl,
                        &mut row.ramp_rate,
                    );
                }
                row
            })
            .collect()
    }

    /// The newest row carrying `field` inside the window one lookback before
    /// `latest`, and no older than two lookbacks. A row outside that window is
    /// not the day the arrow would stand for, so it is not a baseline.
    fn baseline_on_or_before<'a>(
        rows: &'a [WellnessRow],
        latest: &str,
        reach: Reach,
        field: impl Fn(&WellnessRow) -> Option<f64>,
    ) -> Option<&'a WellnessRow> {
        let newest = shift_days(latest, reach.lookback_days)?;
        let oldest = shift_days(latest, reach.lookback_days * 2)?;
        rows.iter()
            .find(|r| r.date <= newest && r.date >= oldest && field(r).is_some())
    }

    /// The days intervals.icu served inside an inclusive `YYYY-MM-DD` window,
    /// ascending. A date with a row is a day the sync has stored, whatever
    /// the row holds; a day Veloq folded itself is not one, because adopting
    /// an intervals.icu account removes it, and nor is a day whose vitals a
    /// Garmin key served, which intervals.icu is asked for and takes over.
    pub(crate) fn dates_between(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<Vec<String>> {
        let mut stmt = conn.prepare(
            "SELECT date FROM wellness
                  WHERE date BETWEEN ?1 AND ?2 AND source IS NOT ?3
                    AND vitals_source IS NULL
                  ORDER BY date",
        )?;
        let rows = stmt.query_map(
            params![
                oldest,
                newest,
                crate::persistence::fitness::fitness_series::SOURCE_VELOQ
            ],
            |row| row.get(0),
        )?;
        rows.collect()
    }

    /// `date` moved back `days`, as the same `YYYY-MM-DD` spelling.
    fn shift_days(date: &str, days: i64) -> Option<String> {
        let parsed = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
        Some(
            parsed
                .checked_sub_signed(chrono::Duration::days(days))?
                .format("%Y-%m-%d")
                .to_string(),
        )
    }

    /// Whether a window of local days, inclusive at both ends, holds stored
    /// wellness, holds none, or was never pulled.
    ///
    /// intervals.icu answers a row for every day from the athlete's first
    /// through today, so a stored day inside the window is the window loaded.
    /// A window with no row is empty only when wellness is stored for some
    /// other day: with nothing stored at all, the sync has not pulled it, and
    /// calling that empty is what tells a fresh device the athlete recorded
    /// nothing. A read that fails is ignorance too.
    pub(crate) fn coverage(conn: &Connection, oldest: &str, newest: &str) -> crate::RangeCoverage {
        let counted: SqlResult<(bool, Option<String>)> = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM wellness WHERE date BETWEEN ?1 AND ?2),
                    (SELECT MIN(date) FROM wellness)",
            params![oldest, newest],
            |row| Ok((row.get(0)?, row.get(1)?)),
        );
        match counted {
            Ok((true, _)) => crate::RangeCoverage::Loaded,
            Ok((false, None)) => crate::RangeCoverage::NotFetched,
            // Older than every stored day, the window was asked only when the
            // run intervals.icu answered reaches it.
            Ok((false, Some(first))) if newest < first.as_str() => {
                let answered = crate::persistence::settings::setting_from(
                    conn,
                    crate::objects::sync::WELLNESS_ANSWERED_KEY,
                )
                .ok()
                .flatten();
                if answered.is_some_and(|run| {
                    crate::objects::sync::answered_wellness_covers(&run, oldest, newest)
                }) {
                    crate::RangeCoverage::Empty
                } else {
                    crate::RangeCoverage::NotFetched
                }
            }
            Ok((false, Some(_))) => crate::RangeCoverage::Empty,
            Err(e) => {
                log::warn!("veloqrs: [wellness] coverage read failed: {}", e);
                crate::RangeCoverage::NotFetched
            }
        }
    }

    /// The newest stored wellness date, or `None` on an empty table.
    pub(crate) fn latest_date(conn: &Connection) -> SqlResult<Option<String>> {
        conn.query_row("SELECT MAX(date) FROM wellness", [], |r| r.get(0))
    }

    /// The newest stored wellness date when the `days`-long window ending on
    /// `today` holds no row at all, which is the window going stale rather
    /// than the athlete not recording. `None` when the window has a row, and
    /// when no wellness was ever synced, so neither is dated as a gap.
    pub(crate) fn hrv_withheld_since_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Option<String>> {
        let oldest = iso_days_before(today, days.saturating_sub(1));
        Ok(latest_date(conn)?.filter(|newest| *newest < oldest))
    }

    /// The rows inside a `days`-long window ending on `today`, with the share
    /// of the rides intervals.icu does not serve added to their figures.
    pub(crate) fn window_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Vec<WellnessRow>> {
        Ok(composed(conn, stored_window_to(conn, days, today)?))
    }

    /// The rows inside a `days`-long window ending on `today` as stored, each
    /// with its source.
    fn stored_window_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Vec<(WellnessRow, Option<String>)>> {
        let oldest = iso_days_before(today, days.saturating_sub(1));
        let mut stmt = conn.prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight,
                    sleep_secs, sleep_score, soreness, fatigue, stress,
                    mood, motivation, raw, source, hrv_method
             FROM wellness
             WHERE date >= ? AND date <= ?
             ORDER BY date ASC",
        )?;
        let rows = stmt.query_map(params![oldest, today], |r| {
            let row = WellnessRow {
                date: r.get(0)?,
                ctl: r.get(1)?,
                atl: r.get(2)?,
                ramp_rate: r.get(3)?,
                hrv: r.get(4)?,
                resting_hr: r.get(5)?,
                weight: r.get(6)?,
                sleep_secs: r.get(7)?,
                sleep_score: r.get(8)?,
                soreness: r.get(9)?,
                fatigue: r.get(10)?,
                stress: r.get(11)?,
                mood: r.get(12)?,
                motivation: r.get(13)?,
                raw: r.get(14)?,
            };
            Ok((
                (row, r.get::<_, Option<String>>(15)?),
                r.get::<_, Option<String>>(16)?,
            ))
        })?;
        let (mut rows, methods): (Vec<_>, Vec<_>) =
            rows.collect::<SqlResult<Vec<_>>>()?.into_iter().unzip();
        super::keep_main_hrv_method(&mut rows, &methods, |r| &mut r.0.hrv);
        Ok(rows)
    }

    /// The window with a row for every calendar day it spans, starting at the
    /// athlete's first row inside it. A day with no fitness, fatigue or ramp
    /// rate of its own carries the last one stored before it, the figure the
    /// server stood at, and every day then takes the share of the rides
    /// intervals.icu does not serve, so a day it has not served yet still
    /// counts a ride on that day.
    fn daily_window(conn: &Connection, days: u32, today: &str) -> SqlResult<Vec<WellnessRow>> {
        let rows = stored_window_to(conn, days, today)?;
        let Some(first) = rows.first().map(|(r, _)| r.date.clone()) else {
            return Ok(Vec::new());
        };
        let mut by_date: std::collections::HashMap<String, (WellnessRow, Option<String>)> =
            rows.into_iter().map(|r| (r.0.date.clone(), r)).collect();

        let mut out = Vec::new();
        let (mut ctl, mut atl, mut ramp_rate, mut source) = (None, None, None, None);
        let mut date = first;
        while date.as_str() <= today {
            let next = iso_days_after(&date, 1);
            let (mut filled, own_source) = by_date.remove(&date).unwrap_or_else(|| {
                let empty = WellnessRow {
                    date: date.clone(),
                    ctl: None,
                    atl: None,
                    ramp_rate: None,
                    hrv: None,
                    resting_hr: None,
                    weight: None,
                    sleep_secs: None,
                    sleep_score: None,
                    soreness: None,
                    fatigue: None,
                    stress: None,
                    mood: None,
                    motivation: None,
                    raw: None,
                };
                (empty, source.clone())
            });
            ctl = filled.ctl.or(ctl);
            atl = filled.atl.or(atl);
            ramp_rate = filled.ramp_rate.or(ramp_rate);
            source = own_source;
            filled.ctl = ctl;
            filled.atl = atl;
            filled.ramp_rate = ramp_rate;
            out.push((filled, source.clone()));
            if next == date {
                break;
            }
            date = next;
        }
        Ok(composed(conn, out))
    }

    /// The sparklines ending on `today`, which the tests pin.
    ///
    /// One entry per calendar day from the athlete's first row in the window to
    /// `today`, so a caller indexing by position reads a date: the last entry is
    /// today, the one before it is yesterday, and seven back is a week. A day
    /// with no row at all carries the last value forward, which is what a line
    /// chart draws between two points anyway.
    pub(crate) fn sparklines_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Option<crate::FfiWellnessSparklines>> {
        let window = daily_window(conn, days, today)?;
        if window.is_empty() {
            return Ok(None);
        }

        // A day with no row of its own holds the last value the athlete had,
        // the same treatment `hrv` and `rhr` already got. Dropping it to zero
        // draws a cliff where the athlete simply did not sync.
        let ctl = forward_fill(window.iter().map(|w| w.ctl));
        let atl = forward_fill(window.iter().map(|w| w.atl));
        let fitness: Vec<i32> = ctl.iter().map(|v| v.round() as i32).collect();
        let fatigue: Vec<i32> = atl.iter().map(|v| v.round() as i32).collect();
        // Form is the difference of the rounded loads, as `summary` computes it,
        // so the card's hero line and its supporting row cannot differ by one.
        let form: Vec<i32> = fitness.iter().zip(&fatigue).map(|(c, a)| c - a).collect();
        let as_percent = super::reads_form_as_percent(conn);
        let form_zone_of = |(f, c): (&i32, &i32)| {
            form_zone(f64::from(*f), Some(f64::from(*c)), as_percent).map(str::to_string)
        };
        let form_text_of =
            |(f, c): (&i32, &i32)| form_text(f64::from(*f), Some(f64::from(*c)), as_percent);
        let form_zone_days = form.iter().zip(&fitness).map(form_zone_of).collect();
        let form_text_days = form.iter().zip(&fitness).map(form_text_of).collect();

        let hrv = forward_fill_round(window.iter().map(|w| w.hrv));
        let rhr = forward_fill_round(window.iter().map(|w| w.resting_hr));
        let hrv_read = read_days(&hrv, window.iter().map(|w| w.hrv));
        let rhr_read = read_days(&rhr, window.iter().map(|w| w.resting_hr));

        let fitness_rise_days = rise_days(&ctl);
        Ok(Some(crate::FfiWellnessSparklines {
            fitness_delta: series_delta(&fitness),
            fitness_rise_days,
            fitness,
            fatigue,
            form,
            form_zone: form_zone_days,
            form_text: form_text_days,
            hrv,
            rhr,
            hrv_read,
            rhr_read,
        }))
    }

    /// The ramp rate off the newest day in the window that carries one.
    pub(crate) fn latest_ramp_rate_to(conn: &Connection, days: u32, today: &str) -> Option<f64> {
        daily_window(conn, days, today)
            .ok()?
            .iter()
            .rev()
            .find_map(|w| w.ramp_rate)
    }
}

#[cfg(test)]
#[path = "tests/hrv_method.rs"]
mod hrv_method_tests;

#[cfg(test)]
#[path = "tests/form_unit.rs"]
mod form_unit_tests;

#[cfg(test)]
#[path = "tests/wellness_vitals.rs"]
mod vitals_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_series_delta_is_last_minus_first() {
        assert_eq!(series_delta(&[52, 55, 61]), Some(9));
        assert_eq!(series_delta(&[61, 50]), Some(-11));
        assert_eq!(series_delta(&[40, 40, 40]), Some(0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_series_under_two_values_has_no_delta() {
        assert_eq!(series_delta(&[52]), None);
        assert_eq!(series_delta(&[]), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_flat_load_series_marks_no_rise_days() {
        assert!(rise_days(&[50.0, 50.0, 50.0, 50.0]).is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_jump_over_the_threshold_marks_exactly_that_day() {
        assert_eq!(rise_days(&[50.0, 50.4, 51.9, 51.9, 51.0]), vec![2]);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rise_of_exactly_the_threshold_is_not_marked() {
        assert!(rise_days(&[50.0, 51.0]).is_empty());
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn sparklines_carry_the_delta_and_rise_days() {
        let sp = crate::FfiWellnessSparklines::default();
        assert_eq!(sp.fitness_delta, None);
        assert!(sp.fitness_rise_days.is_empty());
    }

    /// A steady window that ends on two consecutive mornings well under it.
    const LAST_TWO_DOWN: [f64; 10] = [50.0, 51.0, 50.0, 51.0, 50.0, 51.0, 50.0, 51.0, 46.0, 44.0];

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_under_five_days_has_no_hrv_verdict() {
        assert_eq!(hrv_verdict(&[50.0, 52.0], true), None);
        assert_eq!(hrv_verdict(&[], true), None);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_averaging_zero_has_no_hrv_verdict() {
        assert_eq!(hrv_verdict(&[0.0, 0.0, 0.0, 0.0, 0.0], true), None);
    }

    #[test]
    fn a_second_half_that_moves_past_the_floor_trends_with_it() {
        // (label, five days of HRV, expected label)
        let cases: [(&str, [f64; 5], &str); 2] = [
            (
                "a_rising_second_half_trends_up",
                [40.0, 41.0, 55.0, 56.0, 55.0],
                "trendingUp",
            ),
            (
                "a_falling_second_half_trends_down",
                [60.0, 59.0, 45.0, 44.0, 45.0],
                "trendingDown",
            ),
        ];
        for (label, window, expected) in cases {
            assert_eq!(
                hrv_verdict(&window, true).map(|(l, _, _)| l),
                Some(expected),
                "{label}"
            );
        }
    }

    #[test]
    fn a_flat_window_is_stable() {
        let verdict = hrv_verdict(&[50.0, 50.0, 50.0, 50.0, 50.0], true);
        assert_eq!(verdict.map(|(l, _, _)| l), Some("stable"));
        assert_eq!(verdict.map(|(_, avg, _)| avg), Some(50.0));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_move_inside_the_floor_is_stable() {
        // Second half is 1 % above the first, under the 2 % floor, and the
        // last two days rise so the decline override cannot fire.
        assert_eq!(
            hrv_verdict(&[50.0, 50.0, 50.0, 50.0, 50.5], true).map(|(l, _, _)| l),
            Some("stable")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_drop_across_a_gap_does_not_override_stable() {
        // The same values as the override below, with the last two rows days
        // apart rather than one. Two days running is the rule, so a pair that
        // is not two days running cannot fire it.
        assert_eq!(
            hrv_verdict(&LAST_TWO_DOWN, false).map(|(l, _, _)| l),
            Some("stable")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn two_days_down_and_below_average_overrides_stable() {
        // The halves sit inside the window's scatter, but the window ends on
        // a drop that sits under its average and well outside the spread of
        // the readings before it.
        assert_eq!(
            hrv_verdict(&LAST_TWO_DOWN, true).map(|(l, _, _)| l),
            Some("trendingDown")
        );
    }

    /// The card says why the verdict came out as it did, so which of the two
    /// rules fired has to reach the copy. Both end in `trendingDown` and they
    /// are not the same claim: one is the window moving, the other is two
    /// readings falling under a window that did not move.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_window_whose_halves_moved_says_the_halves_did_it() {
        assert_eq!(
            hrv_verdict(&[60.0, 59.0, 45.0, 44.0, 45.0], true).map(|(_, _, r)| r),
            Some("halves")
        );
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_decline_the_override_found_says_it_was_the_last_two_days() {
        let verdict = hrv_verdict(&LAST_TWO_DOWN, true);
        assert_eq!(verdict.map(|(l, _, _)| l), Some("trendingDown"));
        assert_eq!(verdict.map(|(_, _, r)| r), Some("lastTwoDays"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_rise_and_a_flat_window_are_both_the_halves() {
        assert_eq!(
            hrv_verdict(&[40.0, 41.0, 55.0, 56.0, 55.0], true).map(|(_, _, r)| r),
            Some("halves")
        );
        assert_eq!(
            hrv_verdict(&[50.0, 50.0, 50.0, 50.0, 50.0], false).map(|(_, _, r)| r),
            Some("halves")
        );
    }

    /// Scenario: a week of ordinary day-to-day rMSSD scatter, whose later half
    /// happens to sit four per cent under the earlier one and which ends on
    /// two consecutive lower mornings.
    ///
    /// Expected behaviour: neither rule calls a decline, because neither move
    /// clears the spread of the athlete's own readings.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_week_of_ordinary_scatter_is_stable() {
        let verdict = hrv_verdict(&[62.0, 58.0, 64.0, 57.0, 61.0, 59.0, 58.0], true);
        assert_eq!(verdict.map(|(l, _, _)| l), Some("stable"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_step_down_well_outside_the_scatter_trends_down_through_the_halves() {
        let verdict = hrv_verdict(&[70.0, 71.0, 69.0, 60.0, 59.0, 61.0, 60.0], true);
        assert_eq!(verdict.map(|(l, _, _)| l), Some("trendingDown"));
        assert_eq!(verdict.map(|(_, _, r)| r), Some("halves"));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_step_inside_the_scatter_is_stable_in_either_direction() {
        // Halves 61.3 then 64.8, under the spread a week this noisy carries.
        assert_eq!(
            hrv_verdict(&[58.0, 64.0, 62.0, 66.0, 61.0, 67.0, 65.0], false).map(|(l, _, _)| l),
            Some("stable")
        );
        assert_eq!(
            hrv_verdict(&[65.0, 67.0, 61.0, 66.0, 62.0, 64.0, 58.0], false).map(|(l, _, _)| l),
            Some("stable")
        );
    }

    #[test]
    fn finite_drops_non_finite_floats() {
        assert_eq!(finite(Some(f64::NAN)), None);
        assert_eq!(finite(Some(f64::INFINITY)), None);
        assert_eq!(finite(Some(f64::NEG_INFINITY)), None);
        assert_eq!(finite(Some(42.0)), Some(42.0));
        assert_eq!(finite(Some(0.0)), Some(0.0));
        assert_eq!(finite(None), None);
    }

    fn stored_day(engine: &PersistentEngine, date: &str) {
        engine
            .db
            .execute(
                "INSERT INTO wellness (date, ctl, atl) VALUES (?1, 50.0, 40.0)",
                params![date],
            )
            .expect("wellness day");
    }

    /// Scenario: a wellness chart with nothing to draw cannot tell a device that
    /// never pulled wellness from a window the account holds nothing for.
    ///
    /// Expected behaviour: no stored wellness at all owes the download, a stored
    /// day inside the window at either end loads it, and stored days only
    /// outside it leave the window empty.
    #[test]
    fn wellness_coverage_separates_never_pulled_from_empty() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("wellness_coverage.db");
        let engine = PersistentEngine::new(path.to_str().expect("utf-8")).expect("engine");
        let coverage = |oldest: &str, newest: &str| pooled::coverage(&engine.db, oldest, newest);

        assert_eq!(
            coverage("2026-03-01", "2026-03-31"),
            crate::RangeCoverage::NotFetched,
            "nothing stored is a pull that has not happened"
        );

        stored_day(&engine, "2026-02-28");
        stored_day(&engine, "2026-04-01");
        assert_eq!(
            coverage("2026-03-01", "2026-03-31"),
            crate::RangeCoverage::Empty,
            "days stored either side say the window itself holds nothing"
        );

        stored_day(&engine, "2026-03-31");
        assert_eq!(
            coverage("2026-03-01", "2026-03-31"),
            crate::RangeCoverage::Loaded,
            "the newest day of the window counts"
        );
        assert_eq!(
            coverage("2026-02-28", "2026-02-28"),
            crate::RangeCoverage::Loaded,
            "a window of one day reads that day"
        );
        assert_eq!(
            coverage("2026-01-01", "2026-02-27"),
            crate::RangeCoverage::NotFetched,
            "a window older than every stored day was never asked"
        );

        engine
            .set_setting(
                crate::objects::sync::WELLNESS_ANSWERED_KEY,
                "i1|2025-12-01|2026-04-01",
            )
            .expect("answered run");
        assert_eq!(
            coverage("2026-01-01", "2026-02-27"),
            crate::RangeCoverage::Empty,
            "a window inside the answered run was asked and held nothing"
        );
        assert_eq!(
            coverage("2024-01-01", "2024-02-27"),
            crate::RangeCoverage::NotFetched,
            "a window before the answered run was never asked"
        );

        crate::persistence::read_cache::close();
    }
}
