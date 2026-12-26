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
///
/// A lift the phone uploaded is held by that upload and by any copy of it from
/// elsewhere, such as the watch's, and the copy from elsewhere is the one that
/// carries the watch's figures. So the phone's own upload, the id its landed
/// upload row names, is chosen only when no other copy holds the ride.
macro_rules! named_upstream_sql {
    ($key:literal) => {
        concat!(
            "(SELECT rh.upstream_ref FROM ride_holders rh WHERE rh.activity_id = ",
            $key,
            " AND rh.kind = 'intervals' AND rh.connected = 1
              ORDER BY EXISTS (SELECT 1 FROM ride_uploads u
                               WHERE u.activity_id = rh.activity_id AND u.target = 'intervals'
                                 AND u.state = 'uploaded' AND u.upstream_ref = rh.upstream_ref
                                 AND EXISTS (SELECT 1 FROM ride_sources s
                                             WHERE s.activity_id = rh.activity_id AND s.kind = 'phone')),
                       rh.first_seen, rh.upstream_ref LIMIT 1)"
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

/// Every ride the library stores, one `activity_id` column. A ride with no GPS
/// track (indoor, a pool swim, a strength session) has a body and no
/// `activities` row, so a count over `activities` alone leaves it out.
pub(crate) const STORED_RIDES_SQL: &str = "SELECT id AS activity_id FROM activities
     UNION SELECT activity_id FROM activity_bodies";

/// The same test over a row `m` keyed by `activity_id`: a connected holder of
/// intervals.icu, Garmin or the phone's health store names the ride, so a sync
/// or a health read sends it again. The health store sends it only as far back
/// as the phone lets the app read, which the engine cannot see, so the screens
/// that count against this say so. This is what the backup screen counts
/// against, apart from `refills_whole_ride`, which decides what a clear may
/// delete.
pub(crate) const SENT_AGAIN_SQL: &str = "EXISTS (SELECT 1 FROM ride_holders rh
     WHERE rh.activity_id = m.activity_id AND rh.connected = 1
       AND rh.kind IN ('intervals', 'garmin', 'health_connect', 'apple_health'))";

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
/// is never binned. The rides every unserved read counts.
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

/// SQL for whether the library stores the ride keyed by `$key`. A ride with a
/// track has an `activities` row; one with none, a session with no route or an
/// indoor ride, has its body alone.
macro_rules! stored_ride_sql {
    ($key:literal) => {
        concat!(
            "(EXISTS (SELECT 1 FROM activities a WHERE a.id = ",
            $key,
            ") OR EXISTS (SELECT 1 FROM activity_bodies b WHERE b.activity_id = ",
            $key,
            "))"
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
pub(crate) use stored_ride_sql;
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

/// Whether `upstream_ref` cannot be what a source of `kind` calls a ride, which
/// is logged: an intervals.icu id is never a key this library minted.
fn refused(activity_id: &str, kind: SourceKind, upstream_ref: &str) -> bool {
    let refused = kind == SourceKind::Intervals && super::origin::minted_here(upstream_ref);
    if refused {
        log::warn!(
            "veloqrs: [sources] {activity_id}: a local key is not an intervals.icu id, not linked"
        );
    }
    refused
}

/// Note that `activity_id` holds the source `kind` calls `upstream_ref` under
/// `account_ref`. A source already held keeps the row it first named, and one
/// stamped gone holds the ride again. An intervals.icu reference that is a key
/// this library minted is refused and nothing is written. A new or revived
/// intervals.icu holder clears the no-file mark the ride may carry, so the
/// holder is asked for the file.
pub fn record(
    conn: &Connection,
    activity_id: &str,
    kind: SourceKind,
    account_ref: &str,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<()> {
    if refused(activity_id, kind, upstream_ref) {
        return Ok(());
    }
    let written = conn.execute(
        "INSERT INTO ride_sources (activity_id, kind, account_ref, upstream_ref, first_seen)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (kind, account_ref, upstream_ref) DO UPDATE SET gone_at = NULL
         WHERE gone_at IS NOT NULL",
        params![activity_id, kind, account_ref, upstream_ref, now],
    )?;
    if written > 0 && kind == SourceKind::Intervals {
        crate::persistence::originals::clear_original_absent(conn, activity_id)?;
    }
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

/// Record what a source answered when asked whether it still serves a ride:
/// the holder is stamped checked at `now`, and a present answer clears `gone_at`
/// while an absent one stamps it, keeping the first stamp. The ride is never
/// removed. Returns whether a holder row was found.
pub fn record_check(
    conn: &Connection,
    kind: SourceKind,
    account_ref: &str,
    upstream_ref: &str,
    present: bool,
    now: i64,
) -> SqlResult<bool> {
    let changed = conn.execute(
        "UPDATE ride_sources
            SET checked_at = ?4,
                gone_at = CASE WHEN ?5 THEN NULL ELSE COALESCE(gone_at, ?4) END
          WHERE kind = ?1 AND account_ref = ?2 AND upstream_ref = ?3",
        params![kind, account_ref, upstream_ref, now, present],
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
    /// Whether this kind of source gave the ride what it is read as: its
    /// body, track, series or sets, by what `ride_parts` stamps. A ride none
    /// of those is stamped for is read by its kept original instead.
    pub supplied: bool,
}

/// The columns [`holder_of_row`] reads, over `ride_holders h`, after the ride's
/// key.
const HOLDER_COLUMNS: &str = "h.activity_id, h.kind, h.account_ref, h.upstream_ref, h.connected,
    h.gone_at,
    CASE WHEN EXISTS (SELECT 1 FROM ride_parts p
                      WHERE p.activity_id = h.activity_id
                        AND p.part IN ('body', 'track', 'series', 'strength'))
         THEN EXISTS (SELECT 1 FROM ride_parts p
                      WHERE p.activity_id = h.activity_id
                        AND p.part IN ('body', 'track', 'series', 'strength')
                        AND p.origin = h.kind)
         ELSE EXISTS (SELECT 1 FROM ride_originals o
                      WHERE o.activity_id = h.activity_id AND o.source = h.kind) END";

fn holder_of_row(row: &rusqlite::Row<'_>) -> SqlResult<Holder> {
    Ok(Holder {
        kind: row.get(1)?,
        account_ref: row.get(2)?,
        upstream_ref: row.get(3)?,
        connected: row.get(4)?,
        gone_at: row.get(5)?,
        supplied: row.get(6)?,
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
/// and in an export. Among the holders that still hold it, one that supplied
/// what the ride is read as comes first, then [`LABEL_ORDER`]. A ride every holder has
/// left is named from the ones that held it, and a ride with no holder reads as
/// intervals.icu's, which screens mark with nothing.
pub fn label_of(holders: &[Holder]) -> SourceKind {
    let live = holders.iter().any(|holder| holder.gone_at.is_none());
    holders
        .iter()
        .filter(|holder| !live || holder.gone_at.is_none())
        .min_by_key(|holder| {
            let rank = LABEL_ORDER.iter().position(|kind| *kind == holder.kind);
            (!holder.supplied, rank)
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
/// new: false when the id is already held, by this ride or another, or is a key
/// this library minted, which [`record`] refuses.
pub fn link_intervals(
    conn: &Connection,
    activity_id: &str,
    upstream_ref: &str,
    now: i64,
) -> SqlResult<bool> {
    if refused(activity_id, SourceKind::Intervals, upstream_ref) {
        return Ok(false);
    }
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

/// The intervals.icu id a ride is linked to: the first one that still holds
/// it, else the first one it was named by. None for a ride the server has
/// never named.
pub fn intervals_ref_of(conn: &Connection, activity_id: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(
        "SELECT upstream_ref FROM ride_sources WHERE activity_id = ?1 AND kind = ?2
         ORDER BY gone_at IS NOT NULL, first_seen, rowid LIMIT 1",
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

/// SQL that keeps the `ride_sources` rows `$t` that still name a ride: not
/// departed, and not under an account the library's source of that kind has
/// replaced. A source that is switched off still names its rides.
macro_rules! live_holder_sql {
    ($t:literal) => {
        concat!(
            $t,
            ".gone_at IS NULL AND (",
            $t,
            ".account_ref = '' OR NOT EXISTS (SELECT 1 FROM library_sources ls
                WHERE ls.kind = ",
            $t,
            ".kind AND ls.account_ref IS NOT NULL AND ls.account_ref <> ''
                AND ls.account_ref <> ",
            $t,
            ".account_ref))"
        )
    };
}

pub(crate) use live_holder_sql;

/// The intervals.icu id that still names the ride: its first live intervals.icu
/// holder. None when the ride has never been named, or every id it was named
/// by has departed or belongs to a replaced account.
pub fn live_intervals_ref(conn: &Connection, activity_id: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached(concat!(
        "SELECT rs.upstream_ref FROM ride_sources rs
         WHERE rs.activity_id = ?1 AND rs.kind = ?2 AND ",
        live_holder_sql!("rs"),
        " ORDER BY rs.first_seen, rs.rowid LIMIT 1"
    ))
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
    Ok(intervals_holders(conn, &[upstream_ref])?.remove(upstream_ref))
}

/// The stored key that holds each intervals.icu id in `upstream_refs`, read in
/// one query. An id no row holds is absent from the map. This is the one lookup
/// of an intervals.icu holder; [`intervals_holder`] is its single-id form.
pub fn intervals_holders(
    conn: &Connection,
    upstream_refs: &[&str],
) -> SqlResult<HashMap<String, String>> {
    if upstream_refs.is_empty() {
        return Ok(HashMap::new());
    }
    let refs = serde_json::to_string(upstream_refs).unwrap_or_else(|_| "[]".to_string());
    conn.prepare_cached(
        "SELECT upstream_ref, activity_id FROM ride_sources
         WHERE kind = ?1 AND upstream_ref IN (SELECT value FROM json_each(?2))",
    )?
    .query_map(params![SourceKind::Intervals, refs], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?
    .collect()
}

/// The key the library holds the ride under that `id` names: the row that
/// claims it when `id` is an intervals.icu id another row holds, `id` itself
/// otherwise. Everything a push or an announcement stores, judges, records and
/// opens is keyed by this, so one ride is one key however it reached the phone.
pub fn library_key(conn: &Connection, id: &str) -> SqlResult<String> {
    Ok(intervals_holder(conn, id)?.unwrap_or_else(|| id.to_string()))
}

/// The key a ride that joined another now lives under, `None` for a key no
/// merge took.
pub fn merged_into(conn: &Connection, key: &str) -> SqlResult<Option<String>> {
    use rusqlite::OptionalExtension;
    conn.prepare_cached("SELECT kept_key FROM merged_rides WHERE gone_key = ?1")?
        .query_row([key], |row| row.get(0))
        .optional()
}

/// Every key the ride `key` is held under: `key` itself, then each key that
/// joined it. `record_merge` points every key at the newest one, so a single
/// lookup reaches the whole join. A row written before a join names the key
/// the ride had then, which is why the reads that list a ride's history take
/// this set and not `key` alone.
pub fn keys_of_ride(conn: &Connection, key: &str) -> SqlResult<Vec<String>> {
    // A key that joined a ride reads the whole join through the key it joined.
    let kept = merged_into(conn, key)?.unwrap_or_else(|| key.to_string());
    let mut keys = vec![key.to_string()];
    if kept != key {
        keys.push(kept.clone());
    }
    let mut joined = conn.prepare_cached(
        "SELECT gone_key FROM merged_rides WHERE kept_key = ?1 ORDER BY gone_key",
    )?;
    for gone in joined.query_map([&kept], |row| row.get::<_, String>(0))? {
        let gone = gone?;
        if gone != key {
            keys.push(gone);
        }
    }
    Ok(keys)
}

/// Write that the ride `from` joined the ride `to`, inside the caller's
/// transaction. A key that had joined `from` now reads as joined to `to`.
pub(crate) fn record_merge(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    if from == to {
        return Ok(());
    }
    conn.execute(
        "UPDATE merged_rides SET kept_key = ?2 WHERE kept_key = ?1",
        params![from, to],
    )?;
    conn.execute(
        "INSERT OR REPLACE INTO merged_rides (gone_key, kept_key) VALUES (?1, ?2)",
        params![from, to],
    )?;
    Ok(())
}

/// The key the library stores the ride under that an address names: the key a
/// merge moved it to, else the row that claims an intervals.icu id (see
/// [`library_key`]), else the address itself. The reads that open one activity
/// try the address as given first and come here only when nothing is stored
/// under it.
pub fn stored_key(conn: &Connection, address: &str) -> SqlResult<String> {
    let key = merged_into(conn, address)?.unwrap_or_else(|| address.to_string());
    library_key(conn, &key)
}

/// Move every holder of the ride `from` but its intervals.icu ones to the ride
/// `to`, inside the caller's transaction: the ride that goes is held by the
/// same sources as the one that stays. The intervals.icu link is the caller's
/// to write, since the staying ride may already carry one.
pub(crate) fn move_holders(conn: &Connection, from: &str, to: &str) -> SqlResult<()> {
    conn.execute(
        "UPDATE ride_sources SET activity_id = ?2 WHERE activity_id = ?1 AND kind <> ?3",
        params![from, to, SourceKind::Intervals],
    )?;
    Ok(())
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

/// SQL over the holder row `a`: true when the holder still counts as holding
/// its ride. A holder not stamped gone counts, and so does an intervals.icu
/// holder stamped gone because another account replaced its own, since that
/// ride is still upstream under the other account. One holder stamped gone by
/// a census or an unlink does not. Every count of the other holders of a ride
/// reads this, so they agree on who is left.
macro_rules! live_holder_sql {
    ($a:literal) => {
        concat!(
            "(",
            $a,
            ".gone_at IS NULL OR (",
            $a,
            ".kind = 'intervals' AND ",
            $a,
            ".account_ref <> ''
              AND EXISTS (SELECT 1 FROM library_sources ls
                          WHERE ls.kind = 'intervals'
                            AND ls.account_ref IS NOT NULL AND ls.account_ref <> ''
                            AND ls.account_ref <> ",
            $a,
            ".account_ref)))"
        )
    };
}

/// Whether a live holder other than the one of `kind` under `upstream_ref`
/// holds the ride `activity_id`.
pub fn held_live_by_other(
    conn: &Connection,
    activity_id: &str,
    kind: SourceKind,
    upstream_ref: &str,
) -> SqlResult<bool> {
    conn.query_row(
        concat!(
            "SELECT EXISTS (SELECT 1 FROM ride_sources hs
                             WHERE hs.activity_id = ?1 AND NOT (hs.kind = ?2 AND hs.upstream_ref = ?3)
                               AND ",
            live_holder_sql!("hs"),
            ")"
        ),
        params![activity_id, kind, upstream_ref],
        |row| row.get(0),
    )
}

/// Whether the ride `activity_id` is held by something other than a holder of
/// `kind`: a live holder of another kind, or a kept original another source
/// gave. An original of a source this build does not know counts as another's.
/// A source dropping a ride must not drop the ride then. A kept original of
/// `kind` is a copy only that source held, so it goes with the source's ride.
pub fn held_by_another(conn: &Connection, activity_id: &str, kind: SourceKind) -> SqlResult<bool> {
    conn.query_row(
        concat!(
            "SELECT EXISTS (SELECT 1 FROM ride_sources hs
                             WHERE hs.activity_id = ?1 AND hs.kind <> ?2 AND ",
            live_holder_sql!("hs"),
            ")
                 OR EXISTS (SELECT 1 FROM ride_originals ho
                             WHERE ho.activity_id = ?1 AND ho.source <> ?2)"
        ),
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

/// The rides an earlier rule kept after intervals.icu deleted them: every
/// holder is a departed intervals.icu one, and the only original kept is the
/// one intervals.icu gave. Nothing else holds them and nothing can send them
/// again, and they are no census candidate since no holder is connected.
/// Only a holder under the account now connected (or an unnamed one) counts as
/// a census departure: a holder stamped gone because another account replaced
/// its own is still upstream under that account, and no census read for the
/// connected account says anything about it.
pub(crate) const DEPARTED_INTERVALS_ONLY_SQL: &str = "
    SELECT DISTINCT rs.activity_id FROM ride_sources rs
    WHERE rs.kind = 'intervals' AND rs.gone_at IS NOT NULL
      AND rs.activity_id NOT LIKE 'demo-%'
      AND NOT EXISTS (SELECT 1 FROM ride_sources r
                      WHERE r.activity_id = rs.activity_id AND r.kind = 'intervals'
                        AND r.account_ref <> ''
                        AND EXISTS (SELECT 1 FROM library_sources ls
                                    WHERE ls.kind = 'intervals'
                                      AND ls.account_ref IS NOT NULL AND ls.account_ref <> ''
                                      AND ls.account_ref <> r.account_ref))
      AND NOT EXISTS (SELECT 1 FROM ride_sources o
                      WHERE o.activity_id = rs.activity_id AND o.gone_at IS NULL)
      AND EXISTS (SELECT 1 FROM ride_originals ro
                  WHERE ro.activity_id = rs.activity_id AND ro.source = 'intervals')
      AND NOT EXISTS (SELECT 1 FROM ride_originals ro
                      WHERE ro.activity_id = rs.activity_id AND ro.source <> 'intervals')
    ORDER BY rs.activity_id";

/// Stamp the intervals.icu holder of `activity_id` gone: the census no longer
/// names it. The row stays, so the ride is no longer a candidate, refillable
/// or named upstream, and the `intervals_id` columns it cached are cleared.
pub fn depart_intervals_claim(conn: &Connection, activity_id: &str, now: i64) -> SqlResult<bool> {
    let changed = conn.execute(
        "UPDATE ride_sources SET gone_at = ?3
         WHERE activity_id = ?1 AND kind = ?2 AND gone_at IS NULL",
        params![activity_id, SourceKind::Intervals, now],
    )?;
    Ok(changed > 0)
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

/// The Garmin activity ids of the rides merged away into another, read from
/// the keys they held before the merge.
pub fn merged_garmin_ids(conn: &Connection) -> SqlResult<Vec<i64>> {
    let gone = conn
        .prepare_cached("SELECT gone_key FROM merged_rides")?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(gone
        .iter()
        .filter_map(|key| super::origin::garmin_id_of_source_key(key))
        .collect())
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
