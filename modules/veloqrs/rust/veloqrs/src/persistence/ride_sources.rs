//! The upstreams a ride is known by, and which of them still hold it.
//!
//! A ride's key names one source, but a ride can be read from several: a file
//! linked into a synced row, a Garmin original linked into a file's row. Each
//! source is a row here, keyed by the kind, the account the source holds it
//! under and what the source calls it, so a pull asks whether a source is held
//! without reading the key of the row that took it, and the same id from two
//! accounts is two holders. A holder the source no longer serves is stamped
//! gone rather than deleted.
//!
//! `ride_sources` and this module answer which sources hold a ride, and the
//! `ride_holders` view says which of those holders are connected now: the
//! source of its kind is enabled, under the holder's account, and the holder
//! has not left. `origin.rs` answers only who minted a key, never who holds
//! the ride.

use rusqlite::{Connection, Result as SqlResult, params};
use std::collections::{HashMap, HashSet};

use super::source_kind::SourceKind;
use crate::remote::digest::sha256;

/// SQL for the intervals.icu id a ride is linked to, the first one it was
/// named by, as a scalar subquery over the ride key written in `$key` (a
/// column or placeholder). NULL for a ride the server has never named.
macro_rules! intervals_ref_sql {
    ($key:literal) => {
        concat!(
            "(SELECT ris.upstream_ref FROM ride_sources ris WHERE ris.activity_id = ",
            $key,
            " AND ris.kind = 'intervals' ORDER BY ris.first_seen, ris.rowid LIMIT 1)"
        )
    };
}

/// SQL for whether the ride keyed by `$key` is linked to intervals.icu.
macro_rules! intervals_linked_sql {
    ($key:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM ride_sources ris WHERE ris.activity_id = ",
            $key,
            " AND ris.kind = 'intervals')"
        )
    };
}

/// SQL for the key of the ride that holds the intervals.icu id written in
/// `$ref` (a column or placeholder), as a scalar subquery. NULL when none does.
macro_rules! intervals_holder_sql {
    ($ref:literal) => {
        concat!(
            "(SELECT ris.activity_id FROM ride_sources ris WHERE ris.kind = 'intervals' AND ris.upstream_ref = ",
            $ref,
            ")"
        )
    };
}

/// SQL for whether the ride keyed by `$key` is linked to the intervals.icu id
/// written in `$ref`. It reads through the primary key, so it needs no sort.
macro_rules! intervals_names_sql {
    ($key:literal, $ref:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM ride_sources ris WHERE ris.kind = 'intervals' AND ris.upstream_ref = ",
            $ref,
            " AND ris.activity_id = ",
            $key,
            ")"
        )
    };
}

/// SQL for the intervals.icu id a ride is named by now, as a scalar subquery
/// over the ride key written in `$key`: the id of its connected intervals.icu
/// holder. NULL when no connected holder names it, because the source is
/// removed or under another account, or the holder has left.
macro_rules! named_upstream_sql {
    ($key:literal) => {
        concat!(
            "(SELECT rh.upstream_ref FROM ride_holders rh WHERE rh.activity_id = ",
            $key,
            " AND rh.kind = 'intervals' AND rh.connected = 1
              ORDER BY rh.first_seen, rh.upstream_ref LIMIT 1)"
        )
    };
}

/// SQL for whether a connected intervals.icu holder names the ride keyed by
/// `$key`. The rule every queue that asks intervals.icu for a ride reads.
macro_rules! named_upstream_exists_sql {
    ($key:literal) => {
        concat!(
            "EXISTS (SELECT 1 FROM ride_holders rh WHERE rh.activity_id = ",
            $key,
            " AND rh.kind = 'intervals' AND rh.connected = 1)"
        )
    };
}

/// The same test over a row `m` keyed by `activity_id`, for the queues that
/// format it into a statement.
pub(crate) const NAMED_UPSTREAM_SQL: &str = named_upstream_exists_sql!("m.activity_id");

/// SQL for whether intervals.icu serves the figures of the ride keyed by
/// `$key`: a connected intervals.icu holder names it and holds it back as an
/// empty stub for none of its figures. The one test every
/// scoring site reads, so a ride keeps or loses its server figures through
/// its holders and never through the shape of its key.
macro_rules! served_figures_sql {
    ($key:literal) => {
        concat!(
            "(",
            $crate::persistence::ride_sources::named_upstream_exists_sql!($key),
            " AND NOT EXISTS (SELECT 1 FROM activity_held_back hb WHERE hb.activity_id = ",
            $key,
            "))"
        )
    };
}

/// SQL for whether the ride keyed by `$key` waits for its upload: the library
/// has an intervals.icu source connected and an upload of the ride to it is
/// neither confirmed nor set aside as local-only. Once the upload lands,
/// intervals.icu serves its figures, so the phone does not score it meanwhile.
macro_rules! awaits_upload_sql {
    ($key:literal) => {
        concat!(
            "(EXISTS (SELECT 1 FROM library_sources ls WHERE ls.kind = 'intervals' AND ls.enabled = 1)
              AND EXISTS (SELECT 1 FROM ride_uploads ru WHERE ru.activity_id = ",
            $key,
            " AND ru.target = 'intervals' AND ru.confirmed_at IS NULL
                 AND ru.state <> 'localOnly'))"
        )
    };
}

/// SQL for whether intervals.icu serves nothing of the ride keyed by `$key`
/// and the phone owes it nothing to wait for: no connected holder names it and
/// it is not waiting for its upload. Sample data under the seeded `demo-` keys
/// is never scored. The rides every unserved read and the fold count.
macro_rules! unserved_sql {
    ($key:literal) => {
        concat!(
            "(NOT ",
            $crate::persistence::ride_sources::served_figures_sql!($key),
            " AND NOT ",
            $crate::persistence::ride_sources::awaits_upload_sql!($key),
            " AND ",
            $key,
            " NOT LIKE 'demo-%')"
        )
    };
}

/// Whether intervals.icu serves the figures of `activity_id`.
pub fn served_figures(conn: &Connection, activity_id: &str) -> SqlResult<bool> {
    conn.query_row(
        concat!("SELECT ", served_figures_sql!("?1")),
        params![activity_id],
        |row| row.get(0),
    )
}

pub(crate) use awaits_upload_sql;
pub(crate) use intervals_holder_sql;
pub(crate) use intervals_linked_sql;
pub(crate) use intervals_names_sql;
pub(crate) use intervals_ref_sql;
pub(crate) use named_upstream_exists_sql;
pub(crate) use named_upstream_sql;
pub(crate) use served_figures_sql;
pub(crate) use unserved_sql;

/// The reference a file is known by: the hex SHA-256 of its bytes.
pub fn file_ref(bytes: &[u8]) -> String {
    use std::fmt::Write;
    sha256(&[bytes]).iter().fold(String::new(), |mut hex, b| {
        let _ = write!(hex, "{b:02x}");
        hex
    })
}

/// The account a holder of `kind` is recorded under: the account the
/// library's source of that kind names for intervals.icu and Garmin, and the
/// empty string for a file, the phone and a health store, which hold a ride
/// under no account, or where the source names none.
pub fn account_for(conn: &Connection, kind: SourceKind) -> SqlResult<String> {
    use rusqlite::OptionalExtension;
    if !matches!(kind, SourceKind::Intervals | SourceKind::Garmin) {
        return Ok(String::new());
    }
    Ok(conn
        .prepare_cached("SELECT account_ref FROM library_sources WHERE kind = ?1")?
        .query_row(params![kind], |row| row.get::<_, Option<String>>(0))
        .optional()?
        .flatten()
        .unwrap_or_default())
}

/// Note that `activity_id` holds the source `kind` calls `upstream_ref` under
/// `account_ref`. A source already held keeps the row it first named, and one
/// stamped gone holds the ride again.
pub fn record(
    conn: &Connection,
    activity_id: &str,
    kind: SourceKind,
    account_ref: &str,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (kind, account_ref, upstream_ref) DO UPDATE SET gone_at = NULL
         WHERE gone_at IS NOT NULL",
        params![activity_id, kind, account_ref, upstream_ref, now],
    )?;
    Ok(())
}

/// Stamp the holder `kind` calls `upstream_ref` under `account_ref` gone at
/// `now`: the source no longer serves the ride. The row stays, and a holder
/// already gone keeps its first stamp. Returns whether a holder was stamped.
pub fn depart(
    conn: &Connection,
    kind: SourceKind,
    account_ref: &str,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<bool> {
    let changed = conn.execute(
        "UPDATE ride_sources SET gone_at = ?4
         WHERE kind = ?1 AND account_ref = ?2 AND upstream_ref = ?3 AND gone_at IS NULL",
        params![kind, account_ref, upstream_ref, now],
    )?;
    Ok(changed > 0)
}

/// One source that holds or held a ride, as the `ride_holders` view reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    pub kind: SourceKind,
    /// The account the source holds the ride under, empty for a source that
    /// has none.
    pub account_ref: String,
    pub upstream_ref: String,
    /// Whether the source of this kind is connected under this account and
    /// still holds the ride.
    pub connected: bool,
    /// When the source stopped serving the ride, none while it holds it.
    /// Unit: epoch_second.
    pub gone_at: Option<i64>,
    /// Whether the ride's original stored on the phone is the one this kind of
    /// source gave.
    pub kept: bool,
}

/// The columns [`holder_of_row`] reads, over `ride_holders h`, after the ride's
/// key.
const HOLDER_COLUMNS: &str = "h.activity_id, h.kind, h.account_ref, h.upstream_ref, h.connected,
    h.gone_at,
    EXISTS (SELECT 1 FROM ride_originals o
             WHERE o.activity_id = h.activity_id AND o.source = h.kind)";

fn holder_of_row(row: &rusqlite::Row<'_>) -> SqlResult<Holder> {
    Ok(Holder {
        kind: row.get(1)?,
        account_ref: row.get(2)?,
        upstream_ref: row.get(3)?,
        connected: row.get(4)?,
        gone_at: row.get(5)?,
        kept: row.get(6)?,
    })
}

/// Every source that holds or held `activity_id`, connected or not.
pub fn holders_of(conn: &Connection, activity_id: &str) -> SqlResult<Vec<Holder>> {
    conn.prepare_cached(&format!(
        "SELECT {HOLDER_COLUMNS} FROM ride_holders h
         WHERE h.activity_id = ?1 ORDER BY h.kind, h.account_ref, h.upstream_ref"
    ))?
    .query_map(params![activity_id], holder_of_row)?
    .collect()
}

/// [`holders_of`] for every ride at once, in one query, for the reads that
/// label a whole library. A row naming a kind this build does not know is left
/// out, so it cannot fail the read of every other ride.
pub fn holders_by_ride(conn: &Connection) -> SqlResult<HashMap<String, Vec<Holder>>> {
    let mut statement = conn.prepare_cached(&format!(
        "SELECT {HOLDER_COLUMNS} FROM ride_holders h
         ORDER BY h.activity_id, h.kind, h.account_ref, h.upstream_ref"
    ))?;
    let mut rows = statement.query([])?;
    let mut holders: HashMap<String, Vec<Holder>> = HashMap::new();
    while let Some(row) = rows.next()? {
        if SourceKind::parse(&row.get::<_, String>(1)?).is_none() {
            continue;
        }
        holders
            .entry(row.get(0)?)
            .or_default()
            .push(holder_of_row(row)?);
    }
    Ok(holders)
}

/// The order a ride's source is named in when no original decides it.
const LABEL_ORDER: [SourceKind; 6] = [
    SourceKind::Garmin,
    SourceKind::Files,
    SourceKind::Phone,
    SourceKind::HealthConnect,
    SourceKind::AppleHealth,
    SourceKind::Intervals,
];

/// The source a ride is named by, on its screen, in the library's status rows
/// and in an export. Among the holders that still hold it, the one whose
/// original is kept comes first, then [`LABEL_ORDER`]. A ride every holder has
/// left is named from the ones that held it, and a ride with no holder reads as
/// intervals.icu's, which screens mark with nothing.
pub fn label_of(holders: &[Holder]) -> SourceKind {
    let live = holders.iter().any(|holder| holder.gone_at.is_none());
    holders
        .iter()
        .filter(|holder| !live || holder.gone_at.is_none())
        .min_by_key(|holder| {
            let rank = LABEL_ORDER.iter().position(|kind| *kind == holder.kind);
            (!holder.kept, rank)
        })
        .map_or(SourceKind::Intervals, |holder| holder.kind)
}

/// Whether a source of `kind` sends a whole ride again, track, series and
/// body, so a derived clear may let the stored copy go. Only intervals.icu
/// does: a Garmin re-pull refills one ride's original on repair and is not a
/// refill for a clear, and a file, the phone and a health store hold the only
/// copy of what they gave.
pub fn refills_whole_ride(kind: SourceKind) -> bool {
    kind == SourceKind::Intervals
}

/// Link `activity_id` to the intervals.icu id `upstream_ref`, under the
/// account the library's intervals.icu source names. True when the link is
/// new: false when the id is already held, by this ride or another.
pub fn link_intervals(
    conn: &Connection,
    activity_id: &str,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<bool> {
    let account = account_for(conn, SourceKind::Intervals)?;
    let held = holds(conn, SourceKind::Intervals, &account, upstream_ref)?;
    record(
        conn,
        activity_id,
        SourceKind::Intervals,
        &account,
        upstream_ref,
        now,
    )?;
    Ok(!held)
}

/// The intervals.icu id a ride is linked to, the first one it was named by.
/// None for a ride the server has never named.
pub fn intervals_ref_of(conn: &Connection, activity_id: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT upstream_ref FROM ride_sources WHERE activity_id = ?1 AND kind = ?2
         ORDER BY first_seen, rowid LIMIT 1",
    )
    .and_then(|mut stmt| {
        stmt.query_row(params![activity_id, SourceKind::Intervals], |row| {
            row.get(0)
        })
        .optional()
    })
    .ok()
    .flatten()
}

/// The id intervals.icu knows the ride by now: the `upstream_ref` of its
/// connected intervals.icu holder. None when no connected holder names it, and
/// then the ride is never asked for upstream, whatever its key looks like.
pub fn named_upstream(conn: &Connection, activity_id: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(concat!("SELECT ", named_upstream_sql!("?1")))
        .and_then(|mut stmt| {
            stmt.query_row(params![activity_id], |row| row.get::<_, Option<String>>(0))
                .optional()
        })
        .ok()
        .flatten()
        .flatten()
}

/// The Garmin activity id of the live Garmin holder of the ride `activity_id`,
/// whatever key the ride's row carries. None for a ride with no Garmin holder
/// and for one whose Garmin source has left it, so a Garmin original linked
/// into another ride's row names its id.
pub fn garmin_id_of(conn: &Connection, activity_id: &str) -> Option<i64> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT upstream_ref FROM ride_sources
         WHERE activity_id = ?1 AND kind = ?2 AND gone_at IS NULL",
    )
    .and_then(|mut stmt| {
        stmt.query_row(params![activity_id, SourceKind::Garmin], |row| {
            row.get::<_, String>(0)
        })
        .optional()
    })
    .ok()
    .flatten()
    .and_then(|id| id.parse::<i64>().ok())
    .filter(|id| *id > 0)
}

/// The stored key that holds the intervals.icu id `upstream_ref`.
pub fn intervals_holder(conn: &Connection, upstream_ref: &str) -> SqlResult<Option<String>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT activity_id FROM ride_sources WHERE kind = ?1 AND upstream_ref = ?2",
    )?
    .query_row(params![SourceKind::Intervals, upstream_ref], |row| {
        row.get(0)
    })
    .optional()
}

/// The key the library holds the ride under that `id` names: the row that
/// claims it when `id` is an intervals.icu id another row holds, `id` itself
/// otherwise. Everything a push or an announcement stores, judges, records and
/// opens is keyed by this, so one ride is one key however it reached the phone.
pub fn library_key(conn: &Connection, id: &str) -> SqlResult<String> {
    Ok(intervals_holder(conn, id)?.unwrap_or_else(|| id.to_string()))
}

/// Drop the intervals.icu link of `activity_id` to `upstream_ref`, as a
/// rejected upload does.
pub fn unlink_intervals(conn: &Connection, activity_id: &str, upstream_ref: &str) -> SqlResult<()> {
    conn.execute(
        "DELETE FROM ride_sources WHERE activity_id = ?1 AND kind = ?2 AND upstream_ref = ?3",
        params![activity_id, SourceKind::Intervals, upstream_ref],
    )?;
    Ok(())
}

/// SQL over the activity row `a`: true when a source that sends the whole
/// ride again holds it now, a connected holder of a kind
/// [`refills_whole_ride`] names. The stream backfill queue, the retention
/// prune, the repair check and the derived clear all read this, so they agree
/// on which rows may be let go. With the source removed, under another
/// account, or its holder gone, nothing is left to send the ride again and
/// the stored copy is the only one.
macro_rules! refillable_sql {
    () => {
        $crate::persistence::ride_sources::named_upstream_exists_sql!("a.id")
    };
}
pub(crate) use refillable_sql;

/// The rows a derived clear may delete whole, with their track, body and
/// original: the refillable rows no other source holds. A holder of a kind
/// that does not refill (a file, the phone, a health store, Garmin) or a kept
/// file or recording original is the only copy of what it gave, so the row
/// stays. Every reference to the activity is through `a`.
pub(crate) const CLEAR_DROPPABLE_SQL: &str = concat!(
    "(",
    refillable_sql!(),
    " AND NOT EXISTS (SELECT 1 FROM ride_sources ns
                      WHERE ns.activity_id = a.id AND ns.kind <> 'intervals')
      AND NOT EXISTS (SELECT 1 FROM ride_originals o
                       WHERE o.activity_id = a.id AND o.source IN ('files', 'phone')))"
);

/// Whether the ride `activity_id` is held by something other than a holder of
/// `kind`: a live holder of another kind, or a kept original. A source
/// dropping a ride must not drop the ride then.
pub fn held_by_another(conn: &Connection, activity_id: &str, kind: SourceKind) -> SqlResult<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM ride_sources hs
                         WHERE hs.activity_id = ?1 AND hs.kind <> ?2 AND hs.gone_at IS NULL)
             OR EXISTS (SELECT 1 FROM ride_originals ho WHERE ho.activity_id = ?1)",
        params![activity_id, kind],
        |row| row.get(0),
    )
}

/// The rides a connected intervals.icu holder names under the signed-in
/// account, dated no later than `newest`, with the id the holder carries.
/// A ride with no such holder was never upstream as far as this library
/// knows, so the server not naming it says nothing. The date is the row's
/// start, or its body's or metrics', and a ride with none is a candidate. The
/// comparison is against the holder's id, never the key. Sample data under the
/// seeded `demo-` keys is out whatever holder it carries: no census names one,
/// so comparing it would delete it. A ride uploaded in demo mode holds a
/// `demo-` id upstream, which no census names either, so that id is out as
/// well, whatever key the ride is stored under.
pub(crate) const CENSUS_CANDIDATES_SQL: &str = "
    SELECT rh.activity_id, rh.upstream_ref FROM ride_holders rh
    LEFT JOIN activities a ON a.id = rh.activity_id
    LEFT JOIN activity_bodies b ON b.activity_id = rh.activity_id
    LEFT JOIN activity_metrics m ON m.activity_id = rh.activity_id
    WHERE rh.kind = 'intervals' AND rh.connected = 1
      AND rh.activity_id NOT LIKE 'demo-%'
      AND rh.upstream_ref NOT LIKE 'demo-%'
      AND (COALESCE(a.start_date, b.date, m.date) IS NULL
           OR date(COALESCE(a.start_date, b.date, m.date), 'unixepoch') <= date(?1))";

/// Stamp the intervals.icu holder of `activity_id` gone: the census no longer
/// names it. The row stays, so the ride is no longer a candidate, refillable
/// or named upstream, and the `intervals_id` columns it cached are cleared.
pub fn depart_intervals_claim(conn: &Connection, activity_id: &str, now: i64) -> SqlResult<()> {
    conn.execute(
        "UPDATE ride_sources SET gone_at = ?3
         WHERE activity_id = ?1 AND kind = ?2 AND gone_at IS NULL",
        params![activity_id, SourceKind::Intervals, now],
    )?;
    Ok(())
}

/// Whether the library holds a ride from the source `kind` calls
/// `upstream_ref` under `account_ref`.
pub fn holds(
    conn: &Connection,
    kind: SourceKind,
    account_ref: &str,
    upstream_ref: &str,
) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_sources WHERE kind = ?1 AND account_ref = ?2 AND upstream_ref = ?3",
    )?
    .exists(params![kind, account_ref, upstream_ref])
}

/// Every reference of one kind the library holds.
pub fn refs_of(conn: &Connection, kind: SourceKind) -> SqlResult<HashSet<String>> {
    conn.prepare_cached("SELECT upstream_ref FROM ride_sources WHERE kind = ?1")?
        .query_map(params![kind], |row| row.get(0))?
        .collect()
}

/// Whether a file of this digest need not be read again: its source is held and
/// the row that took it is not waiting on the file for its track. A row whose
/// check says the file did not supply its track reads the file again, since an
/// interval body that arrives later can make it fit.
pub fn file_is_settled(conn: &Connection, digest: &str) -> SqlResult<bool> {
    conn.prepare_cached(
        "SELECT 1 FROM ride_sources s
         WHERE s.kind = ?1 AND s.upstream_ref = ?2
           AND NOT EXISTS (SELECT 1 FROM file_track_checks c
                           WHERE c.activity_id = s.activity_id AND c.supplied = 0)",
    )?
    .exists(params![SourceKind::Files, digest])
}

/// The row a file of this digest was read into, when the file need not be read
/// again. It is the same test as [`file_is_settled`], and names the row.
pub fn settled_file_row(conn: &Connection, digest: &str) -> SqlResult<Option<String>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT s.activity_id FROM ride_sources s
         WHERE s.kind = ?1 AND s.upstream_ref = ?2
           AND NOT EXISTS (SELECT 1 FROM file_track_checks c
                           WHERE c.activity_id = s.activity_id AND c.supplied = 0)
         LIMIT 1",
    )?
    .query_row(params![SourceKind::Files, digest], |row| row.get(0))
    .optional()
}

/// Name the ride `activity_id` by `upstream_ref` through a connected
/// intervals.icu holder, connecting the source when the library has none.
#[cfg(test)]
pub(crate) fn hold_for_test(conn: &Connection, activity_id: &str, upstream_ref: &str) {
    conn.execute(
        "INSERT OR IGNORE INTO library_sources (kind, enabled, added_at)
         VALUES ('intervals', 1, 0)",
        [],
    )
    .unwrap();
    record(
        conn,
        activity_id,
        SourceKind::Intervals,
        "",
        upstream_ref,
        0,
    )
    .unwrap();
}

/// Give every ride a test stored under a key intervals.icu names the connected
/// intervals.icu holder the sync records for it, and connect the source when
/// the library has none. A ride the device minted or imported is left as it is.
#[cfg(test)]
pub(crate) fn hold_stored_rides(conn: &Connection) {
    conn.execute_batch(
        "INSERT OR IGNORE INTO library_sources (kind, enabled, added_at)
         VALUES ('intervals', 1, 0);
         INSERT OR IGNORE INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         SELECT id, 'intervals', '', id, 0 FROM (
             SELECT id FROM activities
             UNION SELECT activity_id FROM activity_metrics
             UNION SELECT activity_id FROM activity_bodies
             UNION SELECT activity_id FROM gps_tracks)
         WHERE id NOT LIKE 'local-%' AND id NOT LIKE 'src-%' AND id NOT LIKE 'demo-%';",
    )
    .unwrap();
}

#[cfg(test)]
#[path = "tests/ride_holders.rs"]
mod tests;
