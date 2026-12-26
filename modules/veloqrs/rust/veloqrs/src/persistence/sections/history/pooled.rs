//! The lifecycle reads a screen makes, over a pooled connection rather than
//! the engine's own. Each one is a plain query on committed rows, so the
//! engine's history methods delegate here rather than carrying a second copy.

/// Visible changes in the last `days`, newest first: a re-cut, split,
/// restore or revert on a live section, and a merge, dissolve or
/// replacement of one that has left. A quiet row is no change worth a card,
/// and a first detection would fill the feed, so neither is read.
///
/// Read through the pool as well as through the engine, because the
/// insights bundle carries them and is served from the pool's connection.
pub(crate) fn recent_section_changes(
    conn: &rusqlite::Connection,
    days: u32,
) -> Vec<super::SectionChange> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT h.id, h.section_id, h.kind, h.at, h.details, h.geometry_version
             FROM section_history h
             LEFT JOIN sections s ON s.id = h.section_id
             WHERE h.quiet = 0
               AND h.at >= datetime('now', ?)
               AND ((h.kind IN ('recut', 'split', 'restored', 'reverted') AND s.id IS NOT NULL)
                 OR (h.kind IN ('merged', 'dissolved', 'superseded') AND s.id IS NULL))
             ORDER BY h.at DESC, h.id DESC",
    ) else {
        return Vec::new();
    };
    let window = format!("-{days} days");
    let rows = stmt.query_map(rusqlite::params![window], |row| {
        Ok(super::SectionChange {
            event_id: row.get(0)?,
            section_id: row.get(1)?,
            kind: row.get(2)?,
            at: row.get(3)?,
            details: row.get(4)?,
            geometry_version: row.get(5)?,
        })
    });
    rows.map(|iter| iter.flatten().collect())
        .unwrap_or_default()
}

/// The name a retired section's row stored when it left.
pub(crate) fn stored_name(change: &super::SectionChange) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(change.details.as_deref()?)
        .ok()?
        .get("name")?
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .map(str::to_string)
}

use rusqlite::{Connection, OptionalExtension, params};
use tracematch::GpsPoint;

use super::{
    ENCODING_QUANTISED, RetiredSection, SectionGeometryVersion, SectionHistoryEvent,
    SectionLineage, SliceReference, codec, geometry,
};

/// The newest stored geometry version of the section's line, 0 when none
/// is stored. Every write of the line stores the next version, so a
/// change of this number is a change of the line.
pub(crate) fn current_geometry_version(conn: &Connection, section_id: &str) -> i64 {
    conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM section_geometry WHERE section_id = ?",
        params![section_id],
        |row| row.get(0),
    )
    .unwrap_or(0)
}

/// One stored geometry version with the reference it was sliced from.
pub(crate) fn section_geometry_version(
    conn: &Connection,
    section_id: &str,
    version: i64,
) -> Option<(Vec<GpsPoint>, Option<SliceReference>)> {
    stored_geometry_version(conn, section_id, version).or_else(|| {
        crate::persistence::record_restore::pending_archived_line(conn, section_id, version)
            .map(|points| (points, None))
    })
}

fn stored_geometry_version(
    conn: &Connection,
    section_id: &str,
    version: i64,
) -> Option<(Vec<GpsPoint>, Option<SliceReference>)> {
    type GeometryRow = (
        i64,
        Vec<u8>,
        Option<String>,
        Option<u32>,
        Option<u32>,
        Option<i64>,
        bool,
    );
    let row: GeometryRow = conn
        .query_row(
            "SELECT encoding, blob, rep_activity_id, rep_start_index, rep_end_index,
                        point_count, rep_reversed
                 FROM section_geometry WHERE section_id = ? AND version = ?",
            params![section_id, version],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            },
        )
        .optional()
        .ok()
        .flatten()?;
    if row.0 != ENCODING_QUANTISED {
        return None;
    }
    let reference = match (row.2, row.3, row.4) {
        (Some(id), Some(start), Some(end)) => Some((id, start, end, row.6)),
        _ => None,
    };
    // The version blob is a cache of its own triple, exactly as the live
    // row's is. A version that no longer decodes is still a revert target
    // while its triple indexes the stream it was cut from, which the
    // stored point count vouches for.
    let polyline = codec::decode_polyline(&row.1)
        .filter(|points| !points.is_empty())
        .or_else(|| {
            geometry::rebuild_counted(
                conn,
                reference
                    .as_ref()
                    .map(|(id, s, e, r)| (id.as_str(), *s, *e, *r))?,
                row.5,
            )
        })?;
    Some((polyline, reference))
}

/// Every section a fired retirement took out of the catalogue. An
/// `archived` row is a kept state and not an event, and an upgrade carries
/// one in after the retirement it follows, so it never stands for how the
/// section left.
pub(crate) fn retired_sections(conn: &Connection) -> Vec<RetiredSection> {
    let mut retired = ledger_retired_sections(conn);
    retired.extend(crate::persistence::record_restore::pending_retired_sections(conn));
    resolve_survivors(&mut retired, |id| {
        conn.query_row("SELECT 1 FROM sections WHERE id = ?1", [id], |_| Ok(()))
            .is_ok()
    });
    retired
}

/// Points every retired section's `into` at the live end of its chain: a
/// survivor that itself retired later hands on to its own. A chain that
/// ends in no live section, or loops, names none.
pub(crate) fn resolve_survivors(retired: &mut [RetiredSection], is_live: impl Fn(&str) -> bool) {
    let handed_to: std::collections::HashMap<String, Option<String>> = retired
        .iter()
        .map(|r| (r.section_id.clone(), r.into.clone()))
        .collect();
    for r in retired.iter_mut() {
        let mut seen = std::collections::HashSet::from([r.section_id.clone()]);
        let mut next = r.into.take();
        r.into = loop {
            let Some(id) = next else { break None };
            if !seen.insert(id.clone()) {
                break None;
            }
            match handed_to.get(&id) {
                Some(onward) => next = onward.clone(),
                None => break is_live(&id).then_some(id),
            }
        };
    }
}

/// The ledger's retired sections, as the rows `ledger_retired_sections`
/// lists: the last departure of a section no longer in the catalogue. A
/// superseded departure counts only when it names the section that
/// covered it, in `into` or else in `superseded_by`. Read from the
/// departures' index, a departure with no later row but an archive on its
/// section, so the read steps through departures and not the whole ledger.
/// `only` narrows it further, as SQL over `h`, the departure row.
fn ledger_retired_ids(only: &str) -> String {
    format!(
        "SELECT h.section_id AS section_id,
                    EXISTS(SELECT 1 FROM section_history a
                           WHERE a.section_id = h.section_id AND a.kind = 'archived') AS archived
             FROM section_history h INDEXED BY idx_section_history_departure
             WHERE h.kind IN ('dissolved', 'merged', 'superseded')
               AND NOT EXISTS (SELECT 1 FROM section_history later
                               WHERE later.section_id = h.section_id AND later.id > h.id
                                 AND later.kind <> 'archived')
               AND h.section_id NOT IN (SELECT id FROM sections)
               AND (h.kind <> 'superseded' OR CASE WHEN json_valid(h.details) THEN
                      CASE WHEN json_type(h.details, '$.into') IS NOT NULL
                           THEN json_type(h.details, '$.into') = 'text'
                           ELSE COALESCE(json_type(h.details, '$.superseded_by') = 'text', 0)
                      END ELSE 0 END)
               AND ({only})"
    )
}

/// Statements that set the stored standing of the section `id`, an SQL
/// expression, from the ledger and the catalogue.
fn restand(id: &str) -> String {
    format!(
        "DELETE FROM retired_section_ids WHERE section_id = {id};
    INSERT INTO retired_section_ids (section_id, archived)
    {};",
        ledger_retired_ids(&format!("h.section_id = {id}"))
    )
}

/// How many triggers [`ensure_retired_section_counts`] makes. Fewer on open
/// means a rebuild dropped some, so the stored counts may have missed writes.
const RETIRED_TRIGGER_COUNT: i64 = 9;

/// The triggers that keep each section's retired standing and the two
/// counts the retired screen's entry points show. Made on every open, after
/// every rebuild of `sections`: a trigger on the ledger reads `sections`, so
/// a rebuild drops it before the rename, and the triggers on `sections` go
/// with the old table. Both are counted afresh only after a migration or when
/// a trigger was missing, since the triggers keep them right otherwise and a
/// recount steps through every retired section.
pub(crate) fn ensure_retired_section_counts(
    conn: &Connection,
    migration_ran: bool,
) -> rusqlite::Result<()> {
    let held: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name IN (
            'retired_section_history_ai', 'retired_section_history_ad',
            'retired_section_history_au', 'retired_section_sections_ai',
            'retired_section_sections_ad', 'retired_section_sections_au',
            'retired_section_counts_ai', 'retired_section_counts_ad',
            'retired_section_counts_au')",
        [],
        |row| row.get(0),
    )?;
    conn.execute_batch(&format!(
        "CREATE TRIGGER IF NOT EXISTS retired_section_history_ai
AFTER INSERT ON section_history BEGIN
    {new_history}
END;

CREATE TRIGGER IF NOT EXISTS retired_section_history_ad
AFTER DELETE ON section_history BEGIN
    {old_history}
END;

CREATE TRIGGER IF NOT EXISTS retired_section_history_au
AFTER UPDATE OF id, section_id, kind, details ON section_history BEGIN
    {old_history}
    {new_history}
END;

CREATE TRIGGER IF NOT EXISTS retired_section_sections_ai AFTER INSERT ON sections BEGIN
    {new_section}
END;

CREATE TRIGGER IF NOT EXISTS retired_section_sections_ad AFTER DELETE ON sections BEGIN
    {old_section}
END;

CREATE TRIGGER IF NOT EXISTS retired_section_sections_au AFTER UPDATE OF id ON sections BEGIN
    {old_section}
    {new_section}
END;

CREATE TRIGGER IF NOT EXISTS retired_section_counts_ai AFTER INSERT ON retired_section_ids BEGIN
    INSERT INTO retired_section_counts (archived, n) VALUES (NEW.archived, 1)
    ON CONFLICT(archived) DO UPDATE SET n = n + 1;
END;

CREATE TRIGGER IF NOT EXISTS retired_section_counts_ad AFTER DELETE ON retired_section_ids BEGIN
    INSERT INTO retired_section_counts (archived, n) VALUES (OLD.archived, -1)
    ON CONFLICT(archived) DO UPDATE SET n = n - 1;
END;

CREATE TRIGGER IF NOT EXISTS retired_section_counts_au
AFTER UPDATE OF archived ON retired_section_ids BEGIN
    INSERT INTO retired_section_counts (archived, n) VALUES (OLD.archived, -1)
    ON CONFLICT(archived) DO UPDATE SET n = n - 1;
    INSERT INTO retired_section_counts (archived, n) VALUES (NEW.archived, 1)
    ON CONFLICT(archived) DO UPDATE SET n = n + 1;
END;",
        new_history = restand("NEW.section_id"),
        old_history = restand("OLD.section_id"),
        new_section = restand("NEW.id"),
        old_section = restand("OLD.id"),
    ))?;
    if !migration_ran && held == RETIRED_TRIGGER_COUNT {
        return Ok(());
    }
    conn.execute_batch(&format!(
        "DELETE FROM retired_section_ids;
INSERT INTO retired_section_ids (section_id, archived) {all};
DELETE FROM retired_section_counts;
INSERT INTO retired_section_counts (archived, n)
SELECT archived, COUNT(*) FROM retired_section_ids GROUP BY archived;",
        all = ledger_retired_ids("1"),
    ))
}

/// The two figures the retired screen's entry points show, read from the
/// stored counts so that no retired section is visited: how many sections
/// the ledger lists as retired, the record restore's pending ones
/// included, and of them how many hold an `archived` row. A plain
/// dissolve writes no archived row, so a library whose sections a detect
/// dissolved, with no cutover behind it, reads zero for the second. That
/// is what the "your matching changed" card gates on, and not the wider
/// retired list.
pub(crate) fn retired_counts(conn: &Connection) -> (u32, u32) {
    let (ledger, archived): (i64, i64) = conn
        .query_row(
            "SELECT COALESCE(SUM(n), 0), COALESCE(SUM(CASE WHEN archived THEN n END), 0)
                 FROM retired_section_counts",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap_or((0, 0));
    let pending = crate::persistence::record_restore::pending_retired_ids(conn);
    if pending.is_empty() {
        return (ledger as u32, archived as u32);
    }
    let placeholders = crate::persistence::sql::question_marks(pending.len());
    let kind = super::KIND_ARCHIVED.to_string();
    let mut params: Vec<&dyn rusqlite::ToSql> = Vec::with_capacity(pending.len() + 1);
    params.push(&kind);
    for id in &pending {
        params.push(id);
    }
    let pending_archived: i64 = conn
        .prepare(&format!(
            "SELECT COUNT(DISTINCT section_id) FROM section_history
                 WHERE kind = ?1 AND section_id IN ({placeholders})
                   AND section_id NOT IN (SELECT section_id FROM retired_section_ids)"
        ))
        .and_then(|mut stmt| stmt.query_row(params.as_slice(), |row| row.get(0)))
        .unwrap_or(0);
    (
        (ledger as u32).saturating_add(pending.len() as u32),
        (archived as u32).saturating_add(pending_archived as u32),
    )
}

/// How `section_id` left the catalogue and the live section that took its
/// ground, or `None` when the ledger holds no departure for it.
///
/// The survivor is the live end of the `into` chain: a survivor that
/// itself retired later hands on to its own, and a chain that ends in no
/// live section, or loops, names none.
pub(crate) fn retirement_of(conn: &Connection, section_id: &str) -> Option<RetiredSection> {
    retired_sections(conn)
        .into_iter()
        .find(|r| r.section_id == section_id)
}

/// What a retirement event records of a section as it left: the name it
/// was shown under, its length and its pass count, read before its row is
/// deleted. Kept by an open ingest for every section it began on, so its
/// runs record a section as it stood before the ingest.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub(crate) struct RetirementSnapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    distance_meters: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    visit_count: Option<u32>,
}

impl RetirementSnapshot {
    /// The section as the catalogue shows it now. A section with no row
    /// reads as nothing.
    pub(crate) fn read(conn: &Connection, section_id: &str) -> Self {
        let name = crate::persistence::sections::naming::pooled::section_name(conn, section_id);
        let (distance_meters, visit_count): (Option<f64>, Option<u32>) = conn
            .query_row(
                "SELECT distance_meters, visit_count FROM sections WHERE id = ?",
                [section_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .ok()
            .flatten()
            .unwrap_or((None, None));
        Self {
            name,
            distance_meters: distance_meters.filter(|d| *d > 0.0),
            visit_count,
        }
    }

    /// Write what it holds into a retirement's details.
    pub(crate) fn write_into(&self, details: &mut serde_json::Map<String, serde_json::Value>) {
        if let Some(name) = &self.name {
            details.insert("name".into(), serde_json::json!(name));
        }
        if let Some(distance) = self.distance_meters {
            details.insert("distance_meters".into(), serde_json::json!(distance));
        }
        if let Some(visits) = self.visit_count {
            details.insert("visit_count".into(), serde_json::json!(visits));
        }
    }
}

/// Add what a retirement event records of the section as it left, as the
/// catalogue shows it now.
pub(crate) fn retirement_snapshot_on(
    conn: &Connection,
    section_id: &str,
    details: &mut serde_json::Map<String, serde_json::Value>,
) {
    RetirementSnapshot::read(conn, section_id).write_into(details);
}

/// The pass count the newest archived state of a section recorded.
pub(crate) fn archived_visit_count(conn: &Connection, section_id: &str) -> Option<u32> {
    let mut stmt = conn
        .prepare(
            "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? ORDER BY id DESC",
        )
        .ok()?;
    let rows = stmt
        .query_map(params![section_id, super::KIND_ARCHIVED], |row| {
            row.get::<_, Option<String>>(0)
        })
        .ok()?;
    rows.flatten().flatten().find_map(|details| {
        serde_json::from_str::<serde_json::Value>(&details)
            .ok()?
            .get("visit_count")?
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
    })
}

/// The name of a retired section whose departure recorded none: the
/// newest name the athlete gave it, else the label it showed unnamed, its
/// number.
pub(crate) fn retired_name(conn: &Connection, section_id: &str) -> Option<String> {
    let renamed: Option<Option<String>> = conn
        .query_row(
            "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? ORDER BY id DESC LIMIT 1",
            params![section_id, super::KIND_RENAMED],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()
        .ok()
        .flatten()
        .map(|details| {
            details
                .as_deref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                .and_then(|d| d.get("to").and_then(|v| v.as_str()).map(str::to_string))
        });
    if let Some(Some(name)) = renamed {
        return Some(name);
    }
    let number: Option<u32> = conn
        .query_row(
            "SELECT number FROM section_numbers WHERE section_id = ?",
            [section_id],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    number.map(|n| {
        crate::persistence::sections::numbers::numbered_label(
            &crate::persistence::get_section_word(),
            n,
        )
    })
}

/// The length of a retired section's newest stored line.
pub(crate) fn retired_distance(
    conn: &Connection,
    section_id: &str,
    versions: &[crate::WholeNumber],
) -> Option<f64> {
    let (points, _) = section_geometry_version(conn, section_id, versions.last()?.0)?;
    Some(tracematch::matching::calculate_route_distance(&points)).filter(|d| *d > 0.0)
}

fn ledger_retired_sections(conn: &Connection) -> Vec<RetiredSection> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT h.section_id, h.kind, h.at, h.details FROM section_history h
             WHERE h.id IN (SELECT MAX(id) FROM section_history
                            WHERE kind <> 'archived' GROUP BY section_id)
               AND h.kind IN ('dissolved', 'merged', 'superseded')
               AND h.section_id NOT IN (SELECT id FROM sections)
             ORDER BY h.at DESC, h.id DESC",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, Option<String>>(3)?,
        ))
    });
    let Ok(iter) = rows else { return Vec::new() };
    iter.flatten()
        .map(|(section_id, kind, at, details)| {
            let d: serde_json::Value = details
                .as_deref()
                .and_then(|d| serde_json::from_str(d).ok())
                .unwrap_or(serde_json::Value::Null);
            let into = d
                .get("into")
                .or_else(|| d.get("superseded_by"))
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let versions: Vec<crate::WholeNumber> = section_geometry_versions(conn, &section_id)
                .into_iter()
                .map(|v| crate::WholeNumber(v.version))
                .collect();
            let name = d
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .or_else(|| retired_name(conn, &section_id));
            let distance_meters = d
                .get("distance_meters")
                .and_then(|v| v.as_f64())
                .or_else(|| retired_distance(conn, &section_id, &versions));
            let visit_count = d
                .get("visit_count")
                .and_then(|v| v.as_u64())
                .and_then(|v| u32::try_from(v).ok())
                .or_else(|| archived_visit_count(conn, &section_id));
            let restorable_version = restorable_version_of(conn, &section_id);
            RetiredSection {
                section_id,
                kind,
                at,
                into,
                versions,
                name,
                distance_meters,
                visit_count,
                restorable_version,
            }
        })
        // A superseded pair writes its covering side a `supersedes` event
        // that names no retirement, so a covering section removed later
        // without a retirement of its own is not on the list.
        .filter(|entry| entry.kind != super::KIND_SUPERSEDED || entry.into.is_some())
        .collect()
}

/// The newest archived state of `section_id` that names a sport: the
/// same rule `recreate_retired_section` applies before it refuses.
pub(crate) fn restorable_version_of(
    conn: &Connection,
    section_id: &str,
) -> Option<crate::WholeNumber> {
    let mut stmt = conn
        .prepare(
            "SELECT geometry_version, details FROM section_history
                 WHERE section_id = ? AND kind = ? AND geometry_version IS NOT NULL
                 ORDER BY id DESC",
        )
        .ok()?;
    let rows = stmt
        .query_map(params![section_id, super::KIND_ARCHIVED], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .ok()?;
    rows.flatten()
        .find(|(_, details)| {
            details
                .as_deref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                .is_some_and(|d| d.get("sport_type").and_then(|v| v.as_str()).is_some())
        })
        .map(|(version, _)| crate::WholeNumber(version))
}

/// Every live section born as a split sibling, newest birth row winning
/// for its fields. Parts are numbered over every birth in the ledger,
/// dissolved children included, so a child's number never moves when a
/// sibling leaves.
pub(crate) fn section_lineages(conn: &Connection) -> Vec<SectionLineage> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT h.section_id, h.details, s.id IS NOT NULL FROM section_history h
             LEFT JOIN sections s ON s.id = h.section_id
             WHERE h.kind = 'formed' AND h.details LIKE '%split_from%'
             ORDER BY h.id",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, bool>(2)?,
        ))
    });
    let Ok(iter) = rows else { return Vec::new() };
    let mut births: Vec<SplitBirth> = Vec::new();
    let mut live: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for (section_id, details, is_live) in iter.flatten() {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&details) else {
            continue;
        };
        let (Some(parent), Some(disc)) = (
            v.get("split_from").and_then(|x| x.as_str()),
            v.get("discriminator").and_then(|x| x.as_str()),
        ) else {
            continue;
        };
        if is_live {
            live.insert(section_id.clone());
        }
        births.push(SplitBirth {
            section_id,
            parent_id: parent.to_string(),
            discriminator: disc.to_string(),
            line_order: v
                .get("line_order")
                .and_then(|value| value.as_u64())
                .and_then(|number| u32::try_from(number).ok()),
        });
    }
    let parts = assign_parts(&births);
    let mut by_id: std::collections::BTreeMap<String, SectionLineage> =
        std::collections::BTreeMap::new();
    for birth in births {
        if !live.contains(&birth.section_id) {
            continue;
        }
        let part = parts[&birth.section_id];
        by_id.insert(
            birth.section_id.clone(),
            SectionLineage {
                section_id: birth.section_id,
                parent_id: birth.parent_id,
                discriminator: birth.discriminator,
                line_order: birth.line_order,
                part,
            },
        );
    }
    by_id.into_values().collect()
}

/// One split birth row, as the ledger recorded it.
pub(crate) struct SplitBirth {
    pub section_id: String,
    pub parent_id: String,
    pub discriminator: String,
    pub line_order: Option<u32>,
}

/// The part number of every child, from births in ledger order. Per
/// parent, a child whose recorded place no earlier child holds keeps it;
/// any other takes one more than the highest held. A child's first birth
/// row fixes its place.
pub(crate) fn assign_parts(births: &[SplitBirth]) -> std::collections::HashMap<String, u32> {
    use std::collections::{HashMap, HashSet};
    let mut parts: HashMap<String, u32> = HashMap::new();
    let mut held: HashMap<&str, HashSet<u32>> = HashMap::new();
    let mut highest: HashMap<&str, u32> = HashMap::new();
    for birth in births {
        if parts.contains_key(&birth.section_id) {
            continue;
        }
        let places = held.entry(&birth.parent_id).or_default();
        let top = highest.entry(&birth.parent_id).or_insert(0);
        let part = match birth.line_order {
            Some(order) if order > 0 && !places.contains(&order) => order,
            _ => *top + 1,
        };
        places.insert(part);
        *top = (*top).max(part);
        parts.insert(birth.section_id.clone(), part);
    }
    parts
}

pub(crate) fn section_geometry_versions(
    conn: &Connection,
    section_id: &str,
) -> Vec<SectionGeometryVersion> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT version, created_at, milestone FROM section_geometry
             WHERE section_id = ? ORDER BY version",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map(params![section_id], |row| {
        Ok(SectionGeometryVersion {
            version: row.get(0)?,
            created_at: row.get(1)?,
            milestone: row.get::<_, i64>(2)? != 0,
        })
    });
    rows.map(|iter| iter.flatten().collect())
        .unwrap_or_default()
}

/// The section's stored versions as its history lists them, oldest first:
/// each with its length and the ledger row that wrote it, and `pinned`
/// marked. A row that names a version without writing it (a revert, or the
/// cutover's kept state) is not its writer. The length is the writer's own
/// measure, so a told line costs no decode; a line no row measured is
/// decoded for it.
pub(crate) fn listed_geometry_versions(
    conn: &Connection,
    section_id: &str,
    pinned: Option<i64>,
) -> Vec<crate::FfiSectionGeometryVersion> {
    let mut writers: std::collections::HashMap<i64, (i64, String, Option<f64>)> =
        std::collections::HashMap::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT geometry_version, id, kind,
                CASE WHEN json_valid(details)
                     THEN json_extract(details, '$.measured.length_after') END
         FROM section_history
         WHERE section_id = ?1 AND geometry_version IS NOT NULL AND kind NOT IN (?2, ?3)
         ORDER BY id",
    ) {
        let rows = stmt.query_map(
            params![section_id, super::KIND_ARCHIVED, super::KIND_REVERTED],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    (
                        row.get::<_, i64>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, Option<f64>>(3).ok().flatten(),
                    ),
                ))
            },
        );
        for (version, writer) in rows.into_iter().flatten().flatten() {
            writers.entry(version).or_insert(writer);
        }
    }
    section_geometry_versions(conn, section_id)
        .into_iter()
        .map(|v| {
            let writer = writers.remove(&v.version);
            let length = writer
                .as_ref()
                .and_then(|(_, _, length)| *length)
                .or_else(|| {
                    section_geometry_version(conn, section_id, v.version)
                        .map(|(points, _)| points)
                        .filter(|points| points.len() >= 2)
                        .map(|points| tracematch::matching::calculate_route_distance(&points))
                });
            crate::FfiSectionGeometryVersion {
                pinned: pinned == Some(v.version),
                version: v.version as f64,
                created_at: v.created_at,
                milestone: v.milestone,
                length_metres: length,
                event_id: writer.as_ref().map(|(id, _, _)| *id as f64),
                event_kind: writer.map(|(_, kind, _)| kind),
            }
        })
        .collect()
}

/// The activity the athlete set as the section's reference, when the
/// newest of the section's reference set and reference reset rows is a
/// set. The section's `representative_activity_id` cannot answer this:
/// detection writes it too.
pub(crate) fn athlete_reference(conn: &Connection, section_id: &str) -> Option<String> {
    let (kind, details): (String, Option<String>) = conn
        .query_row(
            "SELECT kind, details FROM section_history
                 WHERE section_id = ? AND kind IN (?, ?)
                 ORDER BY id DESC LIMIT 1",
            params![
                section_id,
                super::KIND_REFERENCE_SET,
                super::KIND_REFERENCE_RESET
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .ok()
        .flatten()?;
    if kind != super::KIND_REFERENCE_SET {
        return None;
    }
    let details: serde_json::Value = serde_json::from_str(details.as_deref()?).ok()?;
    details
        .get("activity_id")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string)
}

pub(crate) fn section_history(conn: &Connection, section_id: &str) -> Vec<SectionHistoryEvent> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, at, kind, details, geometry_version, before_version, quiet
         FROM section_history WHERE section_id = ? ORDER BY id",
    ) else {
        return Vec::new();
    };
    let rows = stmt.query_map(params![section_id], |row| {
        Ok(SectionHistoryEvent {
            id: row.get(0)?,
            at: row.get(1)?,
            kind: row.get(2)?,
            details: row.get(3)?,
            geometry_version: row.get(4)?,
            before_version: row.get(5)?,
            quiet: row.get::<_, Option<bool>>(6)?.unwrap_or(false),
        })
    });
    rows.map(|iter| iter.flatten().collect())
        .unwrap_or_default()
}

/// The line a ledger row narrates. A row that names a version has that
/// one line or none: when pruning has taken it there is nothing to
/// narrate, and no other version stands in for it. A row that names none,
/// as a retirement does, narrates the newest stored line that decodes, or
/// the section's current line when it never stored a version.
fn row_line(
    conn: &Connection,
    section_id: &str,
    geometry_version: Option<i64>,
) -> Option<Vec<GpsPoint>> {
    let line = |version: i64| {
        section_geometry_version(conn, section_id, version)
            .map(|(points, _)| points)
            .filter(|points| points.len() >= 2)
    };
    if let Some(version) = geometry_version {
        return line(version);
    }
    Some(
        section_geometry_versions(conn, section_id)
            .iter()
            .rev()
            .find_map(|v| line(v.version))
            .or_else(|| {
                super::geometry::stored_line(conn, section_id)
                    .ok()
                    .filter(|points| points.len() >= 2)
            })
            .unwrap_or_default(),
    )
}

/// Whether the writer already judged a row's `around` list against every
/// line the change moved, so a reader does not judge it again against the
/// one line it can see.
fn around_is_judged(details: Option<&str>) -> bool {
    details
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .and_then(|value| value.get(super::AROUND_JUDGED).and_then(|v| v.as_bool()))
        == Some(true)
}

/// The ids of `activity_ids` whose track has portions on `line`, the
/// rides a change to that line can be around. A ride with no stored track
/// rides nothing, and a row with no line has no ground to ride.
pub(crate) fn rides_on_line(
    conn: &Connection,
    line: &[GpsPoint],
    activity_ids: &[String],
) -> Vec<String> {
    rides_on_line_cached(conn, line, activity_ids, &mut TrackCache::default())
}

/// Tracks decoded for [`rides_on_line_cached`], kept across its calls so a
/// pass over many rows of one section decodes each ride once.
#[derive(Default)]
pub(crate) struct TrackCache {
    tracks: std::collections::BTreeMap<String, Vec<GpsPoint>>,
    /// Rides read and found with no stored track.
    missing: std::collections::BTreeSet<String>,
}

/// [`rides_on_line`], reading each ride's track through `cache`.
pub(crate) fn rides_on_line_cached(
    conn: &Connection,
    line: &[GpsPoint],
    activity_ids: &[String],
    cache: &mut TrackCache,
) -> Vec<String> {
    if line.is_empty() || activity_ids.is_empty() {
        return Vec::new();
    }
    // Moved out of the cache for the test and back after it, so no track is
    // copied.
    let mut tracks: std::collections::BTreeMap<String, Vec<GpsPoint>> =
        std::collections::BTreeMap::new();
    for id in activity_ids {
        if tracks.contains_key(id) || cache.missing.contains(id) {
            continue;
        }
        let track = cache
            .tracks
            .remove(id)
            .or_else(|| crate::persistence::activities::pooled::gps_track(conn, id));
        match track {
            Some(track) => {
                tracks.insert(id.clone(), track);
            }
            None => {
                cache.missing.insert(id.clone());
            }
        }
    }
    let on = crate::persistence::sections::identity::arrivals_on(
        &[line],
        &tracks,
        &tracematch::SectionConfig::default(),
    );
    cache.tracks.append(&mut tracks);
    activity_ids
        .iter()
        .filter(|id| on.contains(id.as_str()))
        .cloned()
        .collect()
}

/// The rows of a section's ledger the history card lists, in order. The
/// cutover's snapshot row is bookkeeping for the diff and the backup. The
/// shape it keeps is in the version list, and the `algorithm_changed` row
/// is what tells the change.
fn listed_history(conn: &Connection, section_id: &str) -> Vec<SectionHistoryEvent> {
    let mut history = section_history(conn, section_id);
    history.retain(|event| event.kind != super::KIND_ARCHIVED);
    history
}

/// The link a row's payload resolves a section id through: its name,
/// and whether it can still be opened.
fn section_linker<'a>(
    conn: &'a Connection,
    names: &'a impl crate::persistence::sections::named::pooled::SectionNames,
) -> impl FnMut(&str) -> crate::FfiSectionLink + 'a {
    let mut target = conn
        .prepare("SELECT section_type, name, disabled, superseded_by FROM sections WHERE id = ?");
    move |id: &str| {
        let row = target.as_mut().ok().and_then(|stmt| {
            stmt.query_row(params![id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, bool>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            })
            .optional()
            .ok()
            .flatten()
        });
        match row {
            Some((section_type, name, disabled, superseded_by)) => crate::FfiSectionLink {
                id: id.to_string(),
                name: if section_type == "auto" {
                    names.name_of(id).or(name)
                } else {
                    name.or_else(|| names.name_of(id))
                },
                available: !disabled && superseded_by.is_none(),
            },
            None => crate::FfiSectionLink {
                id: id.to_string(),
                name: None,
                available: false,
            },
        }
    }
}

/// One ledger row as the history card shows it, before a record move of the
/// same instant is folded into it. A line is decoded only for what needs
/// it: the rides a row without a judged list is around, and the headline of
/// a kind the detector writes.
fn history_event(
    conn: &Connection,
    section_id: &str,
    event: SectionHistoryEvent,
    link: &mut dyn FnMut(&str) -> crate::FfiSectionLink,
) -> crate::FfiSectionHistoryEvent {
    let details = crate::persistence::sections::ledger_details::event_details(
        event.details.as_deref(),
        &event.kind,
        link,
    )
    .map(|mut details| {
        let decoded = std::cell::OnceCell::new();
        let line = || decoded.get_or_init(|| row_line(conn, section_id, event.geometry_version));
        if !around_is_judged(event.details.as_deref()) && !details.around.is_empty() {
            if let Some(line) = line() {
                details.around = rides_on_line(conn, line, &details.around);
            }
        }
        if crate::persistence::sections::ledger_details::is_summarised(&event.kind) {
            let lines = StoredPair::read(
                conn,
                section_id,
                event.geometry_version,
                event.before_version,
            );
            let (before, after) = lines.measured();
            details.summary = crate::persistence::sections::ledger_details::change_summary(
                event.details.as_deref(),
                &event.kind,
                &before,
                &after,
                !event.quiet,
                link,
            )
            .map(|mut summary| {
                summary.version_after = lines.after.as_ref().map(|(v, _)| *v as f64);
                if matches!(event.kind.as_str(), "recut" | "split") {
                    summary.version_before = lines.before.as_ref().map(|(v, _)| *v as f64);
                }
                summary
            });
        }
        details
    });
    crate::FfiSectionHistoryEvent {
        id: event.id as f64,
        at: event.at,
        details,
        kind: event.kind,
        geometry_version: event.geometry_version.map(|v| v as f64),
        quiet_count: 0,
        quiet_from: None,
        quiet_to: None,
    }
}

/// How many rows `linked_section_history` lists for a section: every row
/// but the kept archived states. A record move folds into the re-cut of its
/// instant and keeps its row, so the fold changes no count.
pub(crate) fn listed_history_count(conn: &Connection, section_id: &str) -> u32 {
    conn.query_row(
        "SELECT COUNT(*) FROM section_history WHERE section_id = ? AND kind <> ?",
        params![section_id, super::KIND_ARCHIVED],
        |row| row.get(0),
    )
    .unwrap_or(0)
}

/// Why each end of a section's line stops where it does: the records the last
/// detect kept for it, read through the ledger's own reason reader.
pub(crate) fn end_reasons_of(
    conn: &Connection,
    section_id: &str,
    line: &[crate::GpsPoint],
    names: &impl crate::persistence::sections::named::pooled::SectionNames,
) -> (Option<crate::FfiChangeReason>, Option<crate::FfiChangeReason>) {
    let records: Vec<String> = conn
        .prepare_cached("SELECT record FROM section_ends WHERE section_id = ? ORDER BY ord")
        .and_then(|mut stmt| {
            stmt.query_map(params![section_id], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()
        })
        .unwrap_or_default();
    let mut link = section_linker(conn, names);
    crate::persistence::sections::ledger_details::end_reasons(&records, line, &mut link)
}

pub(crate) fn linked_section_history(
    conn: &Connection,
    section_id: &str,
    names: &impl crate::persistence::sections::named::pooled::SectionNames,
) -> Vec<crate::FfiSectionHistoryEvent> {
    let mut link = section_linker(conn, names);
    let quiet = quiet_row_ids(conn, section_id);
    let mut events: Vec<crate::FfiSectionHistoryEvent> = Vec::new();
    for event in listed_history(conn, section_id) {
        if !quiet.contains(&event.id) {
            events.push(history_event(conn, section_id, event, &mut link));
            continue;
        }
        // A run of quiet rows reads as one entry, dated by its newest row and
        // carrying the dates of its oldest and newest.
        let at = event.at.clone();
        match events.last_mut() {
            Some(run) if run.kind == super::KIND_QUIET_REDRAWS => {
                run.quiet_count += 1;
                run.id = event.id as f64;
                run.at = at.clone();
                run.quiet_to = Some(at);
                run.geometry_version = event.geometry_version.map(|v| v as f64);
            }
            _ => events.push(crate::FfiSectionHistoryEvent {
                id: event.id as f64,
                at: at.clone(),
                details: None,
                kind: super::KIND_QUIET_REDRAWS.to_string(),
                geometry_version: event.geometry_version.map(|v| v as f64),
                quiet_count: 1,
                quiet_from: Some(at.clone()),
                quiet_to: Some(at),
            }),
        }
    }
    // The folded entry is no re-cut, so a record move beside it stays its own row.
    crate::persistence::sections::ledger_details::fold_record_moves(&mut events);
    events
}

/// The ids of a section's rows stored quiet: a redraw that moved no ground
/// worth telling.
fn quiet_row_ids(conn: &Connection, section_id: &str) -> std::collections::HashSet<i64> {
    let Ok(mut stmt) =
        conn.prepare("SELECT id FROM section_history WHERE section_id = ? AND quiet = 1")
    else {
        return Default::default();
    };
    stmt.query_map(params![section_id], |row| row.get(0))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

/// The two stored lines a row is read between: the row's own version and
/// the one it replaced, which is the version the row names as before it,
/// else, on a row written before rows named one, the version numbered
/// before it. Each is present only while its line is stored.
struct StoredPair {
    before: Option<(i64, Vec<GpsPoint>)>,
    after: Option<(i64, Vec<GpsPoint>)>,
}

impl StoredPair {
    fn read(
        conn: &Connection,
        section_id: &str,
        geometry_version: Option<i64>,
        before_version: Option<i64>,
    ) -> Self {
        let Some(version) = geometry_version else {
            return Self {
                before: None,
                after: None,
            };
        };
        let stored = |v: i64| row_line(conn, section_id, Some(v)).map(|line| (v, line));
        let replaced = before_version.or((version > 1).then(|| version - 1));
        Self {
            after: stored(version),
            before: replaced.filter(|&v| v != version).and_then(stored),
        }
    }

    /// The lines the row's figures are measured between. A row whose own
    /// line or replaced line is gone has no pair, since the nearest
    /// survivor is a different line and would state its lengths. A row
    /// that replaced nothing has its own line alone.
    fn measured(&self) -> (Vec<GpsPoint>, Vec<GpsPoint>) {
        match (&self.before, &self.after) {
            (Some((_, before)), Some((_, after))) => (before.clone(), after.clone()),
            (None, Some((version, after))) if *version <= 1 => (Vec::new(), after.clone()),
            _ => (Vec::new(), Vec::new()),
        }
    }
}

/// What a change did, read as the section's history reads the same row.
pub(crate) fn change_summary_of(
    conn: &Connection,
    change: &super::SectionChange,
    names: &impl crate::persistence::sections::named::pooled::SectionNames,
) -> Option<crate::FfiSectionChangeSummary> {
    let (before, after) =
        StoredPair::read(conn, &change.section_id, change.geometry_version, None).measured();
    let mut link = section_linker(conn, names);
    // The recent-changes read lists told rows only.
    crate::persistence::sections::ledger_details::change_summary(
        change.details.as_deref(),
        &change.kind,
        &before,
        &after,
        true,
        &mut link,
    )
}

/// The one row of `history` with `event_id`, built as `linked_section_history`
/// builds it and nothing else of the ledger. A record move folds into the
/// re-cut of the same instant, so the run of `pr_rebased` rows around the
/// row, and the row before the run, are built with it.
fn linked_event(
    conn: &Connection,
    section_id: &str,
    history: &[SectionHistoryEvent],
    event_id: i64,
    link: &mut dyn FnMut(&str) -> crate::FfiSectionLink,
) -> Option<crate::FfiSectionHistoryEvent> {
    let index = history.iter().position(|event| event.id == event_id)?;
    let mut start = index;
    while start > 0 && history[start].kind == super::KIND_PR_REBASED {
        start -= 1;
    }
    let mut end = index + 1;
    while end < history.len() && history[end].kind == super::KIND_PR_REBASED {
        end += 1;
    }
    let mut events: Vec<crate::FfiSectionHistoryEvent> = history[start..end]
        .iter()
        .cloned()
        .map(|event| history_event(conn, section_id, event, link))
        .collect();
    crate::persistence::sections::ledger_details::fold_record_moves(&mut events);
    events.into_iter().nth(index - start)
}

/// The newest stored line of a section, which the next version replaces.
pub(crate) fn newest_stored_line(conn: &Connection, section_id: &str) -> Vec<GpsPoint> {
    section_geometry_versions(conn, section_id)
        .iter()
        .rev()
        .find_map(|v| {
            section_geometry_version(conn, section_id, v.version)
                .map(|(points, _)| points)
                .filter(|points| points.len() >= 2)
        })
        .unwrap_or_default()
}

/// Every ledger row on a section that names `activity_id` or a key that
/// joined it, newest first, each row listed once.
///
/// A ride is around a change only when its track has portions on the line
/// of the row's version, so rows written before rides were attributed by
/// track do not list rides elsewhere. The fork list is not read.
///
/// A row names the key its ride had when the row was written, so the keys
/// are the ones `ride_sources::keys_of_ride` gives: the ride's own and
/// every key a copy of it joined under. Each key is looked up in turn, and a
/// row that names two of them is one row, with each relation it carries.
///
/// The rows are found through `section_history_activity`, which lists the
/// ids each row names, so the cost follows the activity and not the
/// ledger. `instr` on the quoted id then narrows them and takes no wildcard, so an
/// id carrying `%` or `_` matches only itself; the details are then parsed
/// and the id must sit in one of the keys a row attributes, so a longer id
/// that contains it, or a key that merely mentions it, is not a match. A
/// section that no longer has a row is left out.
pub(crate) fn ledger_changes_naming_activity(
    conn: &Connection,
    activity_id: &str,
    names: &std::collections::BTreeMap<String, String>,
) -> Vec<super::ActivityLedgerChange> {
    type LedgerRead = (
        i64,
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<i64>,
    );
    let keys = crate::persistence::ride_sources::keys_of_ride(conn, activity_id)
        .unwrap_or_else(|_| vec![activity_id.to_string()]);
    let mut rows: Vec<LedgerRead> = Vec::new();
    let mut listed = std::collections::HashSet::new();
    for key in &keys {
        let Ok(needle) = serde_json::to_string(key) else {
            continue;
        };
        let Ok(mut stmt) = conn.prepare(
                "SELECT h.id, h.section_id, h.at, h.kind, h.details, s.section_type, s.name,
                        h.geometry_version
                 FROM section_history h LEFT JOIN sections s ON s.id = h.section_id
                 WHERE h.details IS NOT NULL AND h.quiet = 0
                   AND h.id IN (SELECT history_id FROM section_history_activity WHERE activity_id = ?1)
                   AND instr(h.details, ?2) > 0",
            ) else {
                continue;
            };
        let Ok(found) = stmt.query_map(params![key, needle], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<i64>>(7)?,
            ))
        }) else {
            continue;
        };
        for row in found.flatten() {
            if listed.insert(row.0) {
                rows.push(row);
            }
        }
    }
    rows.sort_by(|a, b| b.2.cmp(&a.2).then(b.0.cmp(&a.0)));
    let mut found = Vec::new();
    let mut reader = ChangeReader::new(conn, names);
    for (event_id, section_id, at, kind, details, section_type, name, geometry_version) in rows {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&details) else {
            continue;
        };
        let names_one_of_keys =
            |id: Option<&str>| id.is_some_and(|id| keys.iter().any(|key| key.as_str() == id));
        let lists_it = |key: &str| {
            value
                .get(key)
                .and_then(|v| v.as_array())
                .is_some_and(|ids| ids.iter().any(|v| names_one_of_keys(v.as_str())))
        };
        let is_it = |key: &str| names_one_of_keys(value.get(key).and_then(|v| v.as_str()));
        let mut relations = Vec::new();
        if lists_it("around")
            && (value.get(super::AROUND_JUDGED).and_then(|v| v.as_bool()) == Some(true)
                || row_line(conn, &section_id, geometry_version)
                    .is_none_or(|line| !rides_on_line(conn, &line, &keys).is_empty()))
        {
            relations.push("around");
        }
        if matches!(kind.as_str(), "recut" | "split") {
            if lists_it("joined") {
                relations.push("joined");
            }
            if lists_it("left") {
                relations.push("left");
            }
        }
        if kind == super::KIND_REFERENCE_REANCHORED {
            if is_it("from") {
                relations.push("reanchored_from");
            }
            if is_it("to") {
                relations.push("reanchored_to");
            }
        }
        if kind == super::KIND_PR_REBASED {
            if is_it("from_activity_id") {
                relations.push("record_lost");
            }
            if is_it("to_activity_id") {
                relations.push("record_gained");
            }
        }
        let reference_key = match kind.as_str() {
            super::KIND_REFERENCE_ANCHORED => Some("activity"),
            super::KIND_REFERENCE_SET | super::KIND_EXPANDED => Some("activity_id"),
            _ => None,
        };
        if reference_key.is_some_and(|key| is_it(key)) {
            relations.push("reference");
        }
        if relations.is_empty() {
            continue;
        }
        let change = reader.change(LedgerRowRead {
            event_id,
            section_id,
            at,
            kind,
            section_type,
            name,
        });
        for relation in relations {
            found.push(super::ActivityLedgerChange {
                relation: relation.to_string(),
                ..change.clone()
            });
        }
    }
    // A record move is folded into the re-cut of the same instant, so
    // when that re-cut names the activity too the move is shown once, on
    // the re-cut.
    let recut_names: std::collections::HashSet<(String, String)> = found
        .iter()
        .filter(|c| c.kind == "recut")
        .map(|c| (c.section_id.clone(), c.at.clone()))
        .collect();
    found.retain(|c| {
        !(matches!(c.relation.as_str(), "record_gained" | "record_lost")
            && recut_names.contains(&(c.section_id.clone(), c.at.clone())))
    });
    found
}

/// A ledger row as the change readers take it from the table.
struct LedgerRowRead {
    event_id: i64,
    section_id: String,
    at: String,
    kind: String,
    /// `None` when the catalogue no longer holds the section.
    section_type: Option<String>,
    name: Option<String>,
}

/// Words a ledger row as the section's own history does, for a page that
/// lists changes of many sections: the activity page and a run's page.
/// The retired sections and each section's ledger are read once, however
/// many rows name them.
struct ChangeReader<'a, L: FnMut(&str) -> crate::FfiSectionLink> {
    conn: &'a Connection,
    names: &'a std::collections::BTreeMap<String, String>,
    retired: Option<std::collections::HashMap<String, RetiredSection>>,
    ledgers: std::collections::BTreeMap<String, Vec<SectionHistoryEvent>>,
    link: L,
}

impl<'a> ChangeReader<'a, Box<dyn FnMut(&str) -> crate::FfiSectionLink + 'a>> {
    fn new(conn: &'a Connection, names: &'a std::collections::BTreeMap<String, String>) -> Self {
        Self {
            conn,
            names,
            retired: None,
            ledgers: std::collections::BTreeMap::new(),
            link: Box::new(section_linker(conn, names)),
        }
    }
}

impl<L: FnMut(&str) -> crate::FfiSectionLink> ChangeReader<'_, L> {
    /// The row with its section's name now, or the one its retirement
    /// kept, whether it opens, the section that took its ground and the
    /// row's summary. The relation is left empty for the caller.
    fn change(&mut self, row: LedgerRowRead) -> super::ActivityLedgerChange {
        let conn = self.conn;
        let gone = row.section_type.is_none();
        let retirement = if gone {
            self.retired
                .get_or_insert_with(|| {
                    retired_sections(conn)
                        .into_iter()
                        .map(|r| (r.section_id.clone(), r))
                        .collect()
                })
                .get(&row.section_id)
        } else {
            None
        };
        let section_type = row.section_type.unwrap_or_default();
        let section_name = if gone {
            retirement
                .and_then(|r| r.name.clone())
                .or_else(|| retired_name(conn, &row.section_id))
        } else if section_type == "auto" {
            self.names.get(&row.section_id).cloned().or(row.name)
        } else {
            row.name
                .or_else(|| self.names.get(&row.section_id).cloned())
        };
        let survivor_id = retirement.and_then(|r| r.into.clone());
        let available = (self.link)(&row.section_id).available;
        let survivor = survivor_id.as_deref().map(|id| (self.link)(id));
        let history = self
            .ledgers
            .entry(row.section_id.clone())
            .or_insert_with(|| listed_history(conn, &row.section_id));
        let summary = linked_event(conn, &row.section_id, history, row.event_id, &mut self.link)
            .and_then(|event| event.details)
            .and_then(|details| details.summary);
        super::ActivityLedgerChange {
            summary,
            event_id: crate::WholeNumber(row.event_id),
            section_id: row.section_id,
            section_name,
            section_type,
            at: row.at,
            kind: row.kind,
            relation: String::new(),
            available,
            survivor,
        }
    }
}

/// The ledger kinds a run's page lists, the ones its counts are made of:
/// a section formed or restored, re-cut or split, merged or dissolved.
pub(crate) const RUN_LISTED_KINDS: &str =
    "'formed', 'restored', 'recut', 'split', 'merged', 'dissolved'";

/// How many told changes the ledger holds under `run_key`.
pub(crate) fn run_change_count(conn: &Connection, run_key: &str) -> rusqlite::Result<u32> {
    conn.prepare_cached(&format!(
        "SELECT COUNT(*) FROM section_history
             WHERE run_key = ?1 AND quiet = 0 AND kind IN ({RUN_LISTED_KINDS})"
    ))?
    .query_row([run_key], |row| row.get(0))
}

/// The told changes the ledger holds under `run_key`, in the order the run
/// wrote them, `limit` of them after the first `offset`. The key is the one
/// the run's transaction held, so a change made outside the run in the
/// same second is not one of them. Each reads as the section's own history
/// reads it, with the relation `run`.
pub(crate) fn run_changes(
    conn: &Connection,
    run_key: &str,
    offset: u32,
    limit: u32,
) -> rusqlite::Result<Vec<super::ActivityLedgerChange>> {
    let rows: Vec<LedgerRowRead> = conn
        .prepare_cached(&format!(
            "SELECT h.id, h.section_id, h.at, h.kind, s.section_type, s.name
                 FROM section_history h LEFT JOIN sections s ON s.id = h.section_id
                 WHERE h.run_key = ?1 AND h.quiet = 0 AND h.kind IN ({RUN_LISTED_KINDS})
                 ORDER BY h.id LIMIT ?2 OFFSET ?3"
        ))?
        .query_map(params![run_key, limit, offset], |row| {
            Ok(LedgerRowRead {
                event_id: row.get(0)?,
                section_id: row.get(1)?,
                at: row.get(2)?,
                kind: row.get(3)?,
                section_type: row.get(4)?,
                name: row.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let ids: Vec<&str> = rows.iter().map(|row| row.section_id.as_str()).collect();
    let names = crate::persistence::sections::named::pooled::overlay_names_for(conn, &ids);
    let mut reader = ChangeReader::new(conn, &names);
    Ok(rows
        .into_iter()
        .map(|row| super::ActivityLedgerChange {
            relation: "run".to_string(),
            ..reader.change(row)
        })
        .collect())
}

pub(crate) fn pinned_section_version(conn: &Connection, section_id: &str) -> Option<i64> {
    conn.query_row(
        "SELECT version FROM section_pins WHERE section_id = ?",
        params![section_id],
        |row| row.get(0),
    )
    .optional()
    .ok()
    .flatten()
}
