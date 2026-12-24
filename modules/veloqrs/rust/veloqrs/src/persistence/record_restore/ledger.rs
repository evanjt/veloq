//! What a restore still owes: the ride references it keeps, the rides each
//! source owes, and the rows not yet placed.

use super::*;

pub(super) fn id_set_from_conn(conn: &Connection, key: &str) -> Result<BTreeSet<String>, String> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = ?", [key], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) if !raw.is_empty() => {
            serde_json::from_str(&raw).map_err(|e| format!("Unreadable {key}: {e}"))
        }
        _ => Ok(BTreeSet::new()),
    }
}

/// The references still waiting for a row, by the key the record used.
pub(super) fn ride_refs_from_conn(conn: &Connection) -> Result<BTreeMap<String, RideRef>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [RIDES_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) if !raw.is_empty() => {
            serde_json::from_str(&raw).map_err(|e| format!("Unreadable {RIDES_KEY}: {e}"))
        }
        _ => Ok(BTreeMap::new()),
    }
}

/// What the library holds of rides and their sources, as far as a reference
/// could be found by: how many rows and the newest of each. It moves whenever
/// a ride or a holder is stored.
pub(super) fn arrivals_stamp(conn: &Connection) -> Result<String, String> {
    conn.query_row(
        "SELECT (SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0) FROM activities)
             || '/' || (SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0)
                            || ':' || IFNULL(MAX(updated_at), 0) FROM activity_bodies)
             || '/' || (SELECT COUNT(*) || ':' || IFNULL(MAX(rowid), 0)
                            || ':' || IFNULL(MAX(first_seen), 0) FROM ride_sources)",
        [],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Whether a ride is stored under `key`, with a track or without one.
pub(crate) fn ride_stored(conn: &Connection, key: &str) -> Result<bool, String> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
             OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
    )
    .and_then(|mut statement| statement.query_row([key], |row| row.get(0)))
    .map_err(|e| e.to_string())
}

/// The payload with a reference for every key its `upstream_ids` names and its
/// `rides` does not: one intervals.icu holder, as a record written before the
/// references knew the ride by.
pub(super) fn with_upstream_refs(mut payload: RecordPayload) -> RecordPayload {
    let account = payload.athlete_id.clone().unwrap_or_default();
    for (key, id) in std::mem::take(&mut payload.upstream_ids) {
        payload.rides.entry(key).or_insert_with(|| RideRef {
            holders: vec![HolderRef {
                kind: SourceKind::Intervals,
                account_ref: account.clone(),
                upstream_ref: id,
            }],
            ..RideRef::default()
        });
    }
    payload
}

/// The intervals.icu ids a reference names.
pub(super) fn intervals_refs(reference: &RideRef) -> impl Iterator<Item = &str> {
    reference
        .holders
        .iter()
        .filter(|holder| holder.kind == SourceKind::Intervals)
        .map(|holder| holder.upstream_ref.as_str())
}

/// What a restore owes the ride a record names that this library does not hold.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Owed {
    /// Ask intervals.icu for this id.
    Fetch(String),
    /// Wait for the Garmin backfill to store it.
    Garmin,
    /// No request is spent. The ride waits for what follows the record, and
    /// the settling pass marks it unavailable.
    Nothing,
}

/// The account the library's enabled intervals.icu source is connected as,
/// none while no such source is enabled.
pub(super) fn intervals_account(conn: &Connection) -> Result<Option<String>, String> {
    source_account(conn, SourceKind::Intervals)
}

pub(super) fn source_account(
    conn: &Connection,
    kind: SourceKind,
) -> Result<Option<String>, String> {
    let enabled: Option<Option<String>> = conn
        .query_row(
            "SELECT account_ref FROM library_sources WHERE kind = ?1 AND enabled = 1",
            [kind],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(enabled.map(Option::unwrap_or_default))
}

/// Whether `holder` is one a connected source serves: its source is enabled
/// under the holder's account, and the library has not stamped it gone.
pub(super) fn holder_serves(conn: &Connection, holder: &HolderRef) -> Result<bool, String> {
    let Some(account) = source_account(conn, holder.kind)? else {
        return Ok(false);
    };
    if !holder.account_ref.is_empty() && holder.account_ref != account {
        return Ok(false);
    }
    let gone: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM ride_sources
                 WHERE kind = ?1 AND account_ref = ?2 AND upstream_ref = ?3
                   AND gone_at IS NOT NULL)",
            params![holder.kind, holder.account_ref, holder.upstream_ref],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(!gone)
}

/// What a restore owes the missing ride `key`, read from its reference.
///
/// A connected intervals.icu holder is asked for by its own id, whatever key
/// the ride was stored under. A Garmin holder, or a Garmin key, waits for the
/// backfill while Garmin is connected. A key with no reference falls to the key's
/// shape: an intervals.icu key is owed while that source is connected.
pub(super) fn owes(
    conn: &Connection,
    key: &str,
    reference: Option<&RideRef>,
) -> Result<Owed, String> {
    let Some(reference) = reference else {
        if names_upstream_activity(key) && intervals_account(conn)?.is_some() {
            return Ok(Owed::Fetch(key.to_string()));
        }
        return garmin_owed(conn, garmin_id_of_source_key(key).is_some());
    };
    for holder in &reference.holders {
        if holder.kind == SourceKind::Intervals && holder_serves(conn, holder)? {
            return Ok(Owed::Fetch(holder.upstream_ref.clone()));
        }
    }
    let garmin_held = garmin_id_of_source_key(key).is_some()
        || reference
            .holders
            .iter()
            .any(|holder| holder.kind == SourceKind::Garmin);
    garmin_owed(conn, garmin_held)
}

pub(super) fn garmin_owed(conn: &Connection, garmin_held: bool) -> Result<Owed, String> {
    Ok(
        if garmin_held && source_account(conn, SourceKind::Garmin)?.is_some() {
            Owed::Garmin
        } else {
            Owed::Nothing
        },
    )
}

/// Name, in a record row, each key that `moves` maps by the row it was found
/// as. A strength session's `intervals_id` is the ride's id upstream rather
/// than its key here, so it stays.
pub(super) fn rekey_row(
    row: &mut RecordRow,
    moves: &BTreeMap<String, String>,
) -> Result<(), String> {
    let upstream = (row.table == "strength_sessions")
        .then(|| row.values.get("intervals_id").cloned())
        .flatten();
    let mut value = serde_json::to_value(&*row).map_err(|e| e.to_string())?;
    for_each_activity_key(&mut value, &mut |key| {
        if let Some(to) = moves.get(key.as_str()) {
            key.clone_from(to);
        }
    });
    *row = serde_json::from_value(value).map_err(|e| e.to_string())?;
    if let Some(upstream) = upstream {
        row.values.insert("intervals_id".to_string(), upstream);
    }
    Ok(())
}

/// Refuse a record of another athlete than this library's, counting the
/// account signed in among the library's where the caller has one.
pub(crate) fn check_record_athlete_from_conn(
    conn: &Connection,
    record: &Accounts,
    signed_in: Option<&str>,
) -> Result<(), String> {
    record_account_from_conn(conn, record, signed_in).map(drop)
}

/// How the accounts `record` names meet this library's, counting the account
/// signed in among the library's where the caller has one. A record of another
/// athlete is refused, as `check_record_athlete_from_conn` refuses it.
pub(crate) fn record_account_from_conn(
    conn: &Connection,
    record: &Accounts,
    signed_in: Option<&str>,
) -> Result<identity::RecordAccount, String> {
    let mut held = identity::held_accounts(conn).map_err(|e| e.to_string())?;
    identity::add_account(&mut held, SourceKind::Intervals, signed_in);
    identity::account_match(&held, record)
        .ok_or_else(|| "Record belongs to another athlete".to_string())
}

pub(super) fn paused_import_from_conn(conn: &Connection) -> Result<Option<RecordPayload>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [PAUSED_IMPORT_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    raw.map(|raw| serde_json::from_str(&raw).map_err(|e| format!("Unreadable paused import: {e}")))
        .transpose()
}

/// The accounts a paused import names, for the signed-in check before it
/// resumes.
pub(crate) fn paused_import_accounts_from_conn(conn: &Connection) -> Result<Accounts, String> {
    Ok(paused_import_from_conn(conn)?
        .map(|paused| identity::record_accounts(paused.athlete_id.as_deref(), &paused.entries))
        .unwrap_or_default())
}

/// The records waiting to be placed. A row an earlier build kept for a table
/// that does not travel is left out, so it is neither listed nor placed.
pub(super) fn pending_record_rows_from_conn(conn: &Connection) -> Result<Vec<RecordRow>, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            [PENDING_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match raw {
        Some(raw) => serde_json::from_str::<Vec<RecordRow>>(&raw)
            .map(|rows| {
                rows.into_iter()
                    .filter(|row| super::super::record_backup::travels(&row.table))
                    .collect()
            })
            .map_err(|e| format!("Unreadable pending record: {e}")),
        None => Ok(Vec::new()),
    }
}

/// Backup-settings read on a pooled SQLite connection.
pub(crate) fn unplaced_records_from_conn(conn: &Connection) -> Result<Vec<UnplacedRecord>, String> {
    let mut records = Vec::new();
    if paused_import_from_conn(conn)?.is_some() {
        records.push(UnplacedRecord {
            kind: "import".to_string(),
            name: None,
            reason: "import_paused".to_string(),
        });
    }
    let unavailable = id_set_from_conn(conn, UNAVAILABLE_KEY)?;
    for row in pending_record_rows_from_conn(conn)? {
        if is_number_row(&row) {
            continue;
        }
        let missing = match row
            .ground
            .as_ref()
            .and_then(|ground| ground.rep_activity_id.as_deref())
        {
            Some(id) => conn
                .query_row(
                    "SELECT 1 FROM gps_tracks WHERE activity_id = ?",
                    [id],
                    |_| Ok(()),
                )
                .optional()
                .map_err(|e| e.to_string())?
                .is_none()
                .then_some(id),
            None => None,
        };
        records.push(UnplacedRecord {
            kind: row.table,
            name: string(&row.values, "name")
                .or_else(|| string(&row.values, "custom_name"))
                .map(str::to_owned),
            reason: match missing {
                Some(id) if unavailable.contains(id) => "activity_unavailable",
                Some(_) => "activity_pending",
                None => "ground_not_detected",
            }
            .to_string(),
        });
    }
    records.extend(
        sections::named::compute::compute_overlay(conn)
            .corridors
            .into_iter()
            .filter(|corridor| {
                corridor.section_id.is_none()
                    && corridor.intent_id.starts_with(RESTORED_INTENT_PREFIX)
            })
            .map(|corridor| UnplacedRecord {
                kind: "name".to_string(),
                name: Some(corridor.name),
                reason: "ground_not_detected".to_string(),
            }),
    );
    Ok(records)
}
