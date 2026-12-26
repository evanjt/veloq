//! The stored parts of a ride that failed their check: the one owner of that
//! fact.
//!
//! A track, a series, a body or a kept original that fails its check is read
//! as absent, and the row stays, so nothing else would ever ask for it again.
//! The readers that meet one note the ride and the part here and carry on;
//! none of them repairs anything. The note is held in memory first, because most readers hold a
//! read-only connection, and lands in `stored_part_repairs` when the repair
//! pass next runs under the engine lock. The pass checks the part again
//! before it acts, so a note is a hint and never the verdict.
//!
//! A note is keyed on the database file its reader was open on, so a pass
//! only ever takes the notes of the library it is repairing. A reader on a
//! database with no file is a scratch copy with nothing durable to repair, and
//! notes nothing.

use crate::poison::Recover;
use rusqlite::{Connection, Result as SqlResult, params};
use std::collections::BTreeSet;
use std::sync::Mutex;

/// A stored part of a ride that can fail its check.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Part {
    /// The ride's track, in `gps_tracks`.
    Track,
    /// The ride's body, in `activity_bodies`.
    Body,
    /// One series in `activity_streams`, by its kind.
    Series(String),
    /// The kept original, in `ride_originals`.
    Original,
}

const TRACK: &str = "track";
const BODY: &str = "body";
const ORIGINAL: &str = "original";
const SERIES_PREFIX: &str = "series:";

impl Part {
    /// The stored token: `track`, or `series:` and the kind.
    pub fn token(&self) -> String {
        match self {
            Part::Track => TRACK.to_string(),
            Part::Body => BODY.to_string(),
            Part::Original => ORIGINAL.to_string(),
            Part::Series(kind) => format!("{SERIES_PREFIX}{kind}"),
        }
    }

    /// The part a stored token names, `None` for one this build does not know.
    pub fn from_token(token: &str) -> Option<Self> {
        if token == TRACK {
            return Some(Part::Track);
        }
        if token == BODY {
            return Some(Part::Body);
        }
        if token == ORIGINAL {
            return Some(Part::Original);
        }
        token
            .strip_prefix(SERIES_PREFIX)
            .filter(|kind| !kind.is_empty())
            .map(|kind| Part::Series(kind.to_string()))
    }
}

/// Notes taken by readers and not yet written: the database file, the ride
/// and the part's token.
type Noted = BTreeSet<(String, String, String)>;

static NOTED: Mutex<Noted> = Mutex::new(BTreeSet::new());

/// Notes held at most. A library whose every track fails its check notes each
/// once per read, and past this the rest wait for a later read to note them
/// again rather than growing the set without bound.
const NOTED_LIMIT: usize = 10_000;

/// The file `conn` is open on, `None` for a database with no file.
fn library_of(conn: &Connection) -> Option<String> {
    conn.path()
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
}

/// Note that the stored `part` of `activity_id`, read through `conn`, failed
/// its check. Cheap and safe from any reader: it takes no database lock and
/// writes nothing.
pub(crate) fn note(conn: &Connection, activity_id: &str, part: &Part) {
    let Some(library) = library_of(conn) else {
        return;
    };
    let added = {
        let mut noted = NOTED.lock_recover();
        noted.len() < NOTED_LIMIT && noted.insert((library, activity_id.to_owned(), part.token()))
    };
    if added {
        crate::net::import::repair::start_after_note();
    }
}

/// Write the notes taken on `conn`'s library into the owed set. A part already
/// owed or already marked lost keeps its row.
pub(crate) fn take_notes(conn: &Connection, now: i64) -> SqlResult<usize> {
    let Some(library) = library_of(conn) else {
        return Ok(0);
    };
    let taken: Vec<(String, String)> = {
        let mut noted = NOTED.lock_recover();
        let mine: Vec<_> = noted
            .iter()
            .filter(|(lib, _, _)| *lib == library)
            .cloned()
            .collect();
        for key in &mine {
            noted.remove(key);
        }
        mine.into_iter().map(|(_, id, part)| (id, part)).collect()
    };
    let mut written = 0;
    for (id, part) in &taken {
        written += conn
            .prepare_cached(
                "INSERT OR IGNORE INTO stored_part_repairs (activity_id, part, noted_at)
                 VALUES (?1, ?2, ?3)",
            )?
            .execute(params![id, part, now])?;
    }
    Ok(written)
}

/// Whether a note for `conn`'s library is waiting to be written.
pub(crate) fn has_notes(conn: &Connection) -> bool {
    library_of(conn).is_some_and(|library| {
        NOTED
            .lock_recover()
            .iter()
            .any(|(lib, _, _)| *lib == library)
    })
}

/// The parts owed a repair and not marked lost after `after`, in a stable
/// order, at most `limit`. A row whose token this build does not know is
/// passed over.
pub(crate) fn owed_after(
    conn: &Connection,
    after: Option<&(String, Part)>,
    limit: usize,
) -> SqlResult<Vec<(String, Part)>> {
    let (after_id, after_part) = after.map_or((String::new(), String::new()), |(id, part)| {
        (id.clone(), part.token())
    });
    let rows: Vec<(String, String)> = conn
        .prepare_cached(concat!(
            "SELECT activity_id, part FROM stored_part_repairs
             WHERE lost_at IS NULL AND (activity_id, part) > (?1, ?2)
               AND NOT ",
            crate::persistence::job_skips::left_alone_sql!("partRepair", "activity_id"),
            "
             ORDER BY activity_id, part LIMIT ?3"
        ))?
        .query_map(
            params![
                after_id,
                after_part,
                i64::try_from(limit).unwrap_or(i64::MAX)
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?
        .collect::<SqlResult<_>>()?;
    Ok(rows
        .into_iter()
        .filter_map(|(id, token)| Part::from_token(&token).map(|part| (id, part)))
        .collect())
}

/// The count of parts owed a repair and not marked lost.
pub(crate) fn owed_count(conn: &Connection) -> SqlResult<i64> {
    conn.query_row(
        concat!(
            "SELECT count(*) FROM stored_part_repairs WHERE lost_at IS NULL AND NOT ",
            crate::persistence::job_skips::left_alone_sql!("partRepair", "activity_id")
        ),
        [],
        |row| row.get(0),
    )
}

/// The part is whole again, or has gone: it owes nothing.
pub(crate) fn settle(conn: &Connection, activity_id: &str, part: &Part) -> SqlResult<()> {
    conn.prepare_cached("DELETE FROM stored_part_repairs WHERE activity_id = ?1 AND part = ?2")?
        .execute(params![activity_id, part.token()])?;
    Ok(())
}

/// Nothing held the part: the ride has lost it, and the pass leaves it.
pub(crate) fn mark_lost(
    conn: &Connection,
    activity_id: &str,
    part: &Part,
    at: i64,
) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO stored_part_repairs (activity_id, part, noted_at, lost_at)
         VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(activity_id, part) DO UPDATE SET lost_at = excluded.lost_at",
    )?
    .execute(params![activity_id, part.token(), at])?;
    Ok(())
}

/// Owe the repair of a part a library rebuild could not read. The row is
/// marked, so a missing row of the part reads as failed: nothing else asks for
/// a track or series that is absent. A part already owed or marked lost keeps
/// its row.
pub(crate) fn owe_after_rebuild(
    conn: &Connection,
    activity_id: &str,
    part: &Part,
    now: i64,
) -> SqlResult<()> {
    conn.prepare_cached(
        "INSERT INTO stored_part_repairs (activity_id, part, noted_at, rebuilt)
         VALUES (?1, ?2, ?3, 1)
         ON CONFLICT(activity_id, part) DO UPDATE SET rebuilt = 1",
    )?
    .execute(params![activity_id, part.token(), now])?;
    Ok(())
}

/// A part that ended lost with no row left holds nothing, so the source its
/// stamp names no longer gives it: the stamp goes, as it does when the rows do.
pub(crate) fn clear_stamp_of_absent(conn: &Connection, id: &str, part: &Part) -> SqlResult<()> {
    use crate::persistence::ride_parts;
    let (table, stamped) = match part {
        Part::Track => ("gps_tracks", ride_parts::Part::Track),
        Part::Series(_) => ("activity_streams", ride_parts::Part::Series),
        Part::Body | Part::Original => return Ok(()),
    };
    let held: bool = conn.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE activity_id = ?1)"),
        params![id],
        |row| row.get(0),
    )?;
    if held {
        return Ok(());
    }
    ride_parts::clear(conn, id, stamped)
}

/// Whether the part was marked lost in a library rebuild, so its absence is a
/// failure and not a part the ride never held.
fn lost_in_rebuild(conn: &Connection, id: &str, part: &Part) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM stored_part_repairs
                         WHERE activity_id = ?1 AND part = ?2 AND rebuilt = 1)",
    )?
    .query_row(params![id, part.token()], |row| row.get(0))
}

/// Whether the stored `part` of `id` still fails its check. A part with no
/// row has nothing to fail, unless a rebuild marked it lost.
pub(crate) fn fails_check(conn: &Connection, id: &str, part: &Part) -> SqlResult<bool> {
    use crate::persistence::codec::{self, TrackRead};
    use rusqlite::OptionalExtension;
    match part {
        Part::Track => match codec::track_blob(conn, id)? {
            Some(blob) => Ok(matches!(TrackRead::from_blob(&blob), TrackRead::Corrupt(_))),
            None => lost_in_rebuild(conn, id, part),
        },
        Part::Body => crate::persistence::body_check::fails(conn, id),
        Part::Original => crate::persistence::originals::fails_check(conn, id),
        Part::Series(kind) => {
            match conn
                .prepare_cached(
                    "SELECT data FROM activity_streams WHERE activity_id = ?1 AND kind = ?2",
                )?
                .query_row(params![id, kind], |row| row.get::<_, Vec<u8>>(0))
                .optional()?
            {
                Some(blob) => Ok(codec::decode_series(&blob).is_none()
                    && codec::decode_list_series(&blob).is_none()),
                None => lost_in_rebuild(conn, id, part),
            }
        }
    }
}

/// The parts of `activity_id` marked lost, which its screen says could not be
/// read.
pub fn lost_parts(conn: &Connection, activity_id: &str) -> SqlResult<Vec<Part>> {
    let tokens: Vec<String> = conn
        .prepare_cached(
            "SELECT part FROM stored_part_repairs
             WHERE activity_id = ?1 AND lost_at IS NOT NULL ORDER BY part",
        )?
        .query_map(params![activity_id], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    Ok(tokens.iter().filter_map(|t| Part::from_token(t)).collect())
}

/// Every ride with a part owed a repair, marked lost, or noted and not yet
/// written: the rides a sealed pack could still restore.
pub(crate) fn rides_owing(conn: &Connection) -> SqlResult<BTreeSet<String>> {
    let mut rides: BTreeSet<String> = conn
        .prepare_cached(concat!(
            "SELECT DISTINCT activity_id FROM stored_part_repairs WHERE NOT ",
            crate::persistence::job_skips::left_alone_sql!("partRepair", "activity_id")
        ))?
        .query_map([], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    if let Some(library) = library_of(conn) {
        rides.extend(
            NOTED
                .lock_recover()
                .iter()
                .filter(|(lib, _, _)| *lib == library)
                .map(|(_, id, _)| id.clone()),
        );
    }
    Ok(rides)
}

/// The parts of `activity_id` owed a repair or marked lost, in a stable order.
pub(crate) fn parts_of(conn: &Connection, activity_id: &str) -> SqlResult<Vec<Part>> {
    let tokens: Vec<String> = conn
        .prepare_cached(concat!(
            "SELECT part FROM stored_part_repairs WHERE activity_id = ?1 AND NOT ",
            crate::persistence::job_skips::left_alone_sql!("partRepair", "activity_id"),
            " ORDER BY part"
        ))?
        .query_map(params![activity_id], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    Ok(tokens.iter().filter_map(|t| Part::from_token(t)).collect())
}

/// The parts of `activity_id` marked lost that still fail their check. A part
/// written again since reads as whole and is not named, whether or not its
/// mark has been settled yet.
pub fn unreadable_parts(conn: &Connection, activity_id: &str) -> SqlResult<Vec<Part>> {
    let mut parts = lost_parts(conn, activity_id)?;
    parts.retain(|part| fails_check(conn, activity_id, part).unwrap_or(true));
    Ok(parts)
}

/// Settle the mark of every lost part that is whole again.
pub(crate) fn settle_mended_losses(conn: &Connection) -> SqlResult<usize> {
    let marked: Vec<(String, String)> = conn
        .prepare_cached(
            "SELECT activity_id, part FROM stored_part_repairs WHERE lost_at IS NOT NULL",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    let mut settled = 0;
    for (id, token) in marked {
        let Some(part) = Part::from_token(&token) else {
            continue;
        };
        if !fails_check(conn, &id, &part)? {
            settle(conn, &id, &part)?;
            settled += 1;
        }
    }
    Ok(settled)
}
