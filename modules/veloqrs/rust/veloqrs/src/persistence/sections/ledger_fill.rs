//! What a section change written before the writer measured it never stored,
//! filled in by the hook of its schema step where the stored lines prove it.
//!
//! A row's own length needs its own version stored. The length before, the
//! moved ends and the sideways offset need the line the latest earlier row put
//! in force, stored, with every version between the two named by a row: an
//! unnamed one was a line in force that nothing recorded. A revert or a
//! restore is why the line before is not simply the version numbered before.
//! What nothing proves stays unknown, and no row is added, deleted or moved.

use std::collections::{BTreeSet, HashMap};

use rusqlite::{Connection, params};
use serde_json::{Map, Value};
use tracematch::GpsPoint;

use super::history::KIND_ARCHIVED;
use super::history::pooled::{rides_on_line, section_geometry_version};
use super::{changes, ledger_details};

/// Sections filled in one commit, so a kill loses at most these and the next
/// open takes the rest, since a filled row is passed over.
const SECTIONS_PER_COMMIT: usize = 200;

/// Fill every section whose ledger holds a row to fill.
pub(crate) fn fill(conn: &Connection) -> rusqlite::Result<()> {
    let sections: Vec<String> = conn
        .prepare(
            "SELECT DISTINCT section_id FROM section_history
             WHERE CASE
                 WHEN details IS NULL
                     THEN kind IN ('recut', 'split', 'baseline') AND geometry_version IS NOT NULL
                 WHEN NOT json_valid(details) THEN 0
                 WHEN json_type(details) <> 'object' THEN 0
                 ELSE (kind IN ('recut', 'split', 'baseline') AND geometry_version IS NOT NULL
                       AND json_type(details, '$.measured') IS NULL)
                   OR (json_type(details, '$.around') = 'array'
                       AND json_type(details, '$.around_judged') IS NULL)
             END
             ORDER BY section_id",
        )?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for chunk in sections.chunks(SECTIONS_PER_COMMIT) {
        let tx = crate::persistence::WriteTxn::begin(conn)?;
        for section_id in chunk {
            fill_section(&tx, section_id)?;
        }
        tx.commit()?;
    }
    Ok(())
}

struct LedgerRow {
    id: i64,
    kind: String,
    details: Option<String>,
    version: Option<i64>,
    quiet: bool,
}

/// The stored lines of one section, each decoded once.
struct Lines<'a> {
    conn: &'a Connection,
    section_id: &'a str,
    decoded: HashMap<i64, Option<Vec<GpsPoint>>>,
}

impl Lines<'_> {
    fn get(&mut self, version: i64) -> Option<&[GpsPoint]> {
        let (conn, section_id) = (self.conn, self.section_id);
        self.decoded
            .entry(version)
            .or_insert_with(|| {
                section_geometry_version(conn, section_id, version)
                    .map(|(points, _)| points)
                    .filter(|points| points.len() >= 2)
            })
            .as_deref()
    }
}

/// Whether the line `from` stood until `to` replaced it: every version
/// numbered between the two is one a row names, so none stood unrecorded.
fn nothing_unnamed_between(from: i64, to: i64, named: &BTreeSet<i64>) -> bool {
    (from.min(to) + 1..from.max(to)).all(|version| named.contains(&version))
}

fn fill_section(conn: &Connection, section_id: &str) -> rusqlite::Result<()> {
    let mut named: BTreeSet<i64> = BTreeSet::new();
    let rows: Vec<LedgerRow> = conn
        .prepare(
            "SELECT id, kind, details, geometry_version, quiet, before_version
             FROM section_history WHERE section_id = ?1 ORDER BY at, id",
        )?
        .query_map([section_id], |row| {
            Ok((
                LedgerRow {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    details: row.get(2)?,
                    version: row.get(3)?,
                    quiet: row.get(4)?,
                },
                row.get::<_, Option<i64>>(5)?,
            ))
        })?
        .map(|row| {
            row.map(|(row, before)| {
                named.extend(row.version);
                named.extend(before);
                row
            })
        })
        .collect::<rusqlite::Result<_>>()?;
    let mut lines = Lines {
        conn,
        section_id,
        decoded: HashMap::new(),
    };
    let mut in_force: Option<i64> = None;
    let mut told: Option<i64> = None;
    for row in rows {
        let quiet = fill_row(conn, &row, &mut lines, &named, in_force, told)?;
        if let Some(version) = row.version {
            if row.kind != KIND_ARCHIVED {
                in_force = Some(version);
            }
            if !quiet {
                told = Some(version);
            }
        }
    }
    Ok(())
}

/// Fill one row from the lines before it and return its quiet mark as it now
/// stands. `in_force` is the version the latest earlier row put in force and
/// `told` the version of the newest earlier told row, which a redraw is
/// compared with so small drifts add up as the writer adds them.
fn fill_row(
    conn: &Connection,
    row: &LedgerRow,
    lines: &mut Lines<'_>,
    named: &BTreeSet<i64>,
    in_force: Option<i64>,
    told: Option<i64>,
) -> rusqlite::Result<bool> {
    let stored = match row.details.as_deref() {
        None => Map::new(),
        Some(raw) => match serde_json::from_str(raw) {
            Ok(Value::Object(stored)) => stored,
            _ => return Ok(row.quiet),
        },
    };
    let raw = row.details.as_deref();
    let mut patch = Map::new();
    let mut quiet = row.quiet;
    let measures = matches!(row.kind.as_str(), "recut" | "split" | "baseline");
    if let (true, Some(version), false) = (measures, row.version, stored.contains_key("measured")) {
        let after = lines.get(version).map(<[GpsPoint]>::to_vec);
        let measured = if row.kind == super::history::KIND_BASELINE {
            ledger_details::measure_own(after.as_deref().unwrap_or_default())
        } else {
            let before = in_force
                .filter(|&from| nothing_unnamed_between(from, version, named))
                .and_then(|from| lines.get(from).map(<[GpsPoint]>::to_vec));
            if row.kind == "recut" && !quiet {
                let reference = match told {
                    Some(told) => lines.get(told).map(<[GpsPoint]>::to_vec),
                    None => before.clone(),
                };
                if let (Some(reference), Some(after)) = (reference, after.as_deref()) {
                    quiet = !changes::moved_enough(&reference, after);
                }
            }
            ledger_details::adopted_measure(raw).unwrap_or_else(|| {
                ledger_details::measure(
                    raw,
                    &row.kind,
                    before.as_deref().unwrap_or_default(),
                    after.as_deref().unwrap_or_default(),
                )
                .unwrap_or_else(|| Value::Object(Map::new()))
            })
        };
        patch.insert("measured".into(), measured);
    }
    if let (Some(Value::Array(around)), false) = (
        stored.get("around"),
        stored.contains_key(super::history::AROUND_JUDGED),
    ) {
        let ids: Vec<String> = around
            .iter()
            .filter_map(|id| id.as_str().map(str::to_string))
            .collect();
        match row.version.and_then(|version| lines.get(version)) {
            Some(line) => {
                patch.insert("around".into(), rides_on_line(conn, line, &ids).into());
            }
            None => {
                patch.insert("around_unproven".into(), true.into());
            }
        }
        patch.insert(super::history::AROUND_JUDGED.into(), true.into());
    }
    // A merge patch keeps the stored keys in their order, so a restore still
    // finds the row a record carries, and the update trigger re-lists the
    // activities the row names.
    if !patch.is_empty() {
        conn.execute(
            "UPDATE section_history SET details = json_patch(COALESCE(details, '{}'), ?2)
             WHERE id = ?1",
            params![row.id, Value::Object(patch).to_string()],
        )?;
    }
    if quiet != row.quiet {
        conn.execute(
            "UPDATE section_history SET quiet = ?2 WHERE id = ?1",
            params![row.id, quiet],
        )?;
    }
    Ok(quiet)
}
