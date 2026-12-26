//! A restore keeps the id every route and section had in the library that was
//! backed up.
//!
//! A page address, a saved view, a link and a notification name a route or a
//! section by its id. Ids are minted where ground first forms, so they follow
//! the order the rides arrived in, and a restore that let the library mint
//! them again would point each of those at other ground or at nothing.
//!
//! So a restore places each recorded id the way it places the number: by
//! ground. Once a local route or section is found on a recorded one's ground,
//! every row naming its local id moves to the recorded id here, together with
//! the registry that carries the id over later detects. Whatever already held
//! the recorded id moves to a fresh one first. Every recorded id is then kept
//! from the mints for good, so ground that forms later never takes one, even
//! when the recorded ground never forms again.

use std::collections::BTreeSet;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, Result as SqlResult, params};
use serde::{Deserialize, Serialize};

use super::PersistentEngine;

/// The setting holding every id a restore recorded. It belongs to this
/// library, so no backup carries it.
pub(crate) const KEPT_IDS_KEY: &str = "__record_restore_kept_ids";

/// Every recorded id a restore keeps from the mints.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct KeptIds {
    #[serde(default)]
    pub(crate) sections: BTreeSet<String>,
    #[serde(default)]
    pub(crate) routes: BTreeSet<String>,
}

/// One column that names a section or a route by its id, and the condition a
/// row meets when that column does, for a column shared with other kinds.
pub(crate) struct IdColumn {
    pub(crate) table: &'static str,
    pub(crate) column: &'static str,
    pub(crate) when: Option<&'static str>,
    /// Set for a table that holds each id once and that a trigger fills while
    /// the other rows move, so the new id may already be there.
    pub(crate) set: bool,
}

const fn column(table: &'static str, column: &'static str) -> IdColumn {
    IdColumn {
        table,
        column,
        when: None,
        set: false,
    }
}

const fn column_when(table: &'static str, column: &'static str, when: &'static str) -> IdColumn {
    IdColumn {
        table,
        column,
        when: Some(when),
        set: false,
    }
}

const fn id_set(table: &'static str, column: &'static str) -> IdColumn {
    IdColumn {
        table,
        column,
        when: None,
        set: true,
    }
}

/// Every column that names a section by its id. The section row first: the
/// rows that hang off it by key follow it within one transaction. The ranking
/// set last, since moving a traversal marks both ids in it.
pub(crate) const SECTION_ID_COLUMNS: &[IdColumn] = &[
    column("sections", "id"),
    column("sections", "superseded_by"),
    column("section_activities", "section_id"),
    column("section_forced_matches", "section_id"),
    column("section_geometry", "section_id"),
    column("section_history", "section_id"),
    column("section_intents", "id"),
    column("section_numbers", "section_id"),
    column("section_pins", "section_id"),
    column("watch_section_choices", "section_id"),
    column("section_rank_inputs", "section_id"),
    column("section_rank_measures", "section_id"),
    column("section_ends", "section_id"),
    column("retired_ground_lines", "section_id"),
    column("retired_ground_pairs", "current_id"),
    column("retired_ground_pairs", "retired_id"),
    column_when(
        "activity_indicators",
        "target_id",
        "indicator_type IN ('section_pr', 'section_trend')",
    ),
    column_when("remote_writes", "target_id", "method LIKE 'section.%'"),
    id_set("section_rank_dirty", "section_id"),
];

/// Every column that names a route by its id.
pub(crate) const ROUTE_ID_COLUMNS: &[IdColumn] = &[
    column("route_groups", "id"),
    column("route_names", "route_id"),
    column("route_numbers", "route_id"),
    column("activity_matches", "route_id"),
    column("route_history", "route_id"),
    column_when(
        "activity_indicators",
        "target_id",
        "indicator_type IN ('route_pr', 'route_trend')",
    ),
    column_when("remote_writes", "target_id", "method LIKE 'route.%'"),
];

/// The ids every restore so far recorded.
pub(crate) fn kept_ids(conn: &Connection) -> SqlResult<KeptIds> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [KEPT_IDS_KEY],
            |row| row.get(0),
        )
        .optional()?;
    Ok(raw
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default())
}

/// Add a restore's recorded ids to those kept from the mints.
pub(crate) fn keep_ids(conn: &Connection, recorded: &KeptIds) -> SqlResult<()> {
    let mut kept = kept_ids(conn)?;
    let before = kept.clone();
    kept.sections.extend(recorded.sections.iter().cloned());
    kept.routes.extend(recorded.routes.iter().cloned());
    if kept == before {
        return Ok(());
    }
    let raw = serde_json::to_string(&kept)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![KEPT_IDS_KEY, raw],
    )?;
    Ok(())
}

/// The highest ordinal of an `r_<n>` route id a restore recorded or the
/// route history names, which a route mint stays past, or zero. A route that
/// merged away or dissolved keeps its history under its id, so the id is
/// never given to other ground.
pub(crate) fn kept_route_floor(conn: &Connection) -> u64 {
    let ordinal = |id: &str| id.strip_prefix("r_").and_then(|n| n.parse::<u64>().ok());
    let kept = kept_ids(conn)
        .map(|kept| {
            kept.routes
                .iter()
                .filter_map(|id| ordinal(id))
                .max()
                .unwrap_or(0)
        })
        .unwrap_or(0);
    let told = exists(conn, "route_history")
        .and_then(|held| {
            if !held {
                return Ok(0);
            }
            conn.query_row(
                "SELECT COALESCE(MAX(CAST(substr(route_id, 3) AS INTEGER)), 0)
                 FROM route_history WHERE route_id GLOB 'r_[0-9]*'",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map(|n| u64::try_from(n).unwrap_or(0))
        })
        .unwrap_or(0);
    kept.max(told)
}

fn exists(conn: &Connection, table: &str) -> SqlResult<bool> {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1",
        [table],
        |_| Ok(()),
    )
    .optional()
    .map(|found| found.is_some())
}

fn condition(column: &IdColumn) -> String {
    match column.when {
        Some(when) => format!("{} = ?1 AND {when}", column.column),
        None => format!("{} = ?1", column.column),
    }
}

/// Whether any row in `columns` names `id`.
pub(crate) fn named(conn: &Connection, columns: &[IdColumn], id: &str) -> SqlResult<bool> {
    for column in columns {
        if !exists(conn, column.table)? {
            continue;
        }
        let found = conn
            .query_row(
                &format!(
                    "SELECT 1 FROM {} WHERE {} LIMIT 1",
                    column.table,
                    condition(column)
                ),
                [id],
                |_| Ok(()),
            )
            .optional()?;
        if found.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Every id a row in `columns` names.
fn named_ids(conn: &Connection, columns: &[IdColumn]) -> SqlResult<BTreeSet<String>> {
    let mut ids = BTreeSet::new();
    for column in columns {
        if !exists(conn, column.table)? {
            continue;
        }
        let filter = column
            .when
            .map_or(String::new(), |when| format!(" WHERE {when}"));
        let mut statement = conn.prepare(&format!(
            "SELECT DISTINCT {} FROM {}{filter}",
            column.column, column.table
        ))?;
        let found = statement.query_map([], |row| row.get::<_, Option<String>>(0))?;
        for id in found {
            ids.extend(id?);
        }
    }
    Ok(ids)
}

/// Move every row in `columns` that names `from` to name `to`, in one
/// transaction. The caller makes sure nothing names `to` yet.
pub(crate) fn rekey(
    conn: &Connection,
    columns: &[IdColumn],
    from: &str,
    to: &str,
) -> SqlResult<()> {
    let own = conn
        .is_autocommit()
        .then(|| crate::persistence::WriteTxn::begin(conn))
        .transpose()?;
    // A row keyed on the section by a foreign key moves after the section
    // does, so the check waits for the transaction's end.
    conn.execute_batch("PRAGMA defer_foreign_keys = ON")?;
    for column in columns {
        if !exists(conn, column.table)? {
            continue;
        }
        let conflict = if column.set { " OR IGNORE" } else { "" };
        conn.execute(
            &format!(
                "UPDATE{conflict} {} SET {} = ?2 WHERE {}",
                column.table,
                column.column,
                condition(column)
            ),
            params![from, to],
        )?;
        if column.set {
            conn.execute(
                &format!("DELETE FROM {} WHERE {}", column.table, condition(column)),
                [from],
            )?;
        }
    }
    if let Some(own) = own {
        own.commit()?;
    }
    Ok(())
}

/// An id no section holds, has held or was recorded under, from the line's
/// heart where it has one and from the clock where it has none.
fn fresh_section_id(line: Option<&[tracematch::GpsPoint]>, taken: &BTreeSet<String>) -> String {
    if let Some(id) = line.and_then(|line| super::sections::content_id_for(line, taken)) {
        return id;
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    (0u64..)
        .map(|seq| format!("s_{ts}__{seq:06}"))
        .find(|id| !taken.contains(id))
        .expect("an unbounded sequence holds a free id")
}

impl PersistentEngine {
    /// Give the local section `local` the id `recorded` it was backed up
    /// under. Whatever names `recorded` already moves to a fresh id first.
    pub(crate) fn keep_section_id(&mut self, local: &str, recorded: &str) -> Result<(), String> {
        if local == recorded {
            return Ok(());
        }
        let held = named(&self.db, SECTION_ID_COLUMNS, recorded).map_err(|e| e.to_string())?
            || self.section_identity_holds(recorded);
        if held {
            let mut taken = named_ids(&self.db, SECTION_ID_COLUMNS).map_err(|e| e.to_string())?;
            taken.extend(self.section_identity_real_ids());
            taken.extend(kept_ids(&self.db).map_err(|e| e.to_string())?.sections);
            taken.insert(recorded.to_string());
            taken.insert(local.to_string());
            let line = self
                .sections
                .iter()
                .find(|section| section.id == recorded)
                .map(|section| section.polyline.clone());
            let fresh = fresh_section_id(line.as_deref(), &taken);
            self.move_section_id(recorded, &fresh)?;
        }
        self.move_section_id(local, recorded)?;
        self.load_sections().map_err(|e| e.to_string())?;
        self.refresh_superseded_ids();
        self.share_loaded_sections();
        self.clear_memory_caches();
        Ok(())
    }

    fn move_section_id(&mut self, from: &str, to: &str) -> Result<(), String> {
        rekey(&self.db, SECTION_ID_COLUMNS, from, to).map_err(|e| e.to_string())?;
        self.section_identity_rekey(from, to)
    }

    /// Give the local route `local` the id `recorded` it was backed up under.
    /// Whatever names `recorded` already moves to a fresh id first.
    ///
    /// A restore can settle inside a detect's apply, before the engine has
    /// adopted the groups that run committed, so the move works on the stored
    /// groups and registry and counts as a group write. The engine follows it
    /// once the restore commits.
    pub(crate) fn keep_route_id(&mut self, local: &str, recorded: &str) -> Result<(), String> {
        if local == recorded {
            return Ok(());
        }
        let groups = super::routes::load_groups_from_db(&self.db);
        let mut registry = super::route_identity::load_identity(&self.db, &groups);
        if named(&self.db, ROUTE_ID_COLUMNS, recorded).map_err(|e| e.to_string())?
            || registry.holds(recorded)
        {
            let mut taken = named_ids(&self.db, ROUTE_ID_COLUMNS).map_err(|e| e.to_string())?;
            taken.extend(kept_ids(&self.db).map_err(|e| e.to_string())?.routes);
            taken.insert(local.to_string());
            let fresh = registry.mint_past(kept_route_floor(&self.db), &taken);
            rekey(&self.db, ROUTE_ID_COLUMNS, recorded, &fresh).map_err(|e| e.to_string())?;
            registry.rekey(recorded, &fresh);
        }
        rekey(&self.db, ROUTE_ID_COLUMNS, local, recorded).map_err(|e| e.to_string())?;
        registry.rekey(local, recorded);
        super::route_identity::write_identity(&self.db, &registry).map_err(|e| e.to_string())?;
        // A regroup that began before this move would write its groups back
        // under the ids they had, so the move counts as a group write.
        super::route_identity::advance_group_generation(&self.db).map_err(|e| e.to_string())?;
        Ok(())
    }
}
