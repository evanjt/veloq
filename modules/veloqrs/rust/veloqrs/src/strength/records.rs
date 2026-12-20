//! Whether a strength session set a volume record: its own total, one of its
//! primary muscle groups, or its calendar month's total.
//!
//! Every volume here is the strength screen's: a session's total is the sum of
//! [`set_volume_kg`] over its active sets, and a muscle's is what
//! [`aggregate_strength_sets`] credits it, so a record the push announces is
//! one the screen's own figures show.

use std::collections::HashMap;

use chrono::Datelike;

use crate::fit::FitExerciseSet;
use crate::strength::aggregate::aggregate_strength_sets;
use crate::strength::volume::set_volume_kg;

/// A record has to beat at least this many earlier sessions, or months, of
/// the same comparison.
const MIN_RECORD_BEATEN: usize = 4;

/// What a volume record is a record of.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RecordScope {
    /// The session's total volume.
    Session,
    /// One primary muscle group's volume in the session, by slug.
    Muscle(String),
    /// The calendar month's total volume, crossed by this session.
    Month,
}

/// A volume record one session set.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VolumeRecord {
    pub scope: RecordScope,
    /// Wall-clock seconds of the session that set it.
    pub on: i64,
    /// Wall-clock seconds of the last session that lifted more, `None` when
    /// none ever did. Always `None` for a month record, which is the most of
    /// any month.
    pub since: Option<i64>,
}

/// One strength session's volumes, as the strength screen counts them.
#[derive(Debug, Clone, PartialEq)]
pub struct SessionVolume {
    pub activity_id: String,
    /// Wall-clock seconds of the session's start.
    pub date: i64,
    /// Unit: kilogram.
    pub total_kg: f64,
    /// Each muscle group's volume, by slug. Unit: kilogram.
    pub muscles_kg: HashMap<String, f64>,
}

impl SessionVolume {
    /// A session's volumes out of its active sets.
    pub fn from_sets(activity_id: &str, date: i64, sets: &[FitExerciseSet]) -> SessionVolume {
        let rows: Vec<(String, FitExerciseSet)> = sets
            .iter()
            .map(|set| (activity_id.to_string(), set.clone()))
            .collect();
        SessionVolume {
            activity_id: activity_id.to_string(),
            date,
            total_kg: sets
                .iter()
                .map(|set| set_volume_kg(set.weight_kg, set.repetitions))
                .sum(),
            muscles_kg: aggregate_strength_sets(&rows)
                .muscle_volumes
                .into_iter()
                .map(|muscle| (muscle.slug, muscle.volume_kg))
                .collect(),
        }
    }
}

/// Whether `value` on `date` is a record over `earlier`, oldest first.
///
/// The record runs back to the latest earlier entry that reached `value`, and
/// is `Some(None)` when none did. It holds only when it beats at least
/// [`MIN_RECORD_BEATEN`] entries that had any volume and reaches at least
/// `min_span` seconds back.
fn record_over(
    earlier: &[(i64, f64)],
    value: f64,
    date: i64,
    min_span: i64,
) -> Option<Option<i64>> {
    if !(value.is_finite() && value > 0.0) {
        return None;
    }
    let mut beaten = 0usize;
    let mut reach = None;
    for &(when, other) in earlier.iter().rev() {
        if other >= value {
            let holds = beaten >= MIN_RECORD_BEATEN && date - when >= min_span;
            return holds.then_some(Some(when));
        }
        if other > 0.0 {
            beaten += 1;
            reach = Some(when);
        }
    }
    let holds = beaten >= MIN_RECORD_BEATEN && reach.is_some_and(|first| date - first >= min_span);
    holds.then_some(None)
}

/// The record that reaches further back: one never beaten, then the older
/// since, then the first given.
fn further(a: Option<i64>, b: Option<i64>) -> bool {
    match (a, b) {
        (None, Some(_)) => true,
        (Some(a), Some(b)) => a < b,
        _ => false,
    }
}

fn month_of(date: i64) -> Option<(i32, u32)> {
    let day = chrono::DateTime::from_timestamp(date, 0)?.date_naive();
    Some((day.year(), day.month()))
}

/// The record `session` set over `earlier`, every earlier strength session
/// oldest first, or `None`.
///
/// One finding: the session's total first, then a primary muscle group of the
/// session, `primary` in the order the session lists them, then the month's
/// total. Of several muscle records the one reaching furthest back wins. A
/// record has to reach `min_span` seconds back to be worth announcing.
pub fn volume_record(
    earlier: &[SessionVolume],
    session: &SessionVolume,
    primary: &[String],
    min_span: i64,
) -> Option<VolumeRecord> {
    let totals: Vec<(i64, f64)> = earlier.iter().map(|s| (s.date, s.total_kg)).collect();
    if let Some(since) = record_over(&totals, session.total_kg, session.date, min_span) {
        return Some(VolumeRecord {
            scope: RecordScope::Session,
            on: session.date,
            since,
        });
    }

    let mut best: Option<(String, Option<i64>)> = None;
    for slug in primary {
        let value = session.muscles_kg.get(slug).copied().unwrap_or(0.0);
        let series: Vec<(i64, f64)> = earlier
            .iter()
            .map(|s| (s.date, s.muscles_kg.get(slug).copied().unwrap_or(0.0)))
            .collect();
        let Some(since) = record_over(&series, value, session.date, min_span) else {
            continue;
        };
        if best.as_ref().is_none_or(|(_, held)| further(since, *held)) {
            best = Some((slug.clone(), since));
        }
    }
    if let Some((slug, since)) = best {
        return Some(VolumeRecord {
            scope: RecordScope::Muscle(slug),
            on: session.date,
            since,
        });
    }

    month_record(earlier, session, min_span).then_some(VolumeRecord {
        scope: RecordScope::Month,
        on: session.date,
        since: None,
    })
}

/// Whether this session took its calendar month past every earlier month's
/// total. Only the session that crossed it: one after it in the same month
/// finds the month already ahead.
fn month_record(earlier: &[SessionVolume], session: &SessionVolume, min_span: i64) -> bool {
    let Some(this_month) = month_of(session.date) else {
        return false;
    };
    let mut months: Vec<((i32, u32), i64, f64)> = Vec::new();
    let mut before = 0.0;
    for s in earlier {
        let Some(month) = month_of(s.date) else {
            continue;
        };
        if month == this_month {
            before += s.total_kg;
            continue;
        }
        if month > this_month {
            continue;
        }
        match months.last_mut() {
            Some((held, _, total)) if *held == month => *total += s.total_kg,
            _ => months.push((month, s.date, s.total_kg)),
        }
    }
    let after = before + session.total_kg;
    let most = months
        .iter()
        .map(|(_, _, total)| *total)
        .fold(0.0, f64::max);
    let prior: Vec<(i64, f64)> = months.iter().map(|(_, first, t)| (*first, *t)).collect();
    before <= most && record_over(&prior, after, session.date, min_span) == Some(None)
}

/// The volume record `activity_id` set, read from committed rows.
///
/// `None` for a session with no stored sets, and for one that set none. Only
/// sessions before it count, by start and then id, so a session synced late is
/// judged against what came before it rather than after.
pub fn volume_record_pooled(
    conn: &rusqlite::Connection,
    activity_id: &str,
    primary: &[String],
) -> Option<VolumeRecord> {
    let date: i64 = conn
        .query_row(
            "SELECT date FROM activity_metrics WHERE activity_id = ?",
            [activity_id],
            |row| row.get(0),
        )
        .ok()?;
    let rows = crate::persistence::strength::pooled::exercise_sets_through(conn, date).ok()?;
    let mut sessions: Vec<SessionVolume> = Vec::new();
    let mut start = 0;
    while start < rows.len() {
        let (id, when, _) = &rows[start];
        let end = rows[start..]
            .iter()
            .position(|(other, _, _)| other != id)
            .map_or(rows.len(), |n| start + n);
        let sets: Vec<FitExerciseSet> =
            rows[start..end].iter().map(|(_, _, s)| s.clone()).collect();
        sessions.push(SessionVolume::from_sets(id, *when, &sets));
        start = end;
    }
    let at = sessions.iter().position(|s| s.activity_id == activity_id)?;
    let session = sessions.remove(at);
    let earlier: Vec<SessionVolume> = sessions
        .into_iter()
        .filter(|s| (s.date, s.activity_id.as_str()) < (session.date, activity_id))
        .collect();
    let min_span =
        crate::notifications::preferences::Significance::on(conn).strength_record_span_seconds();
    volume_record(&earlier, &session, primary, min_span)
}
