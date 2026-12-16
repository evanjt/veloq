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

use super::origin::{ActivityOrigin, origin_of as key_origin_of};
use super::source_kind::Origin;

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
}

impl Part {
    /// Every part, in declaration order.
    pub const ALL: [Part; 7] = [
        Part::Track,
        Part::Series,
        Part::Laps,
        Part::Figures,
        Part::Zones,
        Part::ServerFigures,
        Part::Strength,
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
}

/// Record that `origin` gave `part` of the ride `id` at `now`, in place of
/// whatever gave it before. The same origin writing the part again leaves the
/// row as it is, so `stamped_at` is when the part was first held from it.
///
/// # Errors
///
/// Fails when the row cannot be written.
pub fn stamp(conn: &Connection, id: &str, part: Part, origin: Origin, now: i64) -> SqlResult<()> {
    if key_origin_of(id) == ActivityOrigin::Demo {
        return Ok(());
    }
    conn.prepare_cached(
        "INSERT INTO ride_parts (activity_id, part, origin, stamped_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(activity_id, part) DO UPDATE SET
            origin = excluded.origin, stamped_at = excluded.stamped_at
         WHERE ride_parts.origin <> excluded.origin",
    )?
    .execute(params![id, part.as_str(), origin.as_str(), now])?;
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

/// Put a row back as a backup carried it. A part the ride already holds from a
/// source keeps that row.
///
/// # Errors
///
/// Fails when the row cannot be written.
pub(crate) fn restore(conn: &Connection, id: &str, stamped: &Stamped) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT OR IGNORE INTO ride_parts (activity_id, part, origin, stamped_at)
         VALUES (?1, ?2, ?3, ?4)",
    )?
    .execute(params![
        id,
        stamped.part.as_str(),
        stamped.origin.as_str(),
        stamped.stamped_at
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
        .prepare_cached("SELECT part, origin, stamped_at FROM ride_parts WHERE activity_id = ?1")?
        .query_map(params![id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })?
        .filter_map(|row| {
            row.map(|(part, origin, stamped_at)| {
                Some(Stamped {
                    part: Part::parse(&part)?,
                    origin: Origin::parse(&origin)?,
                    stamped_at,
                })
            })
            .transpose()
        })
        .collect::<SqlResult<Vec<_>>>()?;
    held.sort_by_key(|stamped| stamped.part);
    Ok(held)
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
