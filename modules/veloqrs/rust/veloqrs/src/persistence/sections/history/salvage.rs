//! Carrying rows out of a quarantined database: table by table, the declared
//! records, and the kept rides with their originals.

use super::*;

/// What one read of a table got: the rows it read and the keys it could not.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(super) struct Reading {
    pub(super) read: usize,
    pub(super) unread: usize,
}

thread_local! {
    /// Whether a write of the salvage on this thread was refused for want of
    /// space. A row read and not written is a row lost, and the fresh file
    /// cannot say so itself, so the salvage keeps the fact beside its writes.
    static STORAGE_FULL: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Forget an earlier salvage's refusal on this thread.
pub(super) fn begin_writes() {
    STORAGE_FULL.with(|full| full.set(false));
}

/// Whether a write since `begin_writes` ran out of space.
pub(super) fn writes_ran_out_of_space() -> bool {
    STORAGE_FULL.with(std::cell::Cell::get)
}

/// The one place a salvage write's result is read: a failure for want of
/// space is kept for `writes_ran_out_of_space`, any other is the row's own.
fn noting_full<T>(written: rusqlite::Result<T>) -> Option<T> {
    match written {
        Ok(value) => Some(value),
        Err(error) => {
            if crate::persistence::is_disk_full(&error) {
                STORAGE_FULL.with(|full| full.set(true));
            }
            None
        }
    }
}

/// The first rowid at or above `from`, or none past the last row. An error
/// means the page that holds that key range cannot be read.
fn next_key(stmt: &mut rusqlite::Statement<'_>, from: i64) -> rusqlite::Result<Option<i64>> {
    stmt.query_row([from], |row| row.get::<_, i64>(0))
        .map(Some)
        .or_else(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            other => Err(other),
        })
}

/// The owner of reading a table that may be damaged. A single scan ends at
/// the first unreadable page and drops every row after it, so each row is
/// read on its own statement, by key, and one that fails is skipped. Where
/// the key walk itself fails, the walk resumes at the first key above the
/// damaged range, found by doubling the step and then halving it. Calls
/// `each` with the `columns` values of every row that reads and satisfies
/// `condition` (empty for all rows).
///
/// A table without a rowid has no key to walk and is read by one scan.
pub(super) fn read_rows(
    src: &rusqlite::Connection,
    table: &str,
    list: &str,
    columns: usize,
    condition: &str,
    each: impl FnMut(Vec<rusqlite::types::Value>),
) -> Reading {
    walk_rows(src, table, list, columns, condition, i64::MIN, None, each).0
}

/// `read_rows` from the key `from`, stopping once `limit` keys have been
/// looked at. Answers what the read got and the key the next piece starts
/// from, none once the table is read to its end.
#[allow(clippy::too_many_arguments)]
fn walk_rows(
    src: &rusqlite::Connection,
    table: &str,
    list: &str,
    columns: usize,
    condition: &str,
    from: i64,
    limit: Option<usize>,
    mut each: impl FnMut(Vec<rusqlite::types::Value>),
) -> (Reading, Option<i64>) {
    let mut tally = Reading::default();
    let take = |row: &rusqlite::Row<'_>| {
        (0..columns)
            .map(|i| row.get::<_, rusqlite::types::Value>(i))
            .collect::<Result<Vec<_>, _>>()
    };
    let narrowed = if condition.is_empty() {
        String::new()
    } else {
        format!(" AND ({condition})")
    };
    let keyed = src.prepare(&format!(
        "SELECT rowid FROM {table} WHERE rowid >= ?1 ORDER BY rowid LIMIT 1"
    ));
    let one = src.prepare(&format!(
        "SELECT {list} FROM {table} WHERE rowid = ?1{narrowed}"
    ));
    let (Ok(mut keyed), Ok(mut one)) = (keyed, one) else {
        // A table without a rowid is walked by its primary key; one with no
        // key to walk is read by a scan.
        let Some(tally) = walk_by_primary_key(src, table, list, columns, condition, &mut each)
        else {
            return (scan_rows(src, table, list, columns, condition, each), None);
        };
        return (tally, None);
    };
    let mut from = from;
    let mut looked = 0usize;
    loop {
        if limit.is_some_and(|limit| looked >= limit) {
            return (tally, Some(from));
        }
        looked += 1;
        match next_key(&mut keyed, from) {
            Ok(None) => break,
            Ok(Some(key)) => {
                match one.query_row([key], take) {
                    Ok(values) => {
                        tally.read += 1;
                        each(values);
                    }
                    Err(rusqlite::Error::QueryReturnedNoRows) => {}
                    Err(_) => tally.unread += 1,
                }
                let Some(above) = key.checked_add(1) else {
                    break;
                };
                from = above;
            }
            Err(_) => {
                tally.unread += 1;
                match first_readable_key(&mut keyed, from) {
                    Some(above) => from = above,
                    None => break,
                }
            }
        }
    }
    (tally, None)
}

/// The lowest start above `failed` from which the key walk reads again, or
/// none when nothing above it does.
fn first_readable_key(keyed: &mut rusqlite::Statement<'_>, failed: i64) -> Option<i64> {
    first_readable(failed.into(), i128::from(i64::MAX), |key| {
        i64::try_from(key).is_ok_and(|key| next_key(keyed, key).is_ok())
    })
    .and_then(|key| i64::try_from(key).ok())
}

/// The lowest position above `failed`, up to `ceiling`, at which `readable`
/// holds, found by doubling the step and then halving it. Reads are monotone:
/// a damaged range ends and what lies past it reads.
fn first_readable(
    failed: i128,
    ceiling: i128,
    mut readable: impl FnMut(i128) -> bool,
) -> Option<i128> {
    let mut low = failed;
    let mut step: i128 = 1;
    let mut high = loop {
        let probe = low + step;
        if probe > ceiling {
            return None;
        }
        if readable(probe) {
            break probe;
        }
        low = probe;
        step *= 2;
    };
    while high - low > 1 {
        let mid = low + (high - low) / 2;
        if readable(mid) {
            high = mid;
        } else {
            low = mid;
        }
    }
    Some(high)
}

/// The day number of an ISO date, and the date of a day number.
fn day_number(text: &str) -> Option<i128> {
    use chrono::Datelike;
    chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .ok()
        .map(|day| i128::from(day.num_days_from_ce()))
}

fn day_text(number: i128) -> Option<String> {
    i32::try_from(number)
        .ok()
        .and_then(chrono::NaiveDate::from_num_days_from_ce_opt)
        .map(|day| day.format("%Y-%m-%d").to_string())
}

/// The last day number a date key is walked to, 9999-12-31.
const LAST_DAY: i128 = 3_652_059;

/// The primary key columns of `table`, in key order.
fn primary_key_of(src: &rusqlite::Connection, table: &str) -> Vec<String> {
    src.prepare("SELECT name FROM pragma_table_info(?1) WHERE pk > 0 ORDER BY pk")
        .and_then(|mut stmt| {
            stmt.query_map([table], |row| row.get::<_, String>(0))
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default()
}

/// Read a table that has no rowid by its primary key, one row to a statement,
/// so a damaged page costs the rows on it and not every row after it. A key
/// walk that fails resumes at the first day above the damage when the first
/// key column holds ISO dates; any other key stops there, as a scan does.
/// `None` when the table has no primary key to walk.
fn walk_by_primary_key(
    src: &rusqlite::Connection,
    table: &str,
    list: &str,
    columns: usize,
    condition: &str,
    each: &mut impl FnMut(Vec<rusqlite::types::Value>),
) -> Option<Reading> {
    use rusqlite::types::Value;
    let keys = primary_key_of(src, table);
    if keys.is_empty() {
        return None;
    }
    let key_list = keys.join(", ");
    let narrowed = if condition.is_empty() {
        String::new()
    } else {
        format!(" AND ({condition})")
    };
    let select = format!("SELECT {list}, {key_list} FROM {table}");
    let marks = question_marks(keys.len());
    let mut first = src
        .prepare(&format!(
            "{select} WHERE 1{narrowed} ORDER BY {key_list} LIMIT 1"
        ))
        .ok()?;
    let mut after = src
        .prepare(&format!(
            "{select} WHERE ({key_list}) > ({marks}){narrowed} ORDER BY {key_list} LIMIT 1"
        ))
        .ok()?;
    let mut from = src
        .prepare(&format!(
            "{select} WHERE {} >= ?1{narrowed} ORDER BY {key_list} LIMIT 1",
            keys[0]
        ))
        .ok()?;
    let width = keys.len();
    let read = |stmt: &mut rusqlite::Statement<'_>,
                params: &[Value]|
     -> rusqlite::Result<Option<(Vec<Value>, Vec<Value>)>> {
        let got = stmt.query_row(rusqlite::params_from_iter(params.iter()), |row| {
            (0..columns + width)
                .map(|i| row.get::<_, Value>(i))
                .collect::<Result<Vec<_>, _>>()
        });
        match got {
            Ok(mut all) => {
                let key = all.split_off(columns);
                Ok(Some((all, key)))
            }
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(error) => Err(error),
        }
    };
    let mut tally = Reading::default();
    let mut last: Option<Vec<Value>> = None;
    let mut step = read(&mut first, &[]);
    loop {
        match step {
            Ok(None) => break,
            Ok(Some((values, key))) => {
                tally.read += 1;
                each(values);
                step = read(&mut after, &key);
                last = Some(key);
            }
            Err(_) => {
                tally.unread += 1;
                let anchor = match &last {
                    Some(key) => match key.first() {
                        Some(Value::Text(text)) => day_number(text),
                        _ => None,
                    },
                    None => day_number("0001-01-01"),
                };
                let Some(anchor) = anchor else { break };
                let Some(start) = first_readable(anchor, LAST_DAY, |number| {
                    day_text(number).is_some_and(|day| read(&mut from, &[Value::Text(day)]).is_ok())
                }) else {
                    break;
                };
                let Some(day) = day_text(start) else { break };
                step = read(&mut from, &[Value::Text(day)]);
            }
        }
    }
    Some(tally)
}

fn scan_rows(
    src: &rusqlite::Connection,
    table: &str,
    list: &str,
    columns: usize,
    condition: &str,
    mut each: impl FnMut(Vec<rusqlite::types::Value>),
) -> Reading {
    let filter = if condition.is_empty() {
        String::new()
    } else {
        format!(" WHERE {condition}")
    };
    let Ok(mut stmt) = src.prepare(&format!("SELECT {list} FROM {table}{filter}")) else {
        return Reading { read: 0, unread: 1 };
    };
    let Ok(rows) = stmt.query_map([], |row| {
        (0..columns)
            .map(|i| row.get::<_, rusqlite::types::Value>(i))
            .collect::<Result<Vec<_>, _>>()
    }) else {
        return Reading { read: 0, unread: 1 };
    };
    let mut tally = Reading::default();
    for row in rows {
        match row {
            Ok(values) => {
                tally.read += 1;
                each(values);
            }
            Err(_) => {
                tally.unread += 1;
                break;
            }
        }
    }
    tally
}

/// Copy the rows of `table` that satisfy `condition` from `src` into `dst`
/// with `insert`, skipping any row that fails to write. Answers the rows
/// written and what the read got.
pub(super) fn salvage_rows(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    list: &str,
    condition: &str,
    insert: &str,
    columns: usize,
) -> (usize, Reading) {
    let mut written = 0;
    let reading = read_rows(src, table, list, columns, condition, |values| {
        if noting_full(dst.execute(insert, rusqlite::params_from_iter(values.iter()))).is_some() {
            written += 1;
        }
    });
    if reading.unread > 0 {
        log::warn!(
            "veloqrs: [salvage] {table}: read {} rows, could not read {} keys",
            reading.read,
            reading.unread
        );
    }
    (written, reading)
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

/// Copy readable rows of one table across on the shared columns, `condition`
/// narrowing which rows qualify. Returns how many landed.
pub(super) fn salvage_table(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    condition: &str,
) -> usize {
    salvage_table_read(src, dst, table, condition).0
}

/// `salvage_table`, with what the read of the source got.
pub(super) fn salvage_table_read(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    condition: &str,
) -> (usize, Reading) {
    let columns = shared_columns(src, dst, table);
    if columns.is_empty() {
        return (0, Reading::default());
    }
    let list = columns.join(", ");
    let placeholders = question_marks(columns.len());
    salvage_rows(
        src,
        dst,
        table,
        &list,
        condition,
        &format!("INSERT OR IGNORE INTO {table} ({list}) VALUES ({placeholders})"),
        columns.len(),
    )
}

/// Copy every Record, Identity and Device table. Answers, per table, the rows
/// written and what the read got.
pub(super) fn salvage_declared_records(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> std::collections::BTreeMap<&'static str, (usize, Reading)> {
    let mut records = std::collections::BTreeMap::new();
    for class in [
        crate::persistence::tables::TableClass::Record,
        crate::persistence::tables::TableClass::Identity,
        crate::persistence::tables::TableClass::Device,
    ] {
        for table in crate::persistence::tables::tables_of(class) {
            records.insert(table, salvage_table_read(src, dst, table, ""));
        }
    }
    records
}

/// Carry every readable received event across on the shared columns, with
/// its account and departure, and fill the typed columns again through the
/// reader, since a damaged file's columns cannot be trusted. A sync fetches
/// only the connected account's events again, so a removed or replaced
/// account's would be lost. Answers the rows written.
pub(super) fn salvage_received_events(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> usize {
    let table = crate::persistence::calendar_store::TABLE;
    let carried = salvage_table(src, dst, table, "");
    if let Err(error) = crate::persistence::calendar_store::refill_all(dst) {
        log::warn!("veloqrs: [salvage] {table}: could not fill the columns: {error}");
    }
    carried
}

/// The settings the backup does not carry by its own rule and a rebuild still
/// keeps: the export home, the backup folder, switches and scopes, and the
/// restored records still waiting for their activity, which are library state
/// to a backup but hold work the rebuild would otherwise forget.
fn kept_setting_keys() -> Vec<&'static str> {
    use crate::persistence::record_restore::{
        OWED_KEY, PAUSED_IMPORT_KEY, PENDING_KEY, RIDES_KEY, UNAVAILABLE_KEY,
    };
    use crate::persistence::seal::scope_choice::{ACTIVITY_SCOPE_KEY, WELLNESS_SCOPE_KEY};
    let mut keys: Vec<&'static str> = crate::persistence::record_backup::EXPORT_HOME.to_vec();
    keys.extend([
        "__backup_folder",
        "__backup_folder_name",
        "__backup_folder_off",
        ACTIVITY_SCOPE_KEY,
        WELLNESS_SCOPE_KEY,
        PENDING_KEY,
        OWED_KEY,
        UNAVAILABLE_KEY,
        PAUSED_IMPORT_KEY,
        RIDES_KEY,
    ]);
    keys
}

/// Whether a rebuild carries the setting under `key`: whatever a backup
/// carries, so the two share one rule, and the keys the rebuild keeps besides.
/// Cursors, stamps and the library's own id stay behind.
fn carried_by_rebuild(key: &str, kept: &[&str]) -> bool {
    kept.contains(&key) || crate::persistence::record_backup::is_record_setting(key)
}

/// Carry the athlete's choices out of `settings`. Answers the rows written and
/// whether the table could be read at all: an unreadable table says nothing
/// about a missing radius, which reads as no trim.
pub(super) fn salvage_settings(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> (usize, bool) {
    let columns = shared_columns(src, dst, "settings");
    let Some(key_at) = columns.iter().position(|column| column == "key") else {
        return (0, false);
    };
    let list = columns.join(", ");
    let insert = format!(
        "INSERT OR IGNORE INTO settings ({list}) VALUES ({})",
        question_marks(columns.len())
    );
    // The fresh open drew a seed already, and the athlete's own must replace it
    // or the hidden zone around home moves.
    let replace = insert.replacen("INSERT OR IGNORE", "INSERT OR REPLACE", 1);
    let kept = kept_setting_keys();
    let mut written = 0;
    let reading = read_rows(src, "settings", &list, columns.len(), "", |values| {
        let Some(rusqlite::types::Value::Text(key)) = values.get(key_at) else {
            return;
        };
        let sql = if key == crate::persistence::settings_keys::EXPORT_ZONE_SEED {
            &replace
        } else {
            &insert
        };
        if carried_by_rebuild(key, &kept)
            && noting_full(dst.execute(sql, rusqlite::params_from_iter(values.iter()))).is_some()
        {
            written += 1;
        }
    });
    (written, reading.unread > 0)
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
#[derive(Debug, Default, Clone)]
pub(crate) struct RideSalvage {
    pub(crate) carried: usize,
    pub(crate) lost: Vec<LostRide>,
    /// Rows of the tables no sync refills that a catalogue copy could not
    /// read, which only a copy that ran can say.
    pub(crate) unrefillable_unread: usize,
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
        ..RideSalvage::default()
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
    let reading = read_rows(src, table, &format!("{key}, {link}"), 2, "", |values| {
        use rusqlite::types::Value;
        let text = |value: Option<&Value>| match value {
            Some(Value::Text(text)) => Some(text.clone()),
            _ => None,
        };
        if let Some(id) = text(values.first()) {
            noting_full(dst.execute(
                "INSERT OR IGNORE INTO temp.salvage_catalogue (id, intervals_id) VALUES (?1, ?2)",
                params![id, text(values.get(1))],
            ));
        }
    });
    reading.unread == 0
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
        "id IN (SELECT id FROM temp.salvage_kept)",
    );
    for table in children {
        salvage_table(
            src,
            dst,
            table,
            "activity_id IN (SELECT id FROM temp.salvage_kept)",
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
/// takes the file of a lost one. Returns the rides lost this way that no source
/// sends again, read before their rows go: a ride read from a file, recorded
/// on this phone or read from a health store, and held by neither intervals.icu
/// nor Garmin, by start, sport and source.
pub(super) fn release_unheld_rides(dst: &rusqlite::Connection) -> Vec<LostRide> {
    let lost = lost_rides(dst).unwrap_or_default();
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
    lost
}

/// The rides the fresh database holds nothing of, that only this phone's own
/// sources named, newest first. A ride that names several sources is listed
/// under the first of file, recording, health store.
fn lost_rides(dst: &rusqlite::Connection) -> rusqlite::Result<Vec<LostRide>> {
    use crate::persistence::SourceKind;
    let mut named = dst.prepare(&format!(
        "SELECT DISTINCT activity_id, kind FROM ride_sources
          WHERE kind IN (?1, ?2, ?3, ?4) AND {UNHELD_RIDE}
            AND NOT EXISTS (SELECT 1 FROM ride_sources upstream
                             WHERE upstream.activity_id = ride_sources.activity_id
                               AND upstream.kind IN (?5, ?6))"
    ))?;
    let rows = named.query_map(
        params![
            SourceKind::Files,
            SourceKind::Phone,
            SourceKind::HealthConnect,
            SourceKind::AppleHealth,
            SourceKind::Intervals,
            SourceKind::Garmin,
        ],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )?;
    let mut first: std::collections::BTreeMap<String, SourceKind> = Default::default();
    for (key, word) in rows.flatten() {
        let Some(kind) = SourceKind::parse_any(&word) else {
            continue;
        };
        let held = first.entry(key).or_insert(kind);
        if (kind as u8) < (*held as u8) {
            *held = kind;
        }
    }
    let mut lost: Vec<LostRide> = first
        .into_iter()
        .map(|(key, kind)| {
            let identity = |table: &str| {
                dst.query_row(
                    &format!("SELECT start_local, sport FROM {table} WHERE activity_id = ?1"),
                    params![key],
                    |row| {
                        Ok((
                            row.get::<_, Option<i64>>(0)?,
                            row.get::<_, Option<String>>(1)?,
                        ))
                    },
                )
                .ok()
            };
            let kept = dst
                .query_row(
                    "SELECT 1 FROM sqlite_temp_master WHERE name = 'ride_identity_before'",
                    [],
                    |_| Ok(()),
                )
                .is_ok();
            let (start_local, sport) = identity("ride_identity")
                .or_else(|| {
                    kept.then(|| identity("temp.ride_identity_before"))
                        .flatten()
                })
                .unwrap_or((None, None));
            LostRide {
                key,
                source_kind: kind.as_str().to_string(),
                start_local,
                sport,
            }
        })
        .collect();
    lost.sort_by(|a, b| b.start_local.cmp(&a.start_local).then(a.key.cmp(&b.key)));
    Ok(lost)
}

/// What one table's copy got: the rows the fresh file held before the copy
/// began, the rows written, and what the read got.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct TableCopy {
    pub(crate) before: usize,
    pub(crate) written: usize,
    pub(crate) read: usize,
    pub(crate) unread: usize,
}

/// Where the catalogue copy of a library at this build's version stands. It
/// is written with every piece the copy commits, so a copy the process did
/// not finish carries on from the last piece that landed.
#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct CatalogueCopy {
    /// The quarantined file the rows are read from.
    pub(crate) from: String,
    /// The position in `catalogue_tables` of the table being copied.
    pub(crate) table: usize,
    /// The key that table's next piece reads from, none before its first.
    pub(crate) next: Option<i64>,
    /// Each table's copy, by name, counted from before the first piece.
    pub(crate) tables: std::collections::BTreeMap<String, TableCopy>,
}

/// The part a ride's rows in `table` hold, stamped in `ride_parts`.
const PART_HELD_IN: &[(&str, crate::persistence::ride_parts::Part)] = &[
    ("gps_tracks", crate::persistence::ride_parts::Part::Track),
    (
        "activity_streams",
        crate::persistence::ride_parts::Part::Series,
    ),
];

/// The scheduler's bookkeeping, which the carry leaves behind: a backed-off
/// attempt at work on rows that did not survive would hold back the fetch
/// that refills them, and the fresh file's lease generation starts anew.
const NOT_CARRIED: &[&str] = &[
    "job_attempts",
    "job_runs",
    "job_run_log",
    "job_run_items",
    "library_rebuild_losses",
];

/// The rows a ride owes nothing for once its series are dropped: the record
/// of past asks would keep a dropped series out of the queue.
const SERIES_ASKS: &str = "activity_stream_backfill";

/// The tables the catalogue copy brings across, parents first: every synced
/// and derived table but the scheduler's bookkeeping. The records, identity
/// and device rows came across inside the open.
fn catalogue_tables(dst: &rusqlite::Connection) -> Vec<&'static crate::persistence::tables::Table> {
    use crate::persistence::tables::{TableClass, declared_tables};
    parents_first(
        dst,
        declared_tables()
            .iter()
            .filter(|t| matches!(t.class, TableClass::Mirror | TableClass::Derived))
            .filter(|t| !NOT_CARRIED.contains(&t.name))
            .collect(),
    )
}

/// Copy one piece of a library at this build's version into the fresh file:
/// up to `limit` keys of the table `copy` stands at, moving it on. Answers
/// whether every table is copied.
///
/// The two files share one schema, so the columns match and the rows the
/// migrations' data steps wrote are already in this build's shape. A row the
/// open already carried, a kept ride's, stays as it is.
pub(crate) fn copy_catalogue_piece(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    copy: &mut CatalogueCopy,
    limit: usize,
) -> bool {
    let tables = catalogue_tables(dst);
    // Every table's rows are counted before the first piece, so a row a
    // trigger writes while another table is copied is not taken for the
    // open's.
    if copy.tables.is_empty() {
        for table in &tables {
            copy.tables.insert(
                table.name.to_string(),
                TableCopy {
                    before: row_count(dst, table.name).unwrap_or(0),
                    ..TableCopy::default()
                },
            );
        }
    }
    let Some(table) = tables.get(copy.table) else {
        return true;
    };
    let name = table.name;
    let tally = copy.tables.entry(name.to_string()).or_default();
    let columns = shared_columns(src, dst, name);
    let next = if columns.is_empty() {
        None
    } else {
        let list = columns.join(", ");
        let insert = format!(
            "INSERT OR IGNORE INTO {name} ({list}) VALUES ({})",
            question_marks(columns.len())
        );
        let mut written = 0;
        let (reading, next) = walk_rows(
            src,
            name,
            &list,
            columns.len(),
            "",
            copy.next.unwrap_or(i64::MIN),
            Some(limit),
            // Only a row that landed counts: one the open already carried is
            // ignored, and counting it would read as rows a trigger wrote.
            |values| {
                if let Some(landed) =
                    noting_full(dst.execute(&insert, rusqlite::params_from_iter(values.iter())))
                {
                    written += landed;
                }
            },
        );
        tally.written += written;
        tally.read += reading.read;
        tally.unread += reading.unread;
        crate::persistence::library::carry::count_copied(written);
        next
    };
    match next {
        Some(key) => copy.next = Some(key),
        None => {
            if tally.unread > 0 {
                log::warn!(
                    "veloqrs: [salvage] {name}: read {} rows, could not read {} keys",
                    tally.read,
                    tally.unread
                );
            }
            copy.table += 1;
            copy.next = None;
        }
    }
    copy.table >= tables.len()
}

/// Count every table the copy has not finished as unread, so the end of a
/// copy that stopped part way owes what it did not bring.
pub(crate) fn give_up_catalogue_copy(dst: &rusqlite::Connection, copy: &mut CatalogueCopy) {
    let tables = catalogue_tables(dst);
    for table in tables.iter().skip(copy.table) {
        let tally = copy
            .tables
            .entry(table.name.to_string())
            .or_insert_with(|| TableCopy {
                before: row_count(dst, table.name).unwrap_or(0),
                ..TableCopy::default()
            });
        tally.unread = tally.unread.max(1);
    }
    copy.table = tables.len();
    copy.next = None;
}

/// End a catalogue copy: leave each gap the read left as a sync or a job sees
/// it, and let go of every source whose ride the fresh file holds nothing of.
///
/// Rows that could not be read are the only gap: a ride that lost a row the
/// sync gives is cleared of that part so the sync fetches it again, and a
/// derived table that lost a row is emptied as far as the loss reaches, so
/// its job derives it again. The store's own version, feed and rebuild rows
/// stay the fresh file's, and the scheduler's bookkeeping starts empty.
pub(crate) fn finish_catalogue_copy(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    copy: &CatalogueCopy,
) -> rusqlite::Result<RideSalvage> {
    use crate::persistence::tables::declaration_of;
    let mut tables = std::collections::BTreeMap::new();
    let mut before = std::collections::BTreeMap::new();
    for (name, tally) in &copy.tables {
        let Some(table) = declaration_of(name) else {
            continue;
        };
        tables.insert(
            table.name,
            (
                tally.written,
                Reading {
                    read: tally.read,
                    unread: tally.unread,
                },
            ),
        );
        before.insert(table.name, tally.before);
    }
    settle_derived_rows(src, dst, &tables, &before);
    snapshot_identities(src, dst);
    let owed = owe_what_was_lost(src, dst, &tables);
    let unrefillable_unread = tables
        .iter()
        .filter(|(name, _)| declaration_of(name).is_some_and(|t| t.unrefillable))
        .map(|(_, (_, reading))| reading.unread)
        .sum();
    let salvage = owed.map(|()| RideSalvage {
        unrefillable_unread,
        ..release_catalogue_copy(dst)
    });
    let _ = dst.execute_batch("DROP TABLE IF EXISTS temp.ride_identity_before");
    salvage
}

/// Keep each ride's start and sport before `owe_what_was_lost` deletes the
/// bodies of rides the fresh file lacks, since a trigger takes their identity
/// rows with them and the list of lost rides reads the day and sport from it.
/// The old file's own identity row is preferred, since the copied bodies
/// rewrite the fresh row from a body that may name no sport.
fn snapshot_identities(src: &rusqlite::Connection, dst: &rusqlite::Connection) {
    let kept = dst.execute_batch(
        "DROP TABLE IF EXISTS temp.ride_identity_before;
         CREATE TEMP TABLE ride_identity_before AS
           SELECT activity_id, start_local, sport FROM ride_identity",
    );
    if let Err(error) = kept {
        log::warn!("veloqrs: [salvage] could not keep the identities before a copy: {error}");
        return;
    }
    let old: Vec<(String, Option<i64>, Option<String>)> = src
        .prepare("SELECT activity_id, start_local, sport FROM ride_identity")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    for (key, start_local, sport) in old {
        let _ = dst.execute(
            "UPDATE temp.ride_identity_before
                SET start_local = COALESCE(?2, start_local), sport = COALESCE(?3, sport)
              WHERE activity_id = ?1",
            params![key, start_local, sport],
        );
    }
}

/// End a catalogue copy that has no source to read: let go of every source
/// whose ride the fresh file holds nothing of, as the salvage of an older
/// file does.
pub(crate) fn release_catalogue_copy(dst: &rusqlite::Connection) -> RideSalvage {
    let lost = release_unheld_rides(dst);
    RideSalvage {
        carried: kept_rides_held(dst) + originals_owed_a_rebuild(dst),
        lost,
        ..RideSalvage::default()
    }
}

/// `tables` ordered so each comes after every table its foreign keys name,
/// so a row whose parent was lost is refused rather than left orphaned. A
/// cycle, which the schema does not have, keeps its declared order.
fn parents_first(
    dst: &rusqlite::Connection,
    tables: Vec<&'static crate::persistence::tables::Table>,
) -> Vec<&'static crate::persistence::tables::Table> {
    let parents_of = |name: &str| -> Vec<String> {
        dst.prepare("SELECT DISTINCT \"table\" FROM pragma_foreign_key_list(?1)")
            .and_then(|mut stmt| {
                stmt.query_map([name], |row| row.get::<_, String>(0))
                    .map(|rows| rows.flatten().filter(|parent| parent != name).collect())
            })
            .unwrap_or_default()
    };
    let mut waiting: Vec<(&'static crate::persistence::tables::Table, Vec<String>)> = tables
        .into_iter()
        .map(|t| (t, parents_of(t.name)))
        .collect();
    let mut placed: Vec<&'static crate::persistence::tables::Table> = Vec::new();
    while !waiting.is_empty() {
        let before = waiting.len();
        let mut i = 0;
        while i < waiting.len() {
            let ready = waiting[i].1.iter().all(|parent| {
                placed.iter().any(|t| t.name == parent)
                    || !waiting.iter().any(|(t, _)| t.name == parent)
            });
            if ready {
                placed.push(waiting.remove(i).0);
            } else {
                i += 1;
            }
        }
        if waiting.len() == before {
            placed.extend(waiting.drain(..).map(|(t, _)| t));
        }
    }
    placed
}

fn row_count(conn: &rusqlite::Connection, table: &str) -> Option<usize> {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
        row.get::<_, i64>(0)
    })
    .ok()
    .and_then(|n| usize::try_from(n).ok())
}

/// Whether a row of another table names a row of `table` as its parent, so
/// emptying it would take those rows too.
fn has_dependants(conn: &rusqlite::Connection, table: &str) -> bool {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_master m, pragma_foreign_key_list(m.name) f
                         WHERE m.type = 'table' AND m.name <> ?1 AND f.\"table\" = ?1)",
        [table],
        |row| row.get::<_, bool>(0),
    )
    .unwrap_or(true)
}

/// Put back the source's rows of each derived table that read whole and that
/// held other rows besides the copy's: a queue a trigger fills on every series
/// written would owe work the source had already done, and a figure the open
/// derived from the kept rides alone would stand over the source's.
fn settle_derived_rows(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    tables: &std::collections::BTreeMap<&'static str, (usize, Reading)>,
    before: &std::collections::BTreeMap<&'static str, usize>,
) {
    use crate::persistence::tables::{TableClass, declaration_of};
    for (name, (written, reading)) in tables {
        let Some(table) = declaration_of(name) else {
            continue;
        };
        if table.class != TableClass::Derived
            || table.record_part.is_some()
            || reading.unread > 0
            || row_count(dst, name) == Some(before.get(name).copied().unwrap_or(0) + *written)
            || has_dependants(dst, name)
        {
            continue;
        }
        if dst.execute(&format!("DELETE FROM {name}"), []).is_ok() {
            salvage_table_read(src, dst, name, "");
        }
    }
}

/// The keys of `table`'s rows the copy did not bring across, read from the
/// source's index on `column` so the damaged table pages are not needed. A
/// partial index lists only some rows, so it is never the one read. `None`
/// when no index on the column reads whole, and the loss cannot be placed.
fn keys_short(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    column: &str,
) -> Option<std::collections::BTreeSet<String>> {
    let index: Option<String> = src
        .prepare(
            "SELECT l.name FROM pragma_index_list(?1) l
              WHERE l.partial = 0
                AND (SELECT i.name FROM pragma_index_info(l.name) i WHERE i.seqno = 0) = ?2
              ORDER BY l.origin = 'pk', l.name LIMIT 1",
        )
        .and_then(|mut stmt| stmt.query_row([table, column], |row| row.get(0)))
        .ok();
    let counts = |conn: &rusqlite::Connection,
                  indexed: Option<&str>|
     -> rusqlite::Result<std::collections::BTreeMap<String, i64>> {
        let by = indexed.map_or(String::new(), |index| format!(" INDEXED BY \"{index}\""));
        let mut stmt = conn.prepare(&format!(
            "SELECT {column}, COUNT(*) FROM {table}{by}
              WHERE {column} IS NOT NULL GROUP BY {column}"
        ))?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, rusqlite::types::Value>(0)?,
                row.get::<_, i64>(1)?,
            ))
        })?;
        let mut counts = std::collections::BTreeMap::new();
        for row in rows {
            if let (rusqlite::types::Value::Text(key), n) = row? {
                counts.insert(key, n);
            }
        }
        Ok(counts)
    };
    let source = counts(src, Some(index?.as_str())).ok()?;
    let fresh = counts(dst, None).ok()?;
    Some(
        source
            .into_iter()
            .filter(|(key, n)| fresh.get(key).copied().unwrap_or(0) < *n)
            .map(|(key, _)| key)
            .collect(),
    )
}

/// Whether a ride keyed `id` in the fresh file is one a sync sends again.
fn refilled(dst: &rusqlite::Connection, id: &str) -> bool {
    dst.query_row(
        &format!(
            "SELECT EXISTS (SELECT 1 FROM activities a WHERE a.id = ?1 AND {})",
            crate::persistence::ride_sources::CLEAR_DROPPABLE_SQL
        ),
        [id],
        |row| row.get::<_, bool>(0),
    )
    .unwrap_or(false)
}

/// Drop one ride's rows of `table`, with the stamp of the part they hold.
fn clear_ride_rows(dst: &rusqlite::Connection, table: &str, id: &str) -> rusqlite::Result<()> {
    dst.execute(&format!("DELETE FROM {table} WHERE activity_id = ?1"), [id])?;
    if table == "activity_streams" {
        dst.execute(
            &format!("DELETE FROM {SERIES_ASKS} WHERE activity_id = ?1"),
            [id],
        )?;
    }
    if let Some((_, part)) = PART_HELD_IN.iter().find(|(held, _)| *held == table) {
        crate::persistence::ride_parts::clear(dst, id, *part)?;
    }
    Ok(())
}

/// The tables keyed by a ride that a sync or a job fills: everything a lost
/// catalogue row leaves behind.
fn ride_keyed_tables(src: &rusqlite::Connection, dst: &rusqlite::Connection) -> Vec<&'static str> {
    use crate::persistence::tables::{TableClass, declared_tables};
    declared_tables()
        .iter()
        .filter(|t| matches!(t.class, TableClass::Mirror | TableClass::Derived))
        .filter(|t| t.name != "activities")
        .map(|t| t.name)
        .filter(|name| {
            shared_columns(src, dst, name)
                .iter()
                .any(|c| c == "activity_id")
        })
        .collect()
}

/// The series kinds of ride `id` the source holds and the fresh file does not.
/// Read from the source's key index, which does not need the damaged pages;
/// none when that read fails, since a kind cannot then be named.
fn lost_series_kinds(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    id: &str,
) -> Vec<String> {
    let kinds = |conn: &rusqlite::Connection| -> std::collections::BTreeSet<String> {
        conn.prepare("SELECT kind FROM activity_streams WHERE activity_id = ?1")
            .and_then(|mut stmt| {
                stmt.query_map([id], |row| row.get::<_, String>(0))
                    .map(|rows| rows.flatten().collect())
            })
            .unwrap_or_default()
    };
    let held = kinds(dst);
    kinds(src)
        .into_iter()
        .filter(|kind| !held.contains(kind))
        .collect()
}

/// A ride no source sends again lost a track or series to a page the read
/// could not take. Its original was carried and may give the part back, so the
/// part is owed a repair, marked as lost in a rebuild: a missing row owes
/// nothing on its own.
fn owe_lost_parts(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    table: &str,
    id: &str,
) -> rusqlite::Result<()> {
    use crate::persistence::part_repairs::{self, Part};
    let listed: bool = dst.query_row(
        "SELECT EXISTS (SELECT 1 FROM activities WHERE id = ?1)",
        [id],
        |row| row.get(0),
    )?;
    if !listed {
        return Ok(());
    }
    let now = chrono::Utc::now().timestamp();
    match table {
        "gps_tracks" => {
            let held: bool = dst.query_row(
                "SELECT EXISTS (SELECT 1 FROM gps_tracks WHERE activity_id = ?1)",
                [id],
                |row| row.get(0),
            )?;
            if !held {
                part_repairs::owe_after_rebuild(dst, id, &Part::Track, now)?;
            }
        }
        "activity_streams" => {
            for kind in lost_series_kinds(src, dst, id) {
                part_repairs::owe_after_rebuild(dst, id, &Part::Series(kind), now)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// Leave each gap the read left as the sync or a job sees it.
///
/// - A lost catalogue row: the ride's other synced and derived rows go too,
///   so the sync stocks it whole, or the rebuild from its original does. Where
///   the catalogue's index does not say which rows were lost, every ride with
///   no catalogue row is treated so, as the salvage of an older file does.
/// - A synced table keyed by a ride: each ride that lost a row of it is
///   cleared of that table, so the sync fetches the part again. A ride no
///   source sends again keeps what was read.
/// - A derived table keyed by a ride: each ride that lost a row of it is
///   cleared of it, and its job derives the rows again.
/// - The detected catalogue, which carries the athlete's own sections: the
///   detection wipe, which spares them, and detection owed on every ride.
/// - Any other synced or derived table is emptied for its sync or job.
///
/// A record, identity or device row that could not be read is lost, and the
/// rebuild's report counts it.
fn owe_what_was_lost(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
    tables: &std::collections::BTreeMap<&'static str, (usize, Reading)>,
) -> rusqlite::Result<()> {
    use crate::persistence::tables::{TableClass, declaration_of};
    let lost = |name: &str| tables.get(name).is_some_and(|(_, r)| r.unread > 0);
    if lost("activities") {
        let unlisted: Vec<String> = match keys_short(src, dst, "activities", "id") {
            Some(keys) => keys.into_iter().collect(),
            None => {
                let mut ids = std::collections::BTreeSet::new();
                for table in ride_keyed_tables(src, dst) {
                    let mut stmt = dst.prepare(&format!(
                        "SELECT DISTINCT activity_id FROM {table}
                          WHERE activity_id NOT IN (SELECT id FROM activities)"
                    ))?;
                    let rows = stmt.query_map([], |row| row.get::<_, rusqlite::types::Value>(0))?;
                    for row in rows {
                        if let rusqlite::types::Value::Text(id) = row? {
                            ids.insert(id);
                        }
                    }
                }
                ids.into_iter().collect()
            }
        };
        for table in ride_keyed_tables(src, dst) {
            for id in &unlisted {
                dst.execute(&format!("DELETE FROM {table} WHERE activity_id = ?1"), [id])?;
            }
        }
    }
    let mut detection_wiped = false;
    for (name, (_, reading)) in tables {
        if reading.unread == 0 || *name == "activities" {
            continue;
        }
        let Some(table) = declaration_of(name) else {
            continue;
        };
        let synced = match table.class {
            TableClass::Mirror => true,
            TableClass::Derived => false,
            _ => continue,
        };
        if table.record_part.is_some() {
            if !detection_wiped {
                crate::persistence::activity::wipe_derived_catalogue(dst)?;
                dst.execute("DELETE FROM processed_activities", [])?;
                detection_wiped = true;
            }
            continue;
        }
        let keyed = shared_columns(src, dst, name)
            .iter()
            .any(|c| c == "activity_id");
        if !keyed {
            // Rows no sync refills are what the copy brought: emptying the
            // table would delete the days it read well.
            if !table.unrefillable {
                dst.execute(&format!("DELETE FROM {name}"), [])?;
            }
            continue;
        }
        let rides: Vec<String> = match keys_short(src, dst, name, "activity_id") {
            Some(keys) => keys.into_iter().collect(),
            None => {
                let mut stmt = dst.prepare(&format!("SELECT DISTINCT activity_id FROM {name}"))?;
                let rows = stmt.query_map([], |row| row.get::<_, rusqlite::types::Value>(0))?;
                let mut ids = Vec::new();
                for row in rows {
                    if let rusqlite::types::Value::Text(id) = row? {
                        ids.push(id);
                    }
                }
                ids
            }
        };
        for id in rides {
            if !synced || refilled(dst, &id) {
                clear_ride_rows(dst, name, &id)?;
            } else {
                owe_lost_parts(src, dst, name, &id)?;
            }
        }
        log::warn!("veloqrs: [salvage] {name}: rows owed again after a lost read");
    }
    Ok(())
}

/// The rides in the fresh file no source sends again, held by a catalogue row
/// or a body.
fn kept_rides_held(dst: &rusqlite::Connection) -> usize {
    dst.query_row(
        &format!(
            "SELECT COUNT(*) FROM (SELECT id FROM activities
                                    UNION SELECT activity_id FROM activity_bodies) a
              WHERE NOT {}",
            crate::persistence::ride_sources::CLEAR_DROPPABLE_SQL
        ),
        [],
        |row| row.get::<_, i64>(0),
    )
    .ok()
    .and_then(|n| usize::try_from(n).ok())
    .unwrap_or(0)
}

/// The rows of `sections` the athlete owns, as an SQL condition over the
/// columns both files carry: any of the three marks a promotion leaves, the
/// backed-up line counting in either of its columns, matching the predicate
/// the detection wipe spares and `durable_intent_rows` reads. Empty when the
/// source has none of the columns. Guarded on the source's own shape: an
/// older file may lack a column, and one missing name would fail the whole
/// statement.
pub(super) fn owned_section_predicate(
    src: &rusqlite::Connection,
    dst: &rusqlite::Connection,
) -> String {
    let present = shared_columns(src, dst, "sections");
    [
        "section_type = 'custom'",
        "is_user_defined = 1",
        "original_polyline_blob IS NOT NULL",
        "original_polyline_json IS NOT NULL",
    ]
    .iter()
    .copied()
    .filter(|clause| present.iter().any(|c| clause.starts_with(c.as_str())))
    .collect::<Vec<_>>()
    .join(" OR ")
}
