//! Period stats, daily loads, and the FTP, pace and fitness trends, with the
//! fitness step each activity caused.

use rusqlite::{Connection, Result as SqlResult, params};

use super::super::{day_offset, epoch_seconds, trend_days, utc_day};

/// How far back the FTP comparison reaches. A daily series moves by a watt
/// or two a week, so yesterday is noise and a month is a change the
/// athlete would recognise.
const FTP_LOOKBACK_DAYS: i64 = 30;

/// How far back the pace trend will reach for something to compare against.
///
/// The same shape as `FTP_LOOKBACK_DAYS` and the same reason: without it
/// the card compares the newest snapshot with whichever of the last twenty
/// differs, at any age, and calls that a move. Wider than the FTP one
/// because a pace snapshot is written when the sync runs or the screen is
/// opened rather than daily, so thirty days can hold very few.
pub(super) const PACE_LOOKBACK_DAYS: i64 = 90;

/// Seconds in a day. `pace_history` is keyed by a unix timestamp rather
/// than the `YYYY-MM-DD` the wellness tables use, so the lookback is
/// arithmetic rather than a date shift.
pub(super) const SECONDS_PER_DAY: i64 = 86_400;

/// The window the sync writes, and so the only one the trend compares.
///
/// The pace curve screen writes whatever range it is showing. Those rows
/// are kept, because they are a real reading of a real range, and they are
/// not compared with these.
pub(crate) const SYNC_PACE_WINDOW_DAYS: i64 = 42;

/// The smallest change in critical speed, in metres per second, that is a
/// move: about a second off the kilometre. Under it the figure reads flat.
pub(crate) const PACE_STEP_MPS: f64 = 0.02;

/// Aggregated stats for a date range: count, total duration, distance, TSS.
/// Zero on a failed read as well as on a quiet window.
pub fn period_stats(conn: &Connection, start_ts: i64, end_ts: i64) -> crate::FfiPeriodStats {
    try_period_stats(conn, start_ts, end_ts).unwrap_or(crate::FfiPeriodStats {
        count: 0,
        total_duration: 0.0,
        total_distance: 0.0,
        total_tss: 0.0,
        loadless_count: 0,
    })
}

/// A date range's totals over the sport families chosen, every sport when none
/// is. A sport belongs to the family `FfiSportFamily::of` names for it.
pub(crate) fn try_period_stats_in(
    conn: &Connection,
    start_ts: i64,
    end_ts: i64,
    families: &[crate::FfiSportFamily],
) -> SqlResult<crate::FfiPeriodStats> {
    if families.is_empty() {
        return try_period_stats(conn, start_ts, end_ts);
    }
    let mut stmt = conn.prepare(
        "SELECT sport_type, COUNT(*), COALESCE(SUM(moving_time), 0),
                COALESCE(SUM(distance), 0), COALESCE(SUM(training_load), 0),
                COALESCE(SUM(training_load IS NULL), 0)
         FROM activity_metrics WHERE date BETWEEN ?1 AND ?2 GROUP BY sport_type",
    )?;
    let mut total = crate::FfiPeriodStats::default();
    let rows = stmt.query_map(params![start_ts, end_ts], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, i64>(1)? as u32,
            row.get::<_, f64>(2)?,
            row.get::<_, f64>(3)?,
            row.get::<_, f64>(4)?,
            row.get::<_, i64>(5)? as u32,
        ))
    })?;
    for row in rows {
        let (sport, count, duration, distance, tss, loadless) = row?;
        if !families.contains(&crate::FfiSportFamily::of(&sport)) {
            continue;
        }
        total.count += count;
        total.total_duration += duration;
        total.total_distance += distance;
        total.total_tss += tss;
        total.loadless_count += loadless;
    }
    Ok(total)
}

/// The totals of `[start_ts, end_ts)`, for windows that tile a span.
///
/// `activity_metrics.date` is whole seconds and one window's end is the
/// next one's start, so `period_stats`, inclusive at both ends, would count
/// an activity at exactly that second in both.
pub fn window_stats(conn: &Connection, start_ts: i64, end_ts: i64) -> crate::FfiPeriodStats {
    period_stats(conn, start_ts, end_ts - 1)
}

/// A date range's totals, or the error the read failed with.
pub(crate) fn try_period_stats(
    conn: &Connection,
    start_ts: i64,
    end_ts: i64,
) -> SqlResult<crate::FfiPeriodStats> {
    conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(moving_time), 0), COALESCE(SUM(distance), 0),
                COALESCE(SUM(training_load), 0),
                COALESCE(SUM(training_load IS NULL), 0)
         FROM activity_metrics WHERE date BETWEEN ?1 AND ?2",
        params![start_ts, end_ts],
        |row| {
            Ok(crate::FfiPeriodStats {
                count: row.get::<_, i64>(0)? as u32,
                total_duration: row.get(1)?,
                total_distance: row.get(2)?,
                total_tss: row.get(3)?,
                loadless_count: row.get::<_, i64>(4)? as u32,
            })
        },
    )
}

/// Recorded activity load per local calendar day over an inclusive window
/// of wall-clock timestamps, oldest first. Days without activities are
/// absent; `day_load` names such a day `Rest`.
///
/// `activity_metrics.date` holds local wall time, so its date part is the
/// athlete's local day with no timezone arithmetic.
pub fn daily_activity_loads(
    conn: &Connection,
    start_ts: i64,
    end_ts: i64,
) -> Vec<crate::FfiDayLoad> {
    let mut stmt = match conn.prepare(
        "SELECT date(date, 'unixepoch'), training_load FROM activity_metrics
         WHERE date BETWEEN ?1 AND ?2 ORDER BY date",
    ) {
        Ok(stmt) => stmt,
        Err(e) => {
            log::warn!("veloqrs: [daily_load] prepare failed: {e}");
            return Vec::new();
        }
    };
    let rows = match stmt.query_map(params![start_ts, end_ts], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<f64>>(1)?))
    }) {
        Ok(rows) => rows.flatten(),
        Err(e) => {
            log::warn!("veloqrs: [daily_load] row walk failed: {e}");
            return Vec::new();
        }
    };
    let mut days: Vec<(String, Vec<Option<f64>>)> = Vec::new();
    for (date, load) in rows {
        match days.last_mut() {
            Some((last, loads)) if *last == date => loads.push(load),
            _ => days.push((date, vec![load])),
        }
    }
    days.iter()
        .map(|(date, loads)| super::super::day_load(date, loads))
        .collect()
}

/// The cycling eFTP recorded on or before `date`, as `YYYY-MM-DD`.
///
/// The stale-PR card reads this at the record's own date. Days before the
/// athlete's first wellness body, and days whose bodies carry no cycling
/// entry, answer none: a card that cannot say what the fitness was when
/// the record was set has nothing honest to claim.
pub fn cycling_eftp_on_or_before(conn: &Connection, date: &str) -> Option<u16> {
    let mut stmt = conn
        .prepare(
            "SELECT raw FROM wellness
             WHERE raw IS NOT NULL AND date <= ?
             ORDER BY date DESC
             LIMIT 400",
        )
        .ok()?;
    let rows = stmt
        .query_map(params![date], |row| row.get::<_, String>(0))
        .ok()?;
    rows.flatten()
        .find_map(|raw| super::super::cycling_eftp(&raw))
}

/// The critical speed snapshot on or before `at`, epoch seconds, for the
/// sport's family. None when the snapshots start after that date.
pub fn pace_on_or_before(conn: &Connection, sport_type: &str, at: i64) -> Option<f64> {
    // The sync's window and no other, the same condition `pace_trend`
    // takes. The pace curve screen writes a snapshot of whatever range it
    // is showing, and a year curve's critical speed is the athlete's best
    // year where a six-week curve's is recent form: reading whichever row
    // is newest on or before a date otherwise reads two different facts on
    // two consecutive days, and the fall between them is read as the
    // athlete having got slower. A row from before the window column is of
    // an unknown range and is left out, so the card this feeds is quiet
    // until the next sync writes one rather than wrong.
    let query = format!(
        "SELECT critical_speed FROM pace_history
         WHERE sport_type IN ({}) AND date <= ? AND window_days = {}
         ORDER BY date DESC
         LIMIT 1",
        crate::sport::sql_list(&crate::sport::family_of(sport_type)),
        SYNC_PACE_WINDOW_DAYS
    );
    conn.query_row(&query, params![at], |row| row.get::<_, f64>(0))
        .ok()
        .filter(|speed| speed.is_finite() && *speed > 0.0)
}

/// The athlete's fitness in `sport` on the day of `at`, epoch seconds.
///
/// eFTP for a cycling sport, critical speed for a running or swimming one,
/// each the value recorded on or before that day. This is what the
/// stale-PR card measures today's fitness against, so it is read at the
/// record's own date rather than at a fixed window back from now.
pub fn fitness_on(conn: &Connection, sport: &str, at: f64) -> Option<f64> {
    if !at.is_finite() {
        return None;
    }
    let seconds = at as i64;
    if crate::sport::is_cycling(sport) {
        let day = chrono::DateTime::from_timestamp(seconds, 0)?
            .date_naive()
            .format("%Y-%m-%d")
            .to_string();
        return cycling_eftp_on_or_before(conn, &day).map(f64::from);
    }
    if crate::sport::is_running(sport) || crate::sport::is_swimming(sport) {
        return pace_on_or_before(conn, sport, seconds);
    }
    None
}

/// The most points [`fitness_since`] carries. A record can be years old
/// and eFTP is a value a day, so the line is thinned to what a chart a
/// phone wide can draw.
pub(crate) const FITNESS_SINCE_POINTS: usize = 90;

/// The athlete's fitness in `sport` from the day of `since`, epoch
/// seconds, to the newest value, oldest first.
///
/// The first point is the value held on `since`, placed at `since`, so the
/// line starts where the caller's own history does. With nothing recorded
/// by then, the line starts at the first value recorded after. The
/// stale-PR sheet draws it above the section's efforts.
pub fn fitness_since(conn: &Connection, sport: &str, since: f64) -> Vec<crate::FfiSeriesPoint> {
    if !since.is_finite() {
        return Vec::new();
    }
    let first = fitness_on(conn, sport, since);
    let seconds = since as i64;
    let later: Vec<(f64, f64)> = if crate::sport::is_cycling(sport) {
        let Some(day) = chrono::DateTime::from_timestamp(seconds, 0) else {
            return Vec::new();
        };
        let day = day.date_naive().format("%Y-%m-%d").to_string();
        cycling_eftp_after(conn, &day)
    } else {
        pace_after(conn, sport, seconds)
    };
    let mut points: Vec<(f64, f64)> = first
        .map(|value| (value, since))
        .into_iter()
        .chain(later)
        .collect();

    if points.len() > FITNESS_SINCE_POINTS {
        let stride = points.len().div_ceil(FITNESS_SINCE_POINTS);
        let last = points[points.len() - 1];
        points = points.into_iter().step_by(stride).collect();
        // The newest value is the one the card compares, so it is never
        // the one a stride drops.
        if points.last() != Some(&last) {
            points.push(last);
        }
    }
    points
        .into_iter()
        .map(|(value, date)| crate::FfiSeriesPoint {
            value,
            date,
            activity_id: None,
            metric_text: None,
            imperial_text: None,
        })
        .collect()
}

/// Each day's cycling eFTP after `day`, as (watts, epoch seconds), oldest
/// first. SQLite reads the estimate out of the body, so no body is parsed
/// here.
fn cycling_eftp_after(conn: &Connection, day: &str) -> Vec<(f64, f64)> {
    let query = format!(
        "SELECT w.date, json_extract(j.value, '$.eftp') FROM wellness w,
                json_each(w.raw, '$.sportInfo') j
         WHERE w.raw IS NOT NULL AND w.date > ?
           AND json_extract(j.value, '$.type') IN ({})
           AND json_extract(j.value, '$.eftp') > 0
         ORDER BY w.date ASC, j.key ASC",
        crate::sport::sql_list(crate::sport::CYCLING)
    );
    let Ok(mut stmt) = conn.prepare(&query) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map(params![day], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
    }) else {
        return Vec::new();
    };
    let mut out: Vec<(f64, f64)> = Vec::new();
    let mut last_day: Option<String> = None;
    for (date, eftp) in rows.flatten() {
        // The first cycling entry of a day, the one `cycling_eftp` reads.
        if last_day.as_deref() == Some(date.as_str()) || !eftp.is_finite() {
            continue;
        }
        out.push((eftp.round(), epoch_seconds(&date) as f64));
        last_day = Some(date);
    }
    out
}

/// The sync window's critical-speed snapshots after `at`, as (m/s, epoch
/// seconds), oldest first.
fn pace_after(conn: &Connection, sport_type: &str, at: i64) -> Vec<(f64, f64)> {
    let query = format!(
        "SELECT critical_speed, date FROM pace_history
         WHERE sport_type IN ({}) AND date > ? AND window_days = {}
         ORDER BY date ASC",
        crate::sport::sql_list(&crate::sport::family_of(sport_type)),
        SYNC_PACE_WINDOW_DAYS
    );
    let Ok(mut stmt) = conn.prepare(&query) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map(params![at], |row| {
        Ok((row.get::<_, f64>(0)?, row.get::<_, i64>(1)?))
    }) else {
        return Vec::new();
    };
    rows.flatten()
        .filter(|(speed, _)| speed.is_finite() && *speed > 0.0)
        .map(|(speed, date)| (speed, date as f64))
        .collect()
}

pub fn ftp_trend_to(conn: &Connection, today: &str) -> crate::FfiFtpTrend {
    ftp_trend_over(conn, today, FTP_LOOKBACK_DAYS)
}

/// The default FTP comparison with enough history for a longer chart.
pub fn ftp_trend_with_history(
    conn: &Connection,
    today: &str,
    history_days: i64,
) -> crate::FfiFtpTrend {
    ftp_trend_with_windows(conn, today, FTP_LOOKBACK_DAYS, history_days)
}

/// The FTP trend compared across `lookback_days` rather than the default
/// month, with the history carrying the whole window it was read from.
///
/// The card's thumbnail is a strip a few dozen pixels wide and keeps the
/// tail of thirty days. A screen that plots the window asks for it and
/// draws every day of it.
pub fn ftp_trend_over(conn: &Connection, today: &str, lookback_days: i64) -> crate::FfiFtpTrend {
    ftp_trend_with_windows(conn, today, lookback_days, lookback_days)
}

/// The baseline for an Insights eFTP step reaches back no further than this
/// from the newest reading. Older than that is not a month's change.
const INSIGHT_BASELINE_MAX_DAYS: i64 = 112;

/// A step card leaves this many days after the day the reading cleared the
/// card's threshold against its baseline.
const INSIGHT_STEP_LIFE_DAYS: i64 = 28;

/// Watts a reading must move off its baseline to be a step, rising and
/// falling. The Insights card's own thresholds.
const INSIGHT_FTP_RISE_WATTS: i32 = 5;
const INSIGHT_FTP_FALL_WATTS: i32 = 10;

/// [`ftp_trend_to`] for the Insights cards: a baseline 30 to 112 days
/// before the newest reading or none, and the trend dated by the day the
/// reading first cleared the card's threshold against that baseline. A step
/// older than [`INSIGHT_STEP_LIFE_DAYS`] has expired and carries no
/// baseline. The Fitness screen and the threshold history keep
/// [`ftp_trend_to`].
pub fn ftp_trend_for_insights(conn: &Connection, today: &str) -> crate::FfiFtpTrend {
    let mut trend = ftp_trend_to(conn, today);
    let (Some(latest_date), Some(previous_date), Some(previous_ftp), Some(latest_ftp)) = (
        trend.latest_date,
        trend.previous_date,
        trend.previous_ftp,
        trend.latest_ftp,
    ) else {
        return trend;
    };
    let latest_day = utc_day(latest_date);
    let baseline_age = (latest_date - previous_date) / SECONDS_PER_DAY as f64;
    let rising = latest_ftp >= previous_ftp;
    let threshold = if rising {
        INSIGHT_FTP_RISE_WATTS
    } else {
        INSIGHT_FTP_FALL_WATTS
    };
    let step_day = daily_cycling_ftp(conn, today, FTP_LOOKBACK_DAYS)
        .ok()
        .and_then(|rows| {
            rows.into_iter()
                .filter(|(date, _)| epoch_seconds(date) as f64 > previous_date)
                .find(|(_, ftp)| {
                    let moved = i32::from(*ftp) - i32::from(previous_ftp);
                    if rising {
                        moved >= threshold
                    } else {
                        -moved >= threshold
                    }
                })
                .map(|(date, _)| date)
        })
        .unwrap_or(latest_day);
    let expired = crate::calendar_days_between(epoch_seconds(&step_day), epoch_seconds(today))
        > INSIGHT_STEP_LIFE_DAYS as _;
    if baseline_age > INSIGHT_BASELINE_MAX_DAYS as f64 || expired {
        trend.previous_ftp = None;
        trend.previous_date = None;
        trend.delta_watts = None;
        trend.sample_count = 1;
        trend.glyph = crate::stats::trend_table::glyph("ftp", Some(f64::from(latest_ftp)), None);
        trend.previous_source = None;
        trend.previous_computed = false;
    } else {
        trend.latest_date = Some(epoch_seconds(&step_day) as f64);
        (trend.latest_source, trend.latest_computed) = eftp_origin(conn, &step_day);
    }
    trend
}

/// [`pace_trend_through`] for the Insights cards, dated by the first
/// snapshot at the new critical speed, and carrying no baseline once that
/// snapshot is older than [`INSIGHT_STEP_LIFE_DAYS`] before `now`.
pub fn pace_trend_for_insights(
    conn: &Connection,
    sport_type: &str,
    now: i64,
) -> crate::FfiPaceTrend {
    let mut trend = pace_trend_through(conn, sport_type, now);
    let Some(previous_date) = trend.previous_date else {
        return trend;
    };
    let step = trend
        .history
        .iter()
        .map(|point| point.date)
        .find(|date| *date > previous_date)
        .or(trend.latest_date);
    let Some(step) = step else {
        return trend;
    };
    if now as f64 - step > (INSIGHT_STEP_LIFE_DAYS * SECONDS_PER_DAY) as f64 {
        trend.previous_pace = None;
        trend.previous_date = None;
        trend.gain_percent = None;
        trend.delta_seconds = None;
        trend.previous_pace_metric_text = None;
        trend.previous_pace_imperial_text = None;
        trend.previous_pace_metric_parts = None;
        trend.previous_pace_imperial_parts = None;
        trend.glyph = Some("→".to_string());
    } else {
        trend.latest_date = Some(step);
    }
    trend
}

fn ftp_trend_with_windows(
    conn: &Connection,
    today: &str,
    lookback_days: i64,
    history_days: i64,
) -> crate::FfiFtpTrend {
    let changes = eftp_changes(conn);
    let lookback = u32::try_from(lookback_days).unwrap_or(0);
    let default = crate::FfiFtpTrend {
        changes: changes.clone(),
        history: Vec::new(),
        latest_ftp: None,
        latest_date: None,
        previous_ftp: None,
        previous_date: None,
        delta_watts: None,
        glyph: None,
        lookback_days: lookback,
        sample_count: 0,
        history_days: Vec::new(),
        latest_source: None,
        latest_computed: false,
        previous_source: None,
        previous_computed: false,
    };

    // The read stops at the day the longer window reaches back to, so a
    // call parses that window's bodies and not the whole history.
    let rows = match daily_cycling_ftp(conn, today, lookback_days.max(history_days)) {
        Ok(rows) if !rows.is_empty() => rows,
        _ => return default,
    };

    let history_limit = crate::persistence::screens::TREND_HISTORY_POINTS
        .max(u32::try_from(history_days.saturating_add(1)).unwrap_or(u32::MAX));
    let (latest_date, latest_ftp) = rows[rows.len() - 1].clone();
    let cutoff = day_offset(&latest_date, -lookback_days);

    // The newest day at or before the cutoff. Nothing that old means the
    // history is shorter than the window, and one value is not a trend.
    let previous_at = rows
        .iter()
        .rposition(|(date, _)| date.as_str() <= cutoff.as_str());
    let previous = previous_at.map(|at| &rows[at]);

    // Days from the one compared against to the newest, inclusive. With
    // nothing to compare against the trend stands on the single day it
    // holds, which is what the ranker should weigh it as.
    let sample_count = previous_at.map(|at| rows.len() - at).unwrap_or(1) as u32;

    // The chart keeps its history even when the step has a shorter window.
    let history =
        crate::persistence::screens::series_tail(rows.iter(), history_limit, |(date, ftp)| {
            (f64::from(*ftp), epoch_seconds(date) as f64)
        });
    let history_days = history.iter().map(|point| utc_day(point.date)).collect();
    let (latest_source, latest_computed) = eftp_origin(conn, &latest_date);
    let (previous_source, previous_computed) = previous
        .map(|(date, _)| eftp_origin(conn, date))
        .unwrap_or_default();
    crate::FfiFtpTrend {
        latest_source,
        latest_computed,
        previous_source,
        previous_computed,
        changes,
        latest_ftp: Some(latest_ftp),
        latest_date: Some(epoch_seconds(&latest_date) as f64),
        previous_ftp: previous.map(|(_, ftp)| *ftp),
        previous_date: previous.map(|(date, _)| epoch_seconds(date) as f64),
        delta_watts: previous.map(|(_, ftp)| latest_ftp as i32 - *ftp as i32),
        glyph: crate::stats::trend_table::glyph(
            "ftp",
            Some(f64::from(latest_ftp)),
            previous.map(|(_, ftp)| f64::from(*ftp)),
        ),
        lookback_days: lookback,
        sample_count,
        history,
        history_days,
    }
}

/// Where one day's eFTP came from: the connector that served it, or
/// Veloq's own estimate (the flag). A day naming neither gives `(None,
/// false)`.
fn eftp_origin(
    conn: &Connection,
    day: &str,
) -> (
    Option<crate::persistence::library_sources::FfiSourceKind>,
    bool,
) {
    let word: Option<String> = conn
        .query_row(
            "SELECT eftp_from FROM wellness WHERE date = ?",
            [day],
            |r| r.get(0),
        )
        .ok()
        .flatten();
    let computed =
        word.as_deref() == Some(crate::persistence::wellness_resolve::Source::Veloq.as_str());
    (
        crate::persistence::wellness_resolve::Source::kind_of_word(word.as_deref()),
        computed,
    )
}

/// The stored days the trend needs, oldest first.
///
/// Newest first out of SQLite and streamed, so when [`trend_days`] stops at
/// the day it compares against SQLite stops stepping too, rather than
/// fetching every body in a table that grows a year per year of use.
fn daily_cycling_ftp(
    conn: &Connection,
    today: &str,
    lookback_days: i64,
) -> rusqlite::Result<Vec<(String, u16)>> {
    cycling_wellness_rows(conn, today, |rows| trend_days(rows, lookback_days))
}

/// Hands `read` the stored bodies on or before `today`, newest first, that
/// carry a cycling `sportInfo` entry with a positive `eftp`. SQLite filters
/// inside the JSON so a body without one is never fetched or parsed in
/// Rust, and steps a row only when `read` pulls it.
pub(crate) fn cycling_wellness_rows<T>(
    conn: &Connection,
    today: &str,
    read: impl FnOnce(&mut dyn Iterator<Item = (String, String)>) -> T,
) -> rusqlite::Result<T> {
    let query = format!(
        "SELECT date, raw FROM wellness
         WHERE raw IS NOT NULL AND date <= ?
           AND EXISTS (
             SELECT 1 FROM json_each(wellness.raw, '$.sportInfo') j
             WHERE json_extract(j.value, '$.type') IN ({})
               AND json_extract(j.value, '$.eftp') > 0)
         ORDER BY date DESC",
        crate::sport::sql_list(crate::sport::CYCLING)
    );
    let mut stmt = conn.prepare(&query)?;
    let rows = stmt.query_map(params![today], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    Ok(read(&mut rows.flatten()))
}

pub fn pace_trend(conn: &Connection, sport_type: &str) -> crate::FfiPaceTrend {
    pace_trend_through(conn, sport_type, i64::MAX)
}

/// [`pace_trend`] as it stood at `through`, a unix timestamp: snapshots
/// written later are not read.
pub fn pace_trend_through(
    conn: &Connection,
    sport_type: &str,
    through: i64,
) -> crate::FfiPaceTrend {
    let default = crate::FfiPaceTrend {
        history: Vec::new(),
        latest_pace: None,
        latest_date: None,
        previous_pace: None,
        previous_date: None,
        gain_percent: None,
        delta_seconds: None,
        glyph: None,
        sample_count: 0,
        latest_pace_metric_text: None,
        latest_pace_imperial_text: None,
        previous_pace_metric_text: None,
        previous_pace_imperial_text: None,
        latest_pace_metric_parts: None,
        latest_pace_imperial_parts: None,
        previous_pace_metric_parts: None,
        previous_pace_imperial_parts: None,
    };

    // One window only. Two callers write this table with different ranges,
    // and a year curve's critical speed is the athlete's best year where a
    // 42-day curve's is the last six weeks. `window_days IS NULL` is a row
    // upgraded from before the column, of an unknown range, and an unknown
    // range is not the sync's just because most rows were.
    // Bound by date and not by row count: a daily syncer writes a row a
    // day, so a count cap would end the lookback inside a month.
    let family = crate::sport::sql_list(&crate::sport::family_of(sport_type));
    let query = format!(
        "SELECT critical_speed, date FROM pace_history
     WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS} AND date <= {through}
       AND date >= (SELECT MAX(date) FROM pace_history
                    WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS}
                      AND date <= {through}) - {lookback}
     ORDER BY date DESC",
        lookback = PACE_LOOKBACK_DAYS * SECONDS_PER_DAY
    );
    let mut stmt = match conn.prepare(&query) {
        Ok(s) => s,
        Err(_) => return default,
    };

    let rows: Vec<(f64, i64)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .ok()
        .map(|iter| iter.flatten().collect())
        .unwrap_or_default();

    if rows.is_empty() {
        return default;
    }

    let latest_speed = rows[0].0;
    let latest_date = rows[0].1;

    // The first row with a meaningfully different critical speed, >0.02 m/s
    // and about a second off the kilometre, and inside the lookback. The
    // bound is what stops the card reaching back through twenty snapshots
    // of any age and calling the difference a recent improvement, the way
    // `FTP_LOOKBACK_DAYS` bounds the FTP trend.
    let previous = rows
        .iter()
        .find(|(speed, _)| (speed - latest_speed).abs() > PACE_STEP_MPS);

    // The unit the sport is paced in. A swimmer reads seconds off the
    // hundred and a runner seconds off the kilometre, so the trend states
    // the move in the one its readers render.
    let (unit_metres, table_metric) = if crate::sport::is_swimming(sport_type) {
        (100.0, "css")
    } else {
        (1000.0, "thresholdPace")
    };
    let moved = previous.filter(|(speed, _)| *speed > 0.0 && latest_speed > 0.0);
    // Judged as pace, minutes per unit, which is the table's unit and the
    // polarity it was written for: a falling pace is a faster athlete.
    let minutes_per_unit = |speed: f64| unit_metres / speed / 60.0;
    let glyph = match moved {
        Some((speed, _)) => crate::stats::trend_table::glyph(
            table_metric,
            Some(minutes_per_unit(latest_speed)),
            Some(minutes_per_unit(*speed)),
        ),
        None if previous.is_none() => Some("→".to_string()),
        None => None,
    };

    let is_swim = crate::sport::is_swimming(sport_type);
    let text =
        |speed: f64, is_metric: bool| crate::units::format_sport_pace(speed, is_swim, is_metric);
    let parts =
        |speed: f64, is_metric: bool| crate::units::sport_pace_parts(speed, is_swim, is_metric);
    crate::FfiPaceTrend {
        latest_pace_metric_text: Some(text(latest_speed, true)),
        latest_pace_imperial_text: Some(text(latest_speed, false)),
        previous_pace_metric_text: previous.map(|(speed, _)| text(*speed, true)),
        previous_pace_imperial_text: previous.map(|(speed, _)| text(*speed, false)),
        latest_pace_metric_parts: parts(latest_speed, true),
        latest_pace_imperial_parts: parts(latest_speed, false),
        previous_pace_metric_parts: previous.and_then(|(speed, _)| parts(*speed, true)),
        previous_pace_imperial_parts: previous.and_then(|(speed, _)| parts(*speed, false)),
        latest_pace: Some(latest_speed),
        latest_date: Some(latest_date as f64),
        previous_pace: previous.map(|(speed, _)| *speed),
        previous_date: previous.map(|(_, date)| *date as f64),
        gain_percent: moved.map(|(speed, _)| (latest_speed - speed) / speed * 100.0),
        delta_seconds: moved.map(|(speed, _)| unit_metres / speed - unit_metres / latest_speed),
        glyph,
        sample_count: rows.len() as u32,
        // `rows` arrives newest first out of SQLite, so the series is
        // reversed into the oldest-first order every other one carries.
        history: crate::persistence::screens::with_pace_text(
            crate::persistence::screens::series_tail(
                rows.iter().rev(),
                crate::persistence::screens::TREND_HISTORY_POINTS,
                |(speed, date)| (*speed, *date as f64),
            ),
            is_swim,
        ),
    }
}

/// The fitness step one activity caused. For a ride, the eFTP step the
/// engine recorded for it, in watts. For a run or a swim, the critical
/// speed step from the snapshot before to the snapshot that names it, in
/// metres per second. `None` when the activity moved nothing, is unknown,
/// or its step cannot be told from what came between.
pub(crate) fn activity_fitness_step(
    conn: &Connection,
    activity_id: &str,
) -> Option<super::super::ActivityFitnessStep> {
    let sport: String = conn
        .query_row(
            "SELECT sport_type FROM activity_metrics WHERE activity_id = ?",
            [activity_id],
            |row| row.get(0),
        )
        .ok()?;
    if crate::sport::is_cycling(&sport) {
        let (after, delta): (f64, f64) = conn
            .query_row(
                "SELECT eftp, delta FROM eftp_changes WHERE activity_id = ?",
                [activity_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .ok()?;
        return Some(super::super::ActivityFitnessStep {
            before: after - delta,
            after,
            unit: "W".to_string(),
            pace_metric_text: None,
            pace_imperial_text: None,
            seconds_metric: None,
            seconds_imperial: None,
        });
    }
    if crate::sport::is_running(&sport) || crate::sport::is_swimming(&sport) {
        return critical_speed_step(conn, activity_id, &sport);
    }
    None
}

/// The critical speed step the snapshot naming `activity_id` records: from
/// the 42-day snapshot before it to that one.
///
/// The step is the activity's only when nothing else could have moved the
/// figure between the two: the earlier snapshot is inside the curve's
/// window, so no point has aged out of it since, and no other activity of
/// the family is dated after that snapshot's day and before this one's.
fn critical_speed_step(
    conn: &Connection,
    activity_id: &str,
    sport: &str,
) -> Option<super::super::ActivityFitnessStep> {
    let family = crate::sport::sql_list(&crate::sport::family_of(sport));
    let (day, after): (i64, f64) = conn
        .query_row(
            &format!(
                "SELECT date, critical_speed FROM pace_history
                 WHERE activity_id = ?1 AND sport_type IN ({family})
                   AND window_days = {SYNC_PACE_WINDOW_DAYS}
                 ORDER BY date DESC LIMIT 1"
            ),
            [activity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    let (earlier, before): (i64, f64) = conn
        .query_row(
            &format!(
                "SELECT date, critical_speed FROM pace_history
                 WHERE sport_type IN ({family}) AND window_days = {SYNC_PACE_WINDOW_DAYS}
                   AND date < ?1
                 ORDER BY date DESC LIMIT 1"
            ),
            [day],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    if earlier < day - SYNC_PACE_WINDOW_DAYS * SECONDS_PER_DAY {
        return None;
    }
    let others: i64 = conn
        .query_row(
            &format!(
                "SELECT COUNT(*) FROM activity_metrics
                 WHERE sport_type IN ({family}) AND activity_id != ?1
                   AND date >= ?2 AND date < ?3"
            ),
            params![activity_id, earlier + SECONDS_PER_DAY, day],
            |row| row.get(0),
        )
        .ok()?;
    if others != 0 {
        return None;
    }
    let swim = crate::sport::is_swimming(sport);
    let metric = crate::units::pace_step_change(before, after, swim, true);
    let imperial = crate::units::pace_step_change(before, after, swim, false);
    Some(super::super::ActivityFitnessStep {
        before,
        after,
        unit: "m/s".to_string(),
        pace_metric_text: metric.as_ref().map(|(pace, _)| pace.clone()),
        pace_imperial_text: imperial.as_ref().map(|(pace, _)| pace.clone()),
        seconds_metric: metric.map(|(_, seconds)| seconds),
        seconds_imperial: imperial.map(|(_, seconds)| seconds),
    })
}

/// Every activity that moved the accepted eFTP, oldest first. A failed
/// read is empty and logged.
pub(crate) fn eftp_changes(conn: &Connection) -> Vec<crate::FfiEftpChange> {
    let mut stmt = match conn.prepare(
        "SELECT e.activity_id, e.date, e.eftp, e.delta, e.activity_name, m.sport_type
         FROM eftp_changes e
         JOIN activity_metrics m ON m.activity_id = e.activity_id
         ORDER BY e.date ASC, e.activity_id ASC",
    ) {
        Ok(stmt) => stmt,
        Err(e) => {
            log::warn!("veloqrs: [eftp_changes] query failed: {e}");
            return Vec::new();
        }
    };
    let rows = stmt.query_map([], |row| {
        Ok((
            crate::FfiEftpChange {
                activity_id: row.get(0)?,
                date: row.get(1)?,
                eftp: row.get(2)?,
                delta: row.get(3)?,
                activity_name: row.get(4)?,
            },
            row.get::<_, String>(5)?,
        ))
    });
    match rows {
        Ok(rows) => rows
            .flatten()
            .filter_map(|(change, sport)| crate::sport::is_cycling(&sport).then_some(change))
            .collect(),
        Err(e) => {
            log::warn!("veloqrs: [eftp_changes] row walk failed: {e}");
            Vec::new()
        }
    }
}
