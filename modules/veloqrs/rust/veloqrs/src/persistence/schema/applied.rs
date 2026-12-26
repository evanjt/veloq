//! The migrations a library has applied, recorded by name.
//!
//! A migration's identity is its file name, not its place in the list. A
//! landing carried onto a newer head puts its migration wherever the merge
//! leaves it, so a library that kept only a count would replay a file it ran
//! and skip one it never ran. The pass applies every listed migration whose
//! name is not recorded, in list order.
//!
//! `PRAGMA user_version` stays the count of listed migrations applied, written
//! at the end of each pass, so an older build still refuses a newer file.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};

use super::Migration;

/// The table holding one row for each migration the library has applied.
const TABLE: &str = "schema_migrations";

const CREATE: &str = "CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY NOT NULL,
    checksum INTEGER NOT NULL,
    applied_at INTEGER
)";

fn checksum(sql: &str) -> i64 {
    i64::from(crc32fast::hash(sql.as_bytes()))
}

/// Each recorded name with its checksum, or `None` for a file that keeps no
/// record because no build that writes one has opened it.
fn recorded(conn: &Connection) -> SqlResult<Option<BTreeMap<String, i64>>> {
    let kept = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [TABLE],
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if !kept {
        return Ok(None);
    }
    let mut stmt = conn.prepare("SELECT name, checksum FROM schema_migrations")?;
    let rows = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<SqlResult<_>>()?;
    Ok(Some(rows))
}

/// What a file with no record applied: the first `user_version` names of the
/// list. Exact for every shipped release, whose prefix of the list is frozen.
fn counted(conn: &Connection, list: &[Migration]) -> SqlResult<BTreeMap<String, i64>> {
    let count: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let n = usize::try_from(count).unwrap_or(0).min(list.len());
    Ok(list[..n]
        .iter()
        .map(|m| (m.name().to_string(), checksum(m.sql)))
        .collect())
}

/// Which listed migrations the record covers, and each recorded name a listed
/// migration now carries under another name.
struct Coverage {
    applied: Vec<bool>,
    renamed: Vec<(String, &'static str)>,
}

/// A listed name the record holds is applied. So is a listed migration whose
/// bytes match a recorded name the list no longer carries: the same file,
/// renamed, which must not run twice.
fn coverage(recorded: &BTreeMap<String, i64>, list: &[Migration]) -> Coverage {
    let listed: BTreeSet<&str> = list.iter().map(Migration::name).collect();
    let mut unlisted: Vec<(&str, i64)> = recorded
        .iter()
        .filter(|(name, _)| !listed.contains(name.as_str()))
        .map(|(name, sum)| (name.as_str(), *sum))
        .collect();
    let mut applied = Vec::with_capacity(list.len());
    let mut renamed = Vec::new();
    for m in list {
        if recorded.contains_key(m.name()) {
            applied.push(true);
            continue;
        }
        let sum = checksum(m.sql);
        match unlisted.iter().position(|(_, recorded)| *recorded == sum) {
            Some(at) => {
                let (was, _) = unlisted.remove(at);
                renamed.push((was.to_string(), m.name()));
                applied.push(true);
            }
            None => applied.push(false),
        }
    }
    Coverage { applied, renamed }
}

/// The positions in `list` a pass would apply, in list order. Writes nothing,
/// so it can decide whether the file is copied before it changes.
pub(super) fn pending(conn: &Connection, list: &[Migration]) -> SqlResult<Vec<usize>> {
    let recorded = match recorded(conn)? {
        Some(recorded) => recorded,
        None => counted(conn, list)?,
    };
    Ok(coverage(&recorded, list)
        .applied
        .iter()
        .enumerate()
        .filter(|(_, applied)| !**applied)
        .map(|(at, _)| at)
        .collect())
}

/// How many leading migrations of `list` the record covers, or `None` for a
/// file that keeps no record. A build that listed the unshipped migrations in
/// another order leaves a count that is no prefix of this list, so this is
/// what the count would be if it were.
pub(super) fn recorded_prefix(conn: &Connection, list: &[Migration]) -> SqlResult<Option<usize>> {
    let Some(recorded) = recorded(conn)? else {
        return Ok(None);
    };
    Ok(Some(
        coverage(&recorded, list)
            .applied
            .iter()
            .take_while(|applied| **applied)
            .count(),
    ))
}

/// Apply each migration in `list[..through]` the file has not, in list order,
/// in one transaction that records each beside it. A file with no record is
/// given one from its count first, and `user_version` ends as the number of
/// listed migrations applied.
pub(super) fn apply(conn: &Connection, list: &[Migration], through: usize) -> SqlResult<()> {
    let tx = crate::persistence::WriteTxn::begin(conn)?;
    let recorded = match recorded(&tx)? {
        Some(recorded) => recorded,
        None => {
            let counted = counted(&tx, list)?;
            tx.execute_batch(CREATE)?;
            for (name, sum) in &counted {
                tx.execute(
                    "INSERT INTO schema_migrations (name, checksum, applied_at)
                     VALUES (?1, ?2, NULL)",
                    params![name, sum],
                )?;
            }
            counted
        }
    };
    let Coverage {
        mut applied,
        renamed,
    } = coverage(&recorded, list);
    for (was, now) in &renamed {
        tx.execute(
            "UPDATE schema_migrations SET name = ?2 WHERE name = ?1",
            params![was, now],
        )?;
    }
    for (at, m) in list[..through].iter().enumerate() {
        if applied[at] {
            continue;
        }
        tx.execute_batch(m.sql)
            .inspect_err(|_| super::remember_failed_migration(at, m))?;
        tx.execute(
            "INSERT INTO schema_migrations (name, checksum, applied_at)
             VALUES (?1, ?2, strftime('%s', 'now'))",
            params![m.name(), checksum(m.sql)],
        )?;
        applied[at] = true;
    }
    let count = applied.iter().filter(|applied| **applied).count();
    tx.pragma_update(None, "user_version", count as i64)?;
    tx.commit()
}
