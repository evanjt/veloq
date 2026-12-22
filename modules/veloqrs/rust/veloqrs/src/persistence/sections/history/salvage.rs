//! Carrying rows out of a quarantined database: table by table, the declared
//! records, and the kept rides with their originals.

use super::*;

/// Copy the rows `select` yields from `src` into `dst` with `insert`, one
/// at a time, skipping any row that fails to read or write. Returns the
/// rows written.
pub(super) fn salvage_rows(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    select: &str,
    insert: &str,
    columns: usize,
) -> usize {
    let Ok(mut stmt) = src.prepare(select) else {
        return 0;
    };
    let rows = stmt.query_map([], |row| {
        (0..columns)
            .map(|i| row.get::<_, rusqlite::types::Value>(i))
            .collect::<Result<Vec<_>, _>>()
    });
    let Ok(rows) = rows else { return 0 };
    let mut written = 0;
    for values in rows.flatten() {
        if dst
            .execute(insert, rusqlite::params_from_iter(values.iter()))
            .is_ok()
        {
            written += 1;
        }
    }
    written
}

/// The columns a table carries in BOTH databases, in the destination's order.
/// A quarantined file is one that failed to open or migrate, so its shape can
/// lag the fresh schema by any number of versions; a fixed column list would
/// salvage nothing at all from it.
pub(super) fn shared_columns(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
) -> Vec<String> {
    let names = |conn: &rusqlite::Connection| -> Vec<String> {
        let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(1)) else {
            return Vec::new();
        };
        rows.flatten().collect()
    };
    let source: std::collections::BTreeSet<String> = names(src).into_iter().collect();
    names(dst)
        .into_iter()
        .filter(|c| source.contains(c))
        .collect()
}

/// Copy readable rows of one table across on the shared columns, `filter`
/// narrowing which rows qualify. Returns how many landed.
pub(super) fn salvage_table(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    filter: &str,
) -> usize {
    let columns = shared_columns(src, dst, table);
    if columns.is_empty() {
        return 0;
    }
    let list = columns.join(", ");
    let placeholders = question_marks(columns.len());
    salvage_rows(
        src,
        dst,
        &format!("SELECT {list} FROM {table} {filter}"),
        &format!("INSERT OR IGNORE INTO {table} ({list}) VALUES ({placeholders})"),
        columns.len(),
    )
}

pub(super) fn salvage_declared_records(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> std::collections::BTreeMap<&'static str, usize> {
    let mut records = std::collections::BTreeMap::new();
    for class in [
        crate::persistence::tables::TableClass::Record,
        crate::persistence::tables::TableClass::Identity,
        crate::persistence::tables::TableClass::Device,
    ] {
        for table in crate::persistence::tables::tables_of(class) {
            records.insert(table, salvage_table(src, dst, table, ""));
        }
    }
    records
}

/// The settings an athlete chose and nothing else rebuilds: the record's own
/// internal choices, the export home, and the backup folder, switches and
/// scopes. Library state (cursors, stamps, caches) is left behind.
fn chosen_setting_keys() -> Vec<&'static str> {
    use crate::persistence::seal::scope_choice::{ACTIVITY_SCOPE_KEY, WELLNESS_SCOPE_KEY};
    let mut keys: Vec<&'static str> =
        crate::persistence::record_backup::record_internal_settings().collect();
    keys.extend(crate::persistence::record_backup::EXPORT_HOME);
    keys.extend([
        "__backup_folder",
        "__backup_folder_name",
        "__backup_folder_off",
        ACTIVITY_SCOPE_KEY,
        WELLNESS_SCOPE_KEY,
    ]);
    keys
}

/// Carry the athlete's choices out of `settings`. Answers the rows written and
/// whether the table could be read at all: an unreadable table says nothing
/// about a missing radius, which reads as no trim.
pub(super) fn salvage_settings(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> (usize, bool) {
    let readable = src
        .query_row("SELECT COUNT(*) FROM settings", [], |row| {
            row.get::<_, i64>(0)
        })
        .is_ok();
    if !readable {
        return (0, true);
    }
    let list = chosen_setting_keys()
        .iter()
        .map(|key| format!("'{key}'"))
        .collect::<Vec<_>>()
        .join(", ");
    let written = salvage_table(src, dst, "settings", &format!("WHERE key IN ({list})"));
    (written, false)
}

/// The ride-keyed table a derived clear empties whole rather than per ride, so
/// the next detect sees every kept ride again.
pub(super) const RIDE_TABLES_CLEARED_WHOLE: &[&str] = &["processed_activities"];

/// A row of a ride-keyed identity table names a ride the fresh database holds
/// nothing of: no catalogue row, no body and no original.
pub(super) const UNHELD_RIDE: &str = "activity_id NOT IN (SELECT id FROM activities)
     AND activity_id NOT IN (SELECT activity_id FROM activity_bodies)
     AND activity_id NOT IN (SELECT activity_id FROM ride_originals)";

/// What a quarantine did with the rides no source serves again.
#[derive(Debug, Default, Clone, Copy)]
pub(super) struct RideSalvage {
    pub(super) carried: usize,
    pub(super) lost: usize,
}

/// Carry across every ride a derived clear keeps, the complement of
/// `CLEAR_DROPPABLE_SQL`, and let go of every source a fresh database no
/// longer holds a ride for.
///
/// A ride read from a file or recorded on the phone has no upstream to refill
/// it, so its catalogue row comes across with every row the declaration keys
/// on it, as a derived clear leaves them. A ride whose catalogue row could not
/// be read keeps only its original, which the Identity salvage already
/// carried, for the rebuild from originals. Runs after the Identity tables
/// and the athlete's sections are in the fresh database: the rule reads
/// `ride_originals` there, and the members of a carried ride on a salvaged
/// section have both their parents.
pub(super) fn salvage_kept_rides(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> RideSalvage {
    let carried = carry_kept_rides(src, dst) + originals_owed_a_rebuild(dst);
    let _ = src.execute_batch("DROP TABLE IF EXISTS temp.salvage_kept");
    let _ = dst.execute_batch("DROP TABLE IF EXISTS temp.salvage_catalogue");
    RideSalvage {
        carried,
        lost: release_unheld_rides(dst),
    }
}

/// The rides the rebuild from originals will store: held by an original or a
/// recording's file, with no catalogue row or body carried for them.
pub(crate) fn originals_owed_a_rebuild(dst: &rusqlite::Connection) -> usize {
    let held = |key: &str| {
        dst.query_row(
            "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
                 OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
            params![key],
            |row| row.get::<_, bool>(0),
        )
        .unwrap_or(false)
    };
    crate::net::import::rebuild::owed_keys(dst)
        .map_or(0, |keys| keys.iter().filter(|key| !held(key)).count())
}

/// Read each ride `table` lists, keyed by `key`, with its intervals.icu link
/// when the file's shape has one, into `temp.salvage_catalogue` on `dst`.
/// Answers whether every row read: a table that broke off part way may have
/// lost any row, so its silence about a ride says nothing.
pub(super) fn read_catalogue(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    key: &str,
) -> bool {
    let link = if shared_columns(src, dst, table)
        .iter()
        .any(|c| c == "intervals_id")
    {
        "intervals_id"
    } else {
        "NULL"
    };
    let Ok(mut stmt) = src.prepare(&format!("SELECT {key}, {link} FROM {table}")) else {
        return false;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
    }) else {
        return false;
    };
    let mut whole = true;
    for row in rows {
        match row {
            Ok((id, intervals_id)) => {
                let _ = dst.execute(
                    "INSERT OR IGNORE INTO temp.salvage_catalogue (id, intervals_id) VALUES (?1, ?2)",
                    params![id, intervals_id],
                );
            }
            Err(_) => whole = false,
        }
    }
    whole
}

/// Copy the kept rides and every row keyed on them. Returns the rides that
/// arrived with a catalogue row or a body.
pub(super) fn carry_kept_rides(src: &rusqlite::Connection, dst: &rusqlite::Connection) -> usize {
    use crate::persistence::tables::{TableClass, declared_tables};
    if dst
        .execute_batch(
            "CREATE TEMP TABLE IF NOT EXISTS salvage_catalogue
                 (id TEXT PRIMARY KEY, intervals_id TEXT);
             DELETE FROM temp.salvage_catalogue;",
        )
        .is_err()
    {
        return 0;
    }
    // A ride without a track has a body and no catalogue row, which is also
    // what a ride whose catalogue row was lost looks like. Only a catalogue
    // that read whole tells the two apart.
    if read_catalogue(src, dst, "activities", "id") {
        read_catalogue(src, dst, "activity_bodies", "activity_id");
    }
    let kept: Vec<String> = {
        let Ok(mut stmt) = dst.prepare(&format!(
            "SELECT a.id FROM temp.salvage_catalogue a WHERE NOT {}",
            crate::persistence::ride_sources::CLEAR_DROPPABLE_SQL
        )) else {
            return 0;
        };
        let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(0)) else {
            return 0;
        };
        rows.flatten().collect()
    };
    if kept.is_empty()
        || src
            .execute_batch(
                "CREATE TEMP TABLE IF NOT EXISTS salvage_kept (id TEXT PRIMARY KEY);
                 DELETE FROM temp.salvage_kept;",
            )
            .is_err()
    {
        return 0;
    }
    for id in &kept {
        let _ = src.execute(
            "INSERT OR IGNORE INTO temp.salvage_kept (id) VALUES (?1)",
            params![id],
        );
    }
    // The catalogue first: the track and the rows that cascade from it
    // name it as their parent.
    let keyed = |table: &str| {
        shared_columns(src, dst, table)
            .iter()
            .any(|c| c == "activity_id")
    };
    let children = declared_tables()
        .iter()
        .filter(|t| matches!(t.class, TableClass::Mirror | TableClass::Derived))
        .filter(|t| t.name != "activities" && !RIDE_TABLES_CLEARED_WHOLE.contains(&t.name))
        .map(|t| t.name)
        .filter(|name| keyed(name));
    salvage_table(
        src,
        dst,
        "activities",
        "WHERE id IN (SELECT id FROM temp.salvage_kept)",
    );
    for table in children {
        salvage_table(
            src,
            dst,
            table,
            "WHERE activity_id IN (SELECT id FROM temp.salvage_kept)",
        );
    }
    // What the catalogue wipe of a derived clear leaves of a kept ride: the
    // laps and records on the sections that stand, and the attempts the
    // athlete took out of a route, which the next regroup puts back.
    if let Err(error) = dst.execute_batch(
        "DELETE FROM section_activities WHERE section_id NOT IN (SELECT id FROM sections);
         DELETE FROM activity_indicators WHERE target_id NOT IN (SELECT id FROM sections);
         DELETE FROM activity_matches WHERE excluded = 0;",
    ) {
        log::warn!(
            "veloqrs: [salvage] could not settle the carried rides' catalogue rows: {error}"
        );
    }
    if let Err(error) = crate::persistence::schema::recompute_all_heatmap(dst) {
        log::warn!(
            "veloqrs: [salvage] could not count the carried rides into the heatmap: {error}"
        );
    }
    kept.iter()
        .filter(|id| {
            dst.query_row(
                "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)
                     OR EXISTS (SELECT 1 FROM activity_bodies WHERE activity_id = ?1)",
                params![id],
                |row| row.get::<_, bool>(0),
            )
            .unwrap_or(false)
        })
        .count()
}

/// Drop every source, identity and import row naming a ride the fresh database
/// holds nothing of, so a sync fetches a synced ride again and an import
/// takes the file of a lost one. Returns the rides read from a file that were
/// lost this way.
pub(super) fn release_unheld_rides(dst: &rusqlite::Connection) -> usize {
    let lost = dst
        .query_row(
            &format!(
                "SELECT COUNT(DISTINCT activity_id) FROM ride_sources
                  WHERE kind = ?1 AND {UNHELD_RIDE}"
            ),
            params![crate::persistence::SourceKind::Files],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0);
    for table in ["ride_sources", "ride_identity", "import_seen"] {
        if let Err(error) = dst.execute(
            &format!("DELETE FROM {table} WHERE activity_id IS NOT NULL AND {UNHELD_RIDE}"),
            [],
        ) {
            log::warn!(
                "veloqrs: [salvage] could not release the {table} rows of lost rides: {error}"
            );
        }
    }
    usize::try_from(lost).unwrap_or(0)
}
