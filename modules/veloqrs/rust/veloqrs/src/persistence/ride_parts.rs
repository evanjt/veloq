//! Which source gave each part of a ride.
//!
//! One `ride_parts` row for each part a ride holds, stamped in the transaction
//! that writes the part and cleared in the one that deletes it. This module is
//! the only writer. The origin is what the caller of the write says it is:
//! nothing here looks at a ride to guess it, except [`fill_missing`], which
//! names the parts of a ride that came from a backup made before origins were
//! recorded.
//!
//! A ride of the sample library came from no source, so it has no rows.

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::derivation;
use super::origin::{ActivityOrigin, origin_of as key_origin_of};
use super::source_kind::{Origin, SourceKind};

/// One part of a ride a source gives as a whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Part {
    /// The stored points.
    Track,
    /// The sample series: heart rate, power and the rest.
    Series,
    /// The laps or intervals.
    Laps,
    /// The load, intensity and the other scored numbers.
    Figures,
    /// The time in each zone.
    Zones,
    /// The body intervals.icu served for the ride.
    ServerFigures,
    /// The exercise sets.
    Strength,
    /// What a ride's own file says of it: its name, notes, device and the
    /// totals measured from it. Stamped when a join gives it; a ride no join
    /// gave it holds it from the source of its track or series.
    Body,
}

impl Part {
    /// Every part, in declaration order.
    pub const ALL: [Part; 8] = [
        Part::Track,
        Part::Series,
        Part::Laps,
        Part::Figures,
        Part::Zones,
        Part::ServerFigures,
        Part::Strength,
        Part::Body,
    ];

    /// The word the table stores.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Part::Track => "track",
            Part::Series => "series",
            Part::Laps => "laps",
            Part::Figures => "figures",
            Part::Zones => "zones",
            Part::ServerFigures => "server_figures",
            Part::Strength => "strength",
            Part::Body => "body",
        }
    }

    /// The part a stored word names, or `None` for one this build does not know.
    #[must_use]
    pub fn parse(word: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|part| part.as_str() == word)
    }
}

/// One stored row: a part, what gave it, and since when the ride has held it
/// from there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamped {
    pub part: Part,
    pub origin: Origin,
    pub stamped_at: i64,
    /// The version of the derivation that wrote the part; 0 for one written
    /// before versions were recorded.
    pub derivation: i64,
}

/// Record that `origin` gave `part` of the ride `id` at `now`, in place of
/// whatever gave it before, written under the part's current derivation
/// version. The same origin writing the part again leaves the row as it is, so
/// `stamped_at` is when the part was first held from it, unless the version
/// has risen, which updates the version alone.
///
/// # Errors
///
/// Fails when the row cannot be written.
pub fn stamp(conn: &Connection, id: &str, part: Part, origin: Origin, now: i64) -> SqlResult<()> {
    stamp_at(conn, id, part, origin, now, derivation::current(part))
}

/// [`stamp`] under a derivation version the caller names.
///
/// # Errors
///
/// Fails when the row cannot be written.
pub(crate) fn stamp_at(
    conn: &Connection,
    id: &str,
    part: Part,
    origin: Origin,
    now: i64,
    version: i64,
) -> SqlResult<()> {
    if key_origin_of(id) == ActivityOrigin::Demo {
        return Ok(());
    }
    conn.prepare_cached(
        "INSERT INTO ride_parts (activity_id, part, origin, stamped_at, derivation)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(activity_id, part) DO UPDATE SET
            stamped_at = CASE WHEN ride_parts.origin <> excluded.origin
                              THEN excluded.stamped_at ELSE ride_parts.stamped_at END,
            origin = excluded.origin,
            derivation = excluded.derivation
         WHERE ride_parts.origin <> excluded.origin
            OR ride_parts.derivation < excluded.derivation",
    )?
    .execute(params![id, part.as_str(), origin.as_str(), now, version])?;
    Ok(())
}

/// [`stamp`] at the device clock's time, for a write made now.
pub(crate) fn stamp_now(conn: &Connection, id: &str, part: Part, origin: Origin) -> SqlResult<()> {
    stamp(
        conn,
        id,
        part,
        origin,
        crate::clock::Clock::now().now_seconds,
    )
}

/// Put a row back as a backup carried it, version included. A part the ride already holds from a
/// source keeps that row.
///
/// # Errors
///
/// Fails when the row cannot be written.
pub(crate) fn restore(conn: &Connection, id: &str, stamped: &Stamped) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT OR IGNORE INTO ride_parts (activity_id, part, origin, stamped_at, derivation)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![
        id,
        stamped.part.as_str(),
        stamped.origin.as_str(),
        stamped.stamped_at,
        stamped.derivation
    ])?;
    Ok(())
}

/// What gave `part` of the ride `id`, or `None` when the ride holds no such
/// part or is of the sample library.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub fn origin_of(conn: &Connection, id: &str, part: Part) -> SqlResult<Option<Origin>> {
    let word: Option<String> = conn
        .prepare_cached("SELECT origin FROM ride_parts WHERE activity_id = ?1 AND part = ?2")?
        .query_row(params![id, part.as_str()], |row| row.get(0))
        .optional()?;
    Ok(word.as_deref().and_then(Origin::parse))
}

/// Every part the ride `id` holds with what gave it, in [`Part`] order. A word
/// this build does not know is left out.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub fn origins_of(conn: &Connection, id: &str) -> SqlResult<Vec<Stamped>> {
    let mut held = conn
        .prepare_cached(
            "SELECT part, origin, stamped_at, derivation FROM ride_parts WHERE activity_id = ?1",
        )?
        .query_map(params![id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
            ))
        })?
        .filter_map(|row| {
            row.map(|(part, origin, stamped_at, derivation)| {
                Some(Stamped {
                    part: Part::parse(&part)?,
                    origin: Origin::parse(&origin)?,
                    stamped_at,
                    derivation,
                })
            })
            .transpose()
        })
        .collect::<SqlResult<Vec<_>>>()?;
    held.sort_by_key(|stamped| stamped.part);
    Ok(held)
}

/// Each part of the ride `id` a source gave, with that source, in [`Part`]
/// order. A part Veloq worked out, a part the ride holds from no one and the
/// server's body are left out, so a source that supplied nothing is named for
/// nothing.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub fn supplied_by(conn: &Connection, id: &str) -> SqlResult<Vec<(Part, SourceKind)>> {
    Ok(origins_of(conn, id)?
        .into_iter()
        .filter(|stamped| stamped.part != Part::ServerFigures)
        .filter_map(|stamped| match stamped.origin {
            Origin::Source(kind) => Some((stamped.part, kind)),
            Origin::Veloq => None,
        })
        .collect())
}

/// The SQL condition true for a `ride_parts` row owed a re-derivation: written
/// under a version below its part's current one, and not yet looked at under
/// that version. A part of no derivation (the server's body) is never owed.
fn owed_arms() -> String {
    Part::ALL
        .iter()
        .map(|part| {
            let current = derivation::current(*part);
            format!(
                "(part = '{}' AND derivation < {current} AND looked < {current})",
                part.as_str()
            )
        })
        .collect::<Vec<_>>()
        .join(" OR ")
}

/// The ride keys after `after`, in key order and at most `limit` of them,
/// holding any part written under a version below its current one that the
/// re-derive pass has not looked at under that version.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub fn below_current(conn: &Connection, after: &str, limit: usize) -> SqlResult<Vec<String>> {
    conn.prepare(&format!(
        "SELECT DISTINCT activity_id FROM ride_parts
         WHERE activity_id > ?1 AND ({})
         ORDER BY activity_id LIMIT ?2",
        owed_arms()
    ))?
    .query_map(
        params![after, i64::try_from(limit).unwrap_or(i64::MAX)],
        |row| row.get(0),
    )?
    .collect()
}

/// How many parts [`below_current`] would list from the start, one per part
/// of each listed ride.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub fn below_current_count(conn: &Connection) -> SqlResult<i64> {
    conn.query_row(
        &format!("SELECT COUNT(*) FROM ride_parts WHERE {}", owed_arms()),
        [],
        |row| row.get(0),
    )
}

/// How many rides hold an owed part read from a file, Garmin or the phone,
/// whose kept original is not in the library yet and has not been found to
/// be absent upstream. The re-derive pass cannot write those parts until the
/// original arrives, so the original files download is what it waits on.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub fn awaiting_original_count(conn: &Connection) -> SqlResult<i64> {
    use crate::persistence::SourceKind;
    conn.query_row(
        &format!(
            "SELECT COUNT(DISTINCT p.activity_id) FROM ride_parts p
             WHERE p.origin IN (?1, ?2, ?3) AND ({})
               AND NOT EXISTS (SELECT 1 FROM ride_originals o WHERE o.activity_id = p.activity_id)
               AND NOT EXISTS (SELECT 1 FROM original_absent n WHERE n.activity_id = p.activity_id)",
            owed_arms()
        ),
        params![
            SourceKind::Files.as_str(),
            SourceKind::Garmin.as_str(),
            SourceKind::Phone.as_str()
        ],
        |row| row.get(0),
    )
}

/// Record that every part of the ride `id` still below its current version
/// was looked at under that version and left, so the ride is not listed again
/// until a version rises.
///
/// # Errors
///
/// Fails when the rows cannot be written.
pub(crate) fn mark_looked(conn: &Connection, id: &str) -> SqlResult<()> {
    let arms = Part::ALL
        .iter()
        .map(|part| {
            format!(
                "WHEN '{}' THEN {}",
                part.as_str(),
                derivation::current(*part)
            )
        })
        .collect::<Vec<_>>()
        .join(" ");
    conn.prepare_cached(&format!(
        "UPDATE ride_parts SET looked = CASE part {arms} ELSE looked END
         WHERE activity_id = ?1 AND ({})",
        owed_arms()
    ))?
    .execute(params![id])?;
    Ok(())
}

/// Forget that the re-derive pass looked at the ride `id`, so a part still
/// below its current version is listed again: what the pass can write it from
/// has changed.
///
/// # Errors
///
/// Fails when the rows cannot be written.
pub(crate) fn owe_again(conn: &Connection, id: &str) -> SqlResult<()> {
    conn.prepare_cached("UPDATE ride_parts SET looked = 0 WHERE activity_id = ?1 AND looked <> 0")?
        .execute(params![id])?;
    Ok(())
}

/// Whether `part` of the ride `id` was written under a version below its
/// current one. False for a part the ride does not hold.
///
/// # Errors
///
/// Fails when the table cannot be read.
pub(crate) fn is_below_current(conn: &Connection, id: &str, part: Part) -> SqlResult<bool> {
    let version: Option<i64> = conn
        .prepare_cached("SELECT derivation FROM ride_parts WHERE activity_id = ?1 AND part = ?2")?
        .query_row(params![id, part.as_str()], |row| row.get(0))
        .optional()?;
    Ok(version.is_some_and(|v| v < derivation::current(part)))
}

/// Forget what gave `part` of the ride `id`, in the transaction that deletes
/// the part.
///
/// # Errors
///
/// Fails when the row cannot be deleted.
pub fn clear(conn: &Connection, id: &str, part: Part) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM ride_parts WHERE activity_id = ?1 AND part = ?2")?
        .execute(params![id, part.as_str()])?;
    Ok(())
}

/// The migration that made the table and named the parts already stored.
const MIGRATION: &str = include_str!("../migrations/m20261216_054331_ride_parts.sql");

/// Where [`MIGRATION`] turns from what it runs once to what a restore runs too.
const FILL_MARK: &str = "-- fill:";

/// Name the source of every stored part that has no row, by the rules the
/// upgrade used, for rides a backup brought back without origins. A part with a
/// row keeps it. The figures and zones are not named here: the metrics write
/// stamps them from the body.
///
/// # Errors
///
/// Fails when the rows cannot be written.
pub(crate) fn fill_missing(conn: &Connection) -> SqlResult<()> {
    let from = MIGRATION
        .find(FILL_MARK)
        .expect("the migration marks where the fill starts");
    conn.execute_batch(&MIGRATION[from..])
}

#[cfg(test)]
#[path = "tests/ride_parts.rs"]
mod tests;
