//! The wellness days a lost library would not get back.
//!
//! A day a source holds can be read from that source again only as far as the
//! source reaches (`REFILL_DAYS`), and only while the source is connected and
//! this platform reads it. A day older than that, or from a source that gives
//! nothing back, exists only in this library until a wellness backup holds it.

use chrono::{Duration, NaiveDate};
use rusqlite::Connection;

use super::source_kind::Origin;
use super::wellness_resolve::REFILL_DAYS;
use crate::FfiWellnessUnprotected;
use crate::persistence::library::sources::is_enabled;

/// Per source, the count and oldest date of upstream days that source could
/// not give back as of `today`. A source with none is left out. `ios` picks
/// the health store this platform reads.
pub(crate) fn wellness_unprotected(
    conn: &Connection,
    today: NaiveDate,
    ios: bool,
) -> rusqlite::Result<Vec<FfiWellnessUnprotected>> {
    let mut found = Vec::new();
    for (source, reach) in REFILL_DAYS {
        // A source that gives nothing back loses every day it holds.
        let reach = if gives_back(conn, *source, ios)? {
            *reach
        } else {
            Some(0)
        };
        // A source with no limit loses nothing; a reach of zero loses every day.
        let cutoff = match reach {
            None => continue,
            Some(0) => "9999-12-31".to_string(),
            Some(days) => (today - Duration::days(days)).to_string(),
        };
        let (days, oldest): (i64, Option<String>) = conn.query_row(
            "SELECT COUNT(*), MIN(date) FROM wellness_upstream
             WHERE source = ?1 AND date < ?2
               AND coalesce(hrv, resting_hr, weight, sleep_secs, sleep_score, steps, vo2max, body_fat)
                   IS NOT NULL",
            rusqlite::params![source.as_str(), cutoff],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if let Some(oldest_date) = oldest.filter(|_| days > 0) {
            found.push(FfiWellnessUnprotected {
                source: source.as_str().to_string(),
                days: u32::try_from(days).unwrap_or(u32::MAX),
                oldest_date,
            });
        }
    }
    Ok(found)
}

/// Whether the days `source` holds can come back from it: the source is
/// connected, and this platform reads it. Veloq's own figures never do.
fn gives_back(conn: &Connection, source: Origin, ios: bool) -> rusqlite::Result<bool> {
    let Origin::Source(kind) = source else {
        return Ok(false);
    };
    Ok(kind.read_on(ios) && is_enabled(conn, kind)?)
}

#[cfg(test)]
#[path = "tests/wellness_unprotected.rs"]
mod tests;
