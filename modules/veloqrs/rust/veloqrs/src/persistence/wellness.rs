//! Wellness: persisted daily fitness/recovery metrics.
//!
//! Rows mirror the intervals.icu `/wellness` endpoint. Persisting them in
//! SQLite lets Rust atomics compute sparklines and HRV trends without
//! round-tripping the full array through FFI each render.

use rusqlite::Result as SqlResult;

use super::PersistentEngine;
use super::library::sources::FfiSourceKind;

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
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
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
    /// Steps taken in the day.
    pub steps: Option<f64>,
}

/// What one health read covered: every day from `from` to `to`, both
/// included, and the figure types the read asked the store for. A covered
/// figure the read does not give on a covered day is one the store no longer
/// holds, so the platform's stored figure of that day is cleared. A type not
/// listed keeps its stored figures, which is how a withdrawn permission leaves
/// the history it granted.
#[derive(Debug, Clone, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiHealthReadCoverage")]
pub struct HealthReadCoverage {
    /// ISO-8601 YYYY-MM-DD
    pub from: String,
    /// ISO-8601 YYYY-MM-DD
    pub to: String,
    /// `hrv`, `restingHr`, `weight`, `sleep` or `steps`.
    pub kinds: Vec<String>,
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

/// The settings row holding the athlete's choice of how form reads.
pub(crate) const FORM_DISPLAY_KEY: &str = "veloq-form-display";

/// Whether the athlete reads form as a share of fitness. The `veloq-form-display`
/// setting answers when it is `percent` or `absolute`; on `auto`, or any other
/// value, the stored intervals.icu profile's flag does, and a library with no
/// profile reads absolute TSB.
pub(crate) fn reads_form_as_percent(conn: &rusqlite::Connection) -> bool {
    match super::settings::setting_from(conn, FORM_DISPLAY_KEY)
        .ok()
        .flatten()
        .as_deref()
    {
        Some("percent") => true,
        Some("absolute") => false,
        _ => super::settings::intervals_profile(conn)
            .and_then(|profile| profile.form_as_percent)
            .unwrap_or(false),
    }
}

/// Today in the athlete's own timezone, which is the day their wellness rows
/// are stamped with.
pub(crate) fn today_iso() -> String {
    chrono::Local::now().date_naive().to_string()
}

/// A day a health platform can have measured: from 1970 to tomorrow, since a
/// reader that files a day under a wrong year would otherwise hold the newest
/// stored date and place its figures far off the chart.
fn is_plausible_day(date: &str) -> bool {
    let Ok(day) = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") else {
        return false;
    };
    let tomorrow = chrono::Local::now().date_naive() + chrono::Duration::days(1);
    day <= tomorrow && day >= chrono::NaiveDate::from_ymd_opt(1970, 1, 1).unwrap_or(day)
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

/// The figures only Garmin serves, read from a stored answer row. `None`
/// when the day's summary holds none of them.
fn garmin_figures(raw: &str) -> Option<crate::FfiGarminFigures> {
    let answer: serde_json::Value = serde_json::from_str(raw).ok()?;
    let summary = answer.get("dailySummary")?;
    let figure = |block: &str, key: &str| finite(summary.get(block)?.get(key)?.as_f64());
    let figures = crate::FfiGarminFigures {
        stress: figure("stress", "avgStressLevel"),
        body_battery: figure("bodyBattery", "highestValue"),
        respiration: figure("respiration", "avgWakingRespirationValue"),
        pulse_ox: figure("pulseOx", "averageSpo2"),
    };
    let any = figures.stress.is_some()
        || figures.body_battery.is_some()
        || figures.respiration.is_some()
        || figures.pulse_ox.is_some();
    any.then_some(figures)
}

impl PersistentEngine {
    /// Store the days intervals.icu served in one transaction, each replacing
    /// what it served of that day before, and resolve them. Idempotent on
    /// `date`. A value another source gave the day stays in that source's row
    /// and shows where intervals.icu gives none.
    pub fn upsert_wellness(&mut self, rows: &[WellnessRow]) -> SqlResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        super::wellness_store::write_intervals_days(&tx, rows)?;
        tx.commit()?;
        // A library that now holds intervals.icu wellness shows none of
        // Veloq's zone times on the rides it serves, as one that holds an
        // intervals.icu activity.
        let rewritten = self.drop_veloq_figures()?;
        for metric in rewritten {
            self.cache_metrics(metric);
        }
        Ok(())
    }

    /// Store the vitals a Garmin key served, each day replacing what Garmin
    /// gave of it before: resting heart rate, HRV, weight, sleep, steps,
    /// VO2max and body fat, and each of Garmin's answers for the day whole.
    /// Garmin names no HRV method. Every other source's
    /// values for the day stay as they are, and the day shows each group from
    /// the first source in the order that holds it. Returns the dates whose shown day changed.
    pub fn store_garmin_vitals(
        &mut self,
        days: &[crate::net::garmin::wellness::GarminDay],
    ) -> SqlResult<Vec<String>> {
        if days.is_empty() {
            return Ok(Vec::new());
        }
        let upstream: Vec<_> = days
            .into_iter()
            .map(|day| super::wellness_store::UpstreamDay {
                date: day.date.clone(),
                hrv: day.hrv,
                hrv_method: None,
                resting_hr: day.resting_hr,
                weight: day.weight_kg,
                // The column is whole seconds.
                sleep_secs: finite(day.sleep_secs).map(|s| s.round() as i64),
                sleep_score: day.sleep_score,
                steps: day.steps,
                vo2max: day.vo2max,
                body_fat: day.body_fat,
                raw: day.answer_text(),
            })
            .collect();
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let changed = super::wellness_store::write_upstream_days(
            &tx,
            crate::persistence::wellness_resolve::Source::GARMIN,
            &upstream,
        )?;
        tx.commit()?;
        Ok(changed)
    }

    /// Store the days a health platform measured, each figure replacing the
    /// platform's stored figure of that day and a figure the platform does not
    /// give leaving the stored one as it is. The HRV's method is stored with the HRV it
    /// describes. What the platform cannot give (load, scores, self-report)
    /// stays empty, and a value another source gave the day shows ahead of
    /// the platform's where that source comes first.
    pub fn upsert_health_platform_wellness(
        &mut self,
        kind: FfiSourceKind,
        days: &[HealthPlatformDay],
    ) -> SqlResult<Vec<String>> {
        self.write_health_platform_read(kind, days, None)
    }

    /// One health read: the days it holds, and what it covered. Within the
    /// coverage, the platform's stored figure of a covered type that the read
    /// does not give is cleared, then the days merge in. The coverage is
    /// honoured with no days, since a read that finds nothing is the store
    /// saying every covered figure is gone.
    pub fn write_health_platform_read(
        &mut self,
        kind: FfiSourceKind,
        days: &[HealthPlatformDay],
        coverage: Option<&HealthReadCoverage>,
    ) -> SqlResult<Vec<String>> {
        use crate::persistence::wellness_resolve::Source;
        let source = match kind {
            FfiSourceKind::HealthConnect => Source::HEALTH_CONNECT,
            FfiSourceKind::AppleHealth => Source::APPLE_HEALTH,
            other => {
                return Err(rusqlite::Error::InvalidParameterName(format!(
                    "{} is no health platform",
                    other.as_str()
                )));
            }
        };
        let coverage = coverage.filter(|c| !c.kinds.is_empty());
        let days: Vec<&HealthPlatformDay> = days
            .iter()
            .filter(|day| is_plausible_day(&day.date))
            .collect();
        if days.is_empty() && coverage.is_none() {
            return Ok(Vec::new());
        }
        let upstream: Vec<_> = days
            .iter()
            .map(|day| super::wellness_store::UpstreamDay {
                date: day.date.clone(),
                hrv: day.hrv,
                hrv_method: known_hrv_method(day.hrv_method.as_deref()).map(str::to_string),
                resting_hr: day.resting_hr,
                weight: day.weight,
                sleep_secs: day.sleep_secs.map(|s| s.0),
                steps: day.steps,
                ..super::wellness_store::UpstreamDay::default()
            })
            .collect();
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let mut changed = match coverage {
            Some(coverage) => {
                super::wellness_store::clear_uncovered(&tx, source, coverage, &upstream)?
            }
            None => Vec::new(),
        };
        changed.extend(super::wellness_store::write_merged_days(
            &tx, source, &upstream,
        )?);
        tx.commit()?;
        changed.sort();
        changed.dedup();
        Ok(changed)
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

/// The least span a fitness or fatigue plot draws, in CTL points: a steady
/// month then stays in the middle of the plot rather than filling it.
pub(crate) const LOAD_PLOT_SPAN: i32 = 10;

/// The least span an HRV plot draws, in milliseconds, which moves more day to
/// day than training load does.
pub(crate) const HRV_PLOT_SPAN: i32 = 20;

/// The limits a plot of `values` draws between: the lowest and highest value
/// rounded outward to whole numbers, widened to `min_span` when they are
/// closer, the odd spare point on top, never below zero, with a midpoint only
/// where it is whole. `None` with no finite value.
pub(crate) fn plot_scale(values: &[f64], min_span: i32) -> Option<crate::FfiPlotScale> {
    let finite = values.iter().copied().filter(|v| v.is_finite());
    let (min, max) = finite.fold(None, |range: Option<(f64, f64)>, v| match range {
        None => Some((v, v)),
        Some((lo, hi)) => Some((lo.min(v), hi.max(v))),
    })?;
    let (mut low, mut high) = (min.floor() as i32, max.ceil() as i32);
    let spare = min_span - (high - low);
    if spare > 0 {
        low -= spare / 2;
        high += spare - spare / 2;
    }
    // Widening never takes a measure below zero, unless a value already is.
    let floor = (min.floor() as i32).min(0);
    if low < floor {
        high += floor - low;
        low = floor;
    }
    let mid = ((low + high) % 2 == 0).then_some((low + high) / 2);
    Some(crate::FfiPlotScale { low, high, mid })
}

/// A load to one decimal, the precision its plot is drawn at.
fn one_decimal(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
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
pub(crate) fn date_epoch(date: &str) -> f64 {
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
        let older_mean = crate::stats::signal::mean(older)?;
        let change = crate::stats::trend::mean_shift(older, newer)?;
        let floor = (HRV_TREND_FLOOR * older_mean).max(HRV_WORTHWHILE_SPREADS * change.spread);
        Some(crate::stats::trend::classify_estimate(&change, floor))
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

    use super::{
        HRV_PLOT_SPAN, LOAD_PLOT_SPAN, WellnessRow, finite, forward_fill, forward_fill_round,
        iso_days_after, iso_days_before, one_decimal, plot_scale, read_days, rise_days,
        series_delta, sport_load,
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

    /// The connector kind a `*_from` column names.
    fn kind_of(word: Option<String>) -> Option<crate::persistence::library_sources::FfiSourceKind> {
        crate::persistence::wellness_resolve::Source::kind_of_word(word.as_deref())
    }

    /// Stored wellness days over an inclusive date window, oldest first, with
    /// the per-sport loads lifted out of each stored body.
    pub(crate) fn wellness_days(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<Vec<crate::FfiWellnessDay>> {
        let mut stmt = conn.prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight,
                    sleep_secs, sleep_score, soreness, fatigue, stress,
                    mood, motivation, raw, source,
                    load_from, hrv_from, resting_hr_from, weight_from,
                    sleep_from, body_fat_from, hrv_method,
                    steps, steps_from, vo2max, vo2max_from, body_fat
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
                load_source: kind_of(r.get(16)?),
                hrv_source: kind_of(r.get(17)?),
                resting_hr_source: kind_of(r.get(18)?),
                weight_source: kind_of(r.get(19)?),
                sleep_source: kind_of(r.get(20)?),
                body_source: kind_of(r.get(21)?),
                hrv_method: r.get(22)?,
                load_computed: r.get::<_, Option<String>>(16)?.as_deref()
                    == Some(crate::persistence::wellness_resolve::Source::Veloq.as_str()),
                steps: finite(r.get(23)?),
                steps_source: kind_of(r.get(24)?),
                vo2max: finite(r.get(25)?),
                vo2max_source: kind_of(r.get(26)?),
                body_fat: finite(r.get(27)?),
                garmin: None,
            })
        })?;
        let mut days = rows.collect::<SqlResult<Vec<_>>>()?;
        attach_garmin_figures(conn, oldest, newest, &mut days)?;
        Ok(days)
    }

    /// Garmin's own figures onto each day Garmin's row holds them for, when
    /// Garmin is among the connectors the athlete's order takes wellness from.
    fn attach_garmin_figures(
        conn: &Connection,
        oldest: &str,
        newest: &str,
        days: &mut [crate::FfiWellnessDay],
    ) -> SqlResult<()> {
        use crate::persistence::wellness_resolve::{Group, Source};
        let order = crate::persistence::wellness_order::resolver_order(conn)?;
        if !order.of(Group::Hrv).contains(&Source::GARMIN) {
            return Ok(());
        }
        let mut stmt = conn.prepare(
            "SELECT date, raw FROM wellness_upstream
             WHERE source = ?1 AND raw IS NOT NULL AND date >= ?2 AND date <= ?3",
        )?;
        let held = stmt
            .query_map(params![Source::GARMIN.as_str(), oldest, newest], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?
            .collect::<SqlResult<std::collections::HashMap<_, _>>>()?;
        for day in days {
            day.garmin = held
                .get(&day.date)
                .and_then(|raw| super::garmin_figures(raw));
        }
        Ok(())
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
        let window: Vec<WellnessRow> = stored_window_to(conn, days, today)?;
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
        let (sources, method) = hrv_origin(conn, &readings)?;
        Ok(Some(crate::FfiHrvTrend {
            sources,
            method,
            label: label.to_string(),
            reason: reason.to_string(),
            avg,
            latest,
            data_points: values.len() as u32,
            signal_delta: crate::stats::signal::signal_delta(latest, avg, &values),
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

    /// The sources and the method of the readings a trend used, read from the
    /// day each reading was resolved from, so a ranking never names a source
    /// that gave none of them.
    fn hrv_origin(
        conn: &Connection,
        readings: &[(&str, f64)],
    ) -> SqlResult<(
        Vec<crate::persistence::library_sources::FfiSourceKind>,
        Option<String>,
    )> {
        let mut stmt = conn.prepare("SELECT hrv_from, hrv_method FROM wellness WHERE date = ?")?;
        let mut sources = Vec::new();
        let mut method = None;
        for (date, _) in readings {
            let row = stmt.query_row([date], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                ))
            });
            let row = rusqlite::OptionalExtension::optional(row)?;
            let Some((from, day_method)) = row else {
                continue;
            };
            if let Some(kind) = kind_of(from)
                && !sources.contains(&kind)
            {
                sources.push(kind);
            }
            method = method.or(day_method);
        }
        sources.sort_by_key(|kind| kind.as_str());
        Ok((sources, method))
    }

    /// The summary card's five numbers and five glyphs.
    ///
    /// Each metric is read off its own newest served day, the newest row
    /// carrying it, and takes its baseline from inside a window of one lookback
    /// before that day: weight moves too little day to day to read, so it
    /// looks back a week, and the rest look back a day. A metric with no row
    /// in its window gets no arrow, which is not the same as a flat move, and
    /// neither does one with fewer than
    /// [`crate::stats::claim::MIN_PRIOR_READINGS`] earlier readings in its
    /// evidence window: a week before the day, a fortnight for weight.
    pub(crate) fn summary(conn: &Connection) -> crate::FfiWellnessSummary {
        let as_percent = super::reads_form_as_percent(conn);
        let w = widget_summary(conn);
        let (fitness, fitness_previous) = (w.fitness, w.fitness_previous);
        let (form, form_previous) = (w.form, w.form_previous);
        let mut summary: crate::FfiWellnessSummary = w.into();
        summary.form_zone =
            form.and_then(|f| form_zone(f, fitness, as_percent).map(str::to_string));
        summary.hrv_source = latest_hrv_source(conn);
        summary.form_text = form.and_then(|f| form_text(f, fitness, as_percent));
        summary.form_previous_text =
            form_previous.and_then(|f| form_text(f, fitness_previous, as_percent));
        summary
    }

    /// The source of the newest stored HRV reading, as the card's hero names it.
    fn latest_hrv_source(
        conn: &Connection,
    ) -> Option<crate::persistence::library_sources::FfiSourceKind> {
        let word: Option<String> = conn
            .query_row(
                "SELECT hrv_from FROM wellness WHERE hrv IS NOT NULL
                 ORDER BY date DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .ok()
            .flatten();
        kind_of(word)
    }

    /// Wellness values with the baselines used by native widget composition.
    pub(crate) fn widget_summary(conn: &Connection) -> crate::WidgetWellnessSummary {
        let (rows, methods) = newest_first(conn);
        let Some(latest) = rows.first() else {
            return crate::WidgetWellnessSummary::default();
        };

        // Each vital is read off the last day a source served it, so a day
        // a sync wrote with its loads and no vitals does not blank the card.
        let hrv_day = served_day(&rows, |r| r.hrv).filter(|d| fresh(&latest.date, &d.date));
        // An HRV compares only with earlier days of its own method, and the
        // newest reading is shown whatever the method most days carry.
        let hrv_rows = same_hrv_method(&rows, &methods, hrv_day);
        let rhr_day = served_day(&rows, |r| r.resting_hr).filter(|d| fresh(&latest.date, &d.date));
        let weight_day = served_day(&rows, |r| r.weight).filter(|d| fresh(&latest.date, &d.date));

        // One row answers for both loads: the newest day holding both, the
        // reading the sparkline's end names too. Form is a
        // difference, so mixing two days into it would compare a number
        // against one that never existed, and a newest day holding only a
        // resting heart rate must not blank the card.
        let reading = rows.iter().find(|r| r.ctl.is_some() && r.atl.is_some());
        let load_date = reading.map_or(latest.date.as_str(), |r| r.date.as_str());
        let fitness = reading.and_then(|r| r.ctl).map(f64::round);
        let fatigue = reading.and_then(|r| r.atl).map(f64::round);

        let form = fitness.zip(fatigue).map(|(c, a)| c - a);

        let load_baseline = reading.and_then(|r| {
            baseline_on_or_before(&rows, &r.date, DAY, |b| b.ctl.zip(b.atl).map(|(c, _)| c))
        });
        let prev_fitness = load_baseline.and_then(|r| r.ctl).map(f64::round);
        let prev_fatigue = load_baseline.and_then(|r| r.atl).map(f64::round);
        let prev_form = prev_fitness.zip(prev_fatigue).map(|(c, a)| c - a);

        let hrv_baseline =
            hrv_day.and_then(|d| baseline_on_or_before(&hrv_rows, &d.date, DAY, |r| r.hrv));
        let rhr_baseline =
            rhr_day.and_then(|d| baseline_on_or_before(&rows, &d.date, DAY, |r| r.resting_hr));
        let weight_baseline =
            weight_day.and_then(|d| baseline_on_or_before(&rows, &d.date, WEEK, |r| r.weight));
        let prev_hrv = hrv_baseline.and_then(|r| r.hrv);
        let prev_rhr = rhr_baseline.and_then(|r| r.resting_hr);
        let prev_weight = weight_baseline.and_then(|r| r.weight);
        // The day a baseline was read, so a surface can say what an arrow
        // compares against rather than leave "the day before" implied.
        let read_on = |row: Option<&WellnessRow>| row.map(|r| super::date_epoch(&r.date));

        let both_loads = |r: &WellnessRow| r.ctl.zip(r.atl).map(|(c, _)| c);
        let fitness_basis = fitness.and(basis(&rows, load_date, DAY, |r| r.ctl));
        let fatigue_basis = fatigue.and(basis(&rows, load_date, DAY, |r| r.atl));
        let form_basis = form.and(basis(&rows, load_date, DAY, both_loads));
        let hrv_basis = hrv_day.and_then(|d| basis(&hrv_rows, &d.date, DAY, |r| r.hrv));
        let rhr_basis = rhr_day.and_then(|d| basis(&rows, &d.date, DAY, |r| r.resting_hr));
        let weight_basis = weight_day.and_then(|d| basis(&rows, &d.date, WEEK, |r| r.weight));

        let hrv = hrv_day.and_then(|r| r.hrv);
        let rhr = rhr_day.and_then(|r| r.resting_hr);
        let weight = weight_day.and_then(|r| r.weight);

        crate::WidgetWellnessSummary {
            fitness,
            fitness_trend: judged("fitness", fitness, prev_fitness, fitness_basis.as_ref()),
            form,
            form_trend: judged("form", form, prev_form, form_basis.as_ref()),
            hrv,
            hrv_trend: judged("hrv", hrv, prev_hrv, hrv_basis.as_ref()),
            rhr,
            rhr_trend: judged("rhr", rhr, prev_rhr, rhr_basis.as_ref()),
            weight,
            weight_trend: judged("weight", weight, prev_weight, weight_basis.as_ref()),
            fatigue,
            fitness_previous: prev_fitness,
            fatigue_previous: prev_fatigue,
            form_previous: prev_form,
            hrv_previous: prev_hrv,
            rhr_previous: prev_rhr,
            weight_previous: prev_weight,
            load_previous_date: read_on(load_baseline),
            hrv_date: read_on(hrv_day),
            rhr_date: read_on(rhr_day),
            weight_date: read_on(weight_day),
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
            baseline: crate::stats::claim::EARLIER_READING.to_string(),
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
        if !crate::stats::claim::holds(basis) {
            return None;
        }
        crate::stats::trend_table::glyph(name, current, baseline)
    }

    /// Every stored row, newest first, which is the order the baselines walk,
    /// with the HRV method of each parallel to it.
    fn newest_first(conn: &Connection) -> (Vec<WellnessRow>, Vec<Option<String>>) {
        let Ok(mut stmt) = conn.prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight, hrv_method
             FROM wellness ORDER BY date DESC",
        ) else {
            return (Vec::new(), Vec::new());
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
            Ok((row, r.get::<_, Option<String>>(7)?))
        });
        rows.map(|iter| iter.flatten().unzip()).unwrap_or_default()
    }

    /// The rows with every HRV not measured by `day`'s method blanked, which
    /// is the set a baseline and its population are counted over. A day of no
    /// method is a method of its own, as in [`super::keep_main_hrv_method`].
    fn same_hrv_method(
        rows: &[WellnessRow],
        methods: &[Option<String>],
        day: Option<&WellnessRow>,
    ) -> Vec<WellnessRow> {
        let Some(day) = day else {
            return Vec::new();
        };
        let Some(at) = rows.iter().position(|r| r.date == day.date) else {
            return Vec::new();
        };
        let wanted = &methods[at];
        rows.iter()
            .zip(methods)
            .map(|(row, method)| {
                let mut row = row.clone();
                if method != wanted {
                    row.hrv = None;
                }
                row
            })
            .collect()
    }

    /// How many days behind the newest stored day a vital may be read from. A
    /// reading older than that is not shown as the card's current figure.
    const MAX_VITAL_AGE_DAYS: i64 = 3;

    /// Whether `day` is within [`MAX_VITAL_AGE_DAYS`] of the `newest` stored day.
    fn fresh(newest: &str, day: &str) -> bool {
        shift_days(newest, MAX_VITAL_AGE_DAYS).is_some_and(|oldest| day >= oldest.as_str())
    }

    /// The newest row carrying `field`: the last day a source served it, which
    /// is the day its value, baseline and arrow are read from.
    fn served_day<'a>(
        rows: &'a [WellnessRow],
        field: impl Fn(&WellnessRow) -> Option<f64>,
    ) -> Option<&'a WellnessRow> {
        rows.iter().find(|r| field(r).is_some())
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
    /// the row holds. A day only another source or Veloq holds is not one, and
    /// neither is a day a replaced account served.
    pub(crate) fn dates_between(
        conn: &Connection,
        oldest: &str,
        newest: &str,
    ) -> SqlResult<Vec<String>> {
        let mut stmt = conn.prepare(
            "SELECT date FROM wellness_intervals
                  WHERE date BETWEEN ?1 AND ?2 AND departed_at IS NULL
                  ORDER BY date",
        )?;
        let rows = stmt.query_map(params![oldest, newest], |row| row.get(0))?;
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
                    crate::net::sync::WELLNESS_ANSWERED_KEY,
                )
                .ok()
                .flatten();
                let owner = crate::persistence::ride_sources::account_for(
                    conn,
                    crate::persistence::source_kind::SourceKind::Intervals,
                )
                .unwrap_or_default();
                if answered.is_some_and(|run| {
                    crate::net::sync::answered_wellness_covers(&run, &owner, oldest, newest)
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

    /// The newest day holding an HRV reading, or `None` when HRV was never
    /// stored. A day a sync wrote with no HRV is not a day HRV was served.
    pub(crate) fn latest_hrv_date(conn: &Connection) -> SqlResult<Option<String>> {
        conn.query_row(
            "SELECT MAX(date) FROM wellness WHERE hrv IS NOT NULL",
            [],
            |r| r.get(0),
        )
    }

    /// The newest day HRV was served when the `days`-long window ending on
    /// `today` holds no HRV reading, which is the window going stale rather
    /// than the athlete not recording. `None` when the window holds one, and
    /// when HRV was never stored, so neither is dated as a gap.
    pub(crate) fn hrv_withheld_since_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Option<String>> {
        let oldest = iso_days_before(today, days.saturating_sub(1));
        Ok(latest_hrv_date(conn)?.filter(|newest| *newest < oldest))
    }

    /// The rows inside a `days`-long window ending on `today`.
    pub(crate) fn window_to(
        conn: &Connection,
        days: u32,
        today: &str,
    ) -> SqlResult<Vec<WellnessRow>> {
        stored_window_to(conn, days, today)
    }

    /// The rows inside a `days`-long window ending on `today` as stored.
    fn stored_window_to(conn: &Connection, days: u32, today: &str) -> SqlResult<Vec<WellnessRow>> {
        let oldest = iso_days_before(today, days.saturating_sub(1));
        let mut stmt = conn.prepare(
            "SELECT date, ctl, atl, ramp_rate, hrv, resting_hr, weight,
                    sleep_secs, sleep_score, soreness, fatigue, stress,
                    mood, motivation, raw, hrv_method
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
            Ok((row, r.get::<_, Option<String>>(15)?))
        })?;
        let (mut rows, methods): (Vec<_>, Vec<_>) =
            rows.collect::<SqlResult<Vec<_>>>()?.into_iter().unzip();
        super::keep_main_hrv_method(&mut rows, &methods, |r| &mut r.hrv);
        Ok(rows)
    }

    /// The window with a row for every calendar day it spans, starting at the
    /// athlete's first row inside it. A day with no ramp rate of its own
    /// carries the last one stored before it, the figure the server stood at.
    /// Fitness and fatigue move as a pair: a day carries the loads of the last
    /// day at or before it that held both, so the line ends on the figures the
    /// reading names and a day holding one load never mixes two days into
    /// form.
    fn daily_window(conn: &Connection, days: u32, today: &str) -> SqlResult<Vec<WellnessRow>> {
        let rows = stored_window_to(conn, days, today)?;
        let Some(first) = rows.first().map(|r| r.date.clone()) else {
            return Ok(Vec::new());
        };
        let mut by_date: std::collections::HashMap<String, WellnessRow> =
            rows.into_iter().map(|r| (r.date.clone(), r)).collect();

        let mut out = Vec::new();
        let (mut loads, mut ramp_rate) = (None::<(f64, f64)>, None);
        let mut date = first;
        while date.as_str() <= today {
            let next = iso_days_after(&date, 1);
            let mut filled = by_date.remove(&date).unwrap_or_else(|| WellnessRow {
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
            });
            loads = filled.ctl.zip(filled.atl).or(loads);
            ramp_rate = filled.ramp_rate.or(ramp_rate);
            filled.ctl = loads.map(|(c, _)| c);
            filled.atl = loads.map(|(_, a)| a);
            filled.ramp_rate = ramp_rate;
            out.push(filled);
            if next == date {
                break;
            }
            date = next;
        }
        Ok(out)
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
        let fitness_line: Vec<f64> = ctl.iter().copied().map(one_decimal).collect();
        let fatigue_line: Vec<f64> = atl.iter().copied().map(one_decimal).collect();
        let hrv_values: Vec<f64> = hrv.iter().map(|v| f64::from(*v)).collect();
        Ok(Some(crate::FfiWellnessSparklines {
            fitness_delta: series_delta(&fitness),
            fitness_rise_days,
            fitness_scale: plot_scale(&fitness_line, LOAD_PLOT_SPAN),
            fatigue_scale: plot_scale(&fatigue_line, LOAD_PLOT_SPAN),
            hrv_scale: plot_scale(&hrv_values, HRV_PLOT_SPAN),
            fitness_line,
            fatigue_line,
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

    /// Scenario: a plot scaled to its two extremes makes a steady month look
    /// like a cliff, and one scaled to the athlete's whole range flattens a
    /// real move.
    ///
    /// Expected behaviour: the limits are the extremes rounded outward,
    /// widened to the least span with the odd spare point on top, never below
    /// zero, with a midpoint only where it is whole.
    #[test]
    fn a_plot_scale_rounds_out_widens_to_its_span_and_stays_above_zero() {
        let scale = |values: &[f64], span| plot_scale(values, span).map(|s| (s.low, s.high, s.mid));
        // (label, values, least span, expected low, high and midpoint)
        type Limits = Option<(i32, i32, Option<i32>)>;
        let cases: [(&str, &[f64], i32, Limits); 7] = [
            (
                "a_steady_month_widens_both_ways",
                &[61.4, 62.9],
                10,
                Some((57, 67, Some(62))),
            ),
            (
                "a_wide_range_keeps_its_extremes",
                &[17.0, 61.0],
                10,
                Some((17, 61, Some(39))),
            ),
            (
                "a_low_range_stops_at_zero",
                &[2.0, 5.0],
                10,
                Some((0, 10, Some(5))),
            ),
            (
                "the_odd_spare_point_goes_on_top",
                &[30.0, 33.0],
                10,
                Some((27, 37, Some(32))),
            ),
            (
                "an_odd_span_has_no_midpoint",
                &[17.0, 60.0],
                10,
                Some((17, 60, None)),
            ),
            (
                "hrv_takes_its_own_span",
                &[52.0, 58.0],
                20,
                Some((45, 65, Some(55))),
            ),
            ("no_values_have_no_scale", &[], 10, None),
        ];
        for (label, values, span, expected) in cases {
            assert_eq!(scale(values, span), expected, "{label}");
        }
        assert_eq!(
            scale(&[f64::NAN, 40.0, f64::INFINITY], 10),
            Some((35, 45, Some(40))),
            "a value that is no number is left out"
        );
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
                rusqlite::params![date],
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
                crate::net::sync::WELLNESS_ANSWERED_KEY,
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

    /// Scenario: intervals.icu answered a run of wellness days for one
    /// account, and the athlete then connected another.
    ///
    /// Expected behaviour: a window the first account's run reaches is not
    /// asked of the connected one, so it reads never pulled rather than empty.
    #[test]
    fn a_run_answered_for_another_account_does_not_make_a_window_empty() {
        use crate::persistence::library_sources::{FfiSourceKind, FfiSourceScheme, add};
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let path = dir.path().join("wellness_coverage_owner.db");
        let engine = PersistentEngine::new(path.to_str().expect("utf-8")).expect("engine");
        stored_day(&engine, "2026-04-01");
        engine
            .set_setting(
                crate::net::sync::WELLNESS_ANSWERED_KEY,
                "i1|2025-12-01|2026-04-01",
            )
            .expect("answered run");
        add(
            &engine.db,
            FfiSourceKind::Intervals,
            Some(FfiSourceScheme::Oauth),
            Some("i2"),
            100,
        )
        .expect("connect the second account");

        assert_eq!(
            pooled::coverage(&engine.db, "2026-01-01", "2026-02-27"),
            crate::RangeCoverage::NotFetched
        );

        engine
            .set_setting(
                crate::net::sync::WELLNESS_ANSWERED_KEY,
                "i2|2025-12-01|2026-04-01",
            )
            .expect("answered run");
        assert_eq!(
            pooled::coverage(&engine.db, "2026-01-01", "2026-02-27"),
            crate::RangeCoverage::Empty
        );

        crate::persistence::read_cache::close();
    }
}
