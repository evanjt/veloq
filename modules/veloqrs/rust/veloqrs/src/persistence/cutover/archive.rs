//! The archive a cutover keeps before its detect wipes the catalogue, and the
//! archive tables an older build wrote, carried into the ledger.

use super::*;

/// One section the archive is about to snapshot, read before its line is
/// resolved.
struct ArchivableSection {
    id: String,
    name: Option<String>,
    sport_type: String,
    blob: Option<Vec<u8>>,
    json: Option<String>,
    distance_meters: f64,
    visit_count: Option<u32>,
    created_at: Option<String>,
    rep_activity_id: Option<String>,
    rep_start: Option<u32>,
    rep_end: Option<u32>,
    rep_reversed: bool,
    consensus: bool,
}

/// The first and last `section_history` id one archive wrote under `token`.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(super) struct ArchiveRange {
    token: String,
    first: Option<i64>,
    last: Option<i64>,
}

/// The range this library's archive wrote under `token`, if it wrote one.
pub(super) fn archive_range_on(
    conn: &rusqlite::Connection,
    token: &str,
) -> rusqlite::Result<Option<ArchiveRange>> {
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?",
            params![CUTOVER_ARCHIVE_KEY],
            |row| row.get(0),
        )
        .optional()?;
    Ok(stored
        .and_then(|json| serde_json::from_str::<ArchiveRange>(&json).ok())
        .filter(|range| range.token == token))
}

fn store_archive_range_on(
    conn: &rusqlite::Connection,
    range: &ArchiveRange,
) -> rusqlite::Result<()> {
    let json = serde_json::to_string(&range)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
        params![CUTOVER_ARCHIVE_KEY, json],
    )?;
    Ok(())
}

/// What an archived row says about the section besides its shape.
fn archived_details(
    token: &str,
    name: Option<&str>,
    sport_type: &str,
    distance_meters: f64,
    visit_count: Option<u32>,
    created_at: Option<&str>,
) -> String {
    serde_json::json!({
        "token": token,
        "name": name,
        "sport_type": sport_type,
        "distance_meters": distance_meters,
        "visit_count": visit_count,
        "created_at": created_at,
    })
    .to_string()
}

/// One archived row: section id, details and the version that draws the state.
pub(super) type ArchivedRow = (String, Option<String>, Option<i64>);

/// The archived rows of `token` inside `range`.
pub(super) fn archived_rows_in(
    conn: &rusqlite::Connection,
    range: &ArchiveRange,
) -> rusqlite::Result<Vec<ArchivedRow>> {
    let (Some(first), Some(last)) = (range.first, range.last) else {
        return Ok(Vec::new());
    };
    let mut stmt = conn.prepare(
        "SELECT section_id, details, geometry_version FROM section_history
         WHERE id BETWEEN ? AND ? AND kind = ? AND json_extract(details, '$.token') = ?
         ORDER BY id",
    )?;
    stmt.query_map(params![first, last, KIND_ARCHIVED, range.token], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })?
    .collect()
}

impl PersistentEngine {
    /// Step 1: keep every auto section about to be wiped as a ledger state.
    /// The row predicate is `write_catalogue`'s DELETE predicate: exactly the
    /// rows the coming detect destroys, no more.
    ///
    /// Each state is an `archived` history row and the milestone version it
    /// names, written in one transaction with the range they occupy.
    pub(in crate::persistence) fn archive_current_catalogue(&self) -> rusqlite::Result<u32> {
        // Immediate, because it reads before it writes: a deferred one whose
        // read predates a regroup's commit on another connection cannot take
        // the write lock afterwards and fails without waiting.
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;

        // Write-once per token. A run that died after the switch and before
        // the promotion retries with the new catalogue already on disk, and
        // archiving again would bury the snapshot the diff needs.
        if let Some(range) = archive_range_on(&tx, CUTOVER_ID)? {
            let kept = archived_rows_in(&tx, &range)?.len() as u32;
            info!("veloqrs: [cutover] Reusing archive of {} sections", kept);
            return Ok(kept);
        }

        let mut stmt = tx.prepare(&format!(
            "SELECT id,
                    COALESCE(name, (SELECT i.name FROM section_intents i
                                    WHERE i.id = 'ni_bf_' || sections.id
                                      AND i.kind = 'named')),
                    sport_type, polyline_blob, polyline_json,
                    distance_meters, visit_count, created_at,
                    representative_activity_id, rep_start_index, rep_end_index,
                    geometry_source IS 'consensus', rep_reversed
             FROM sections
             WHERE {}",
            crate::persistence::sections::DERIVED_SECTION_PREDICATE
        ))?;
        let archivable: Vec<ArchivableSection> = stmt
            .query_map([], |row| {
                Ok(ArchivableSection {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    sport_type: row.get(2)?,
                    blob: row.get(3)?,
                    json: row.get(4)?,
                    distance_meters: row.get(5)?,
                    visit_count: row.get(6)?,
                    created_at: row.get(7)?,
                    rep_activity_id: row.get(8)?,
                    rep_start: row.get(9)?,
                    rep_end: row.get(10)?,
                    consensus: row.get(11)?,
                    rep_reversed: row.get(12)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);

        let mut range = ArchiveRange {
            token: CUTOVER_ID.to_string(),
            first: None,
            last: None,
        };
        for section in &archivable {
            // An averaged line belongs to no activity, so its range is not
            // its provenance and the line is kept whole.
            let reference = geometry::reference(
                section.rep_activity_id.as_deref(),
                section.rep_start,
                section.rep_end,
                section.rep_reversed,
            )
            .filter(|_| !section.consensus);
            let line = geometry::line(
                &tx,
                section.blob.as_deref(),
                section.json.as_deref(),
                reference,
            )
            .unwrap_or_default();
            let version = history::record_archived_geometry_on(&tx, &section.id, &line, reference)?;
            let details = archived_details(
                CUTOVER_ID,
                section.name.as_deref(),
                &section.sport_type,
                section.distance_meters,
                section.visit_count,
                section.created_at.as_deref(),
            );
            let row = changes::write_change_on(
                &tx,
                changes::ChangeDraft::new(&section.id, KIND_ARCHIVED, changes::Actor::Upgrade)
                    .details(Some(details))
                    .version(version),
            )?;
            range.first.get_or_insert(row);
            range.last = Some(row);
        }
        store_archive_range_on(&tx, &range)?;

        tx.commit()?;
        info!(
            "veloqrs: [cutover] Archived {} auto sections into the ledger under token '{}'",
            archivable.len(),
            CUTOVER_ID
        );
        Ok(archivable.len() as u32)
    }
}
// ───────────────────────────────────────────────────────────────────
// The archive an older build wrote
// ───────────────────────────────────────────────────────────────────

/// One row of the archive tables an older build wrote.
struct LegacyArchiveRow {
    token: String,
    section_id: String,
    name: Option<String>,
    sport_type: String,
    blob: Option<Vec<u8>>,
    json: Option<String>,
    distance_meters: f64,
    visit_count: Option<u32>,
    created_at: Option<String>,
}

/// Carry the archive tables an older build wrote into the ledger, before the
/// migration that drops them. Returns how many states it wrote.
///
/// A row whose line is still stored keeps it, as the version that already
/// draws it when the ledger holds one, and otherwise as a new milestone named
/// by the live row's range when that range re-slices to it. A row a promotion
/// trimmed has no line left, so it names the shape the cutover's own detect
/// milestoned when it replaced the section, or no shape at all. Its name,
/// sport, distance, count and birth travel either way. The rows get their
/// range, so an in-flight cutover's retry reads them as its snapshot.
///
/// Idempotent, so a kill between this commit and the drop repeats nothing.
pub(in crate::persistence) fn carry_legacy_archive_into_ledger(
    conn: &rusqlite::Connection,
) -> rusqlite::Result<u32> {
    carry_legacy_archive_between(conn, conn)
}

/// The same carry with the archive read from `source` and the ledger written
/// in `conn`, which is how a quarantine salvage moves a file's archive into
/// the fresh library. The ledger rows the carry keys on (`algorithm_changed`
/// versions, live section ranges) are read from `conn`, so they must already
/// be salvaged.
pub(in crate::persistence) fn carry_legacy_archive_between(
    source: &rusqlite::Connection,
    conn: &rusqlite::Connection,
) -> rusqlite::Result<u32> {
    let present: bool = source.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master
                       WHERE type = 'table' AND name = 'section_catalogue_archive')",
        [],
        |row| row.get(0),
    )?;
    if !present {
        return Ok(0);
    }
    let rows: Vec<LegacyArchiveRow> = {
        let mut stmt = source.prepare(
            "SELECT token, section_id, name, sport_type, polyline_blob, polyline_json,
                    distance_meters, visit_count, created_at
             FROM section_catalogue_archive ORDER BY token, section_id",
        )?;
        stmt.query_map([], |row| {
            Ok(LegacyArchiveRow {
                token: row.get(0)?,
                section_id: row.get(1)?,
                name: row.get(2)?,
                sport_type: row.get(3)?,
                blob: row.get(4)?,
                json: row.get(5)?,
                distance_meters: row.get(6)?,
                visit_count: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?
    };
    if rows.is_empty() {
        return Ok(0);
    }

    let tx = crate::persistence::WriteTxn::begin(conn)?;
    let mut range = ArchiveRange {
        token: CUTOVER_ID.to_string(),
        first: None,
        last: None,
    };
    let mut written = 0u32;
    for row in rows {
        let carried: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM section_history
                           WHERE section_id = ? AND kind = ?
                             AND json_extract(details, '$.token') = ?)",
            params![row.section_id, KIND_ARCHIVED, row.token],
            |r| r.get(0),
        )?;
        if carried {
            continue;
        }
        // When the cutover's detect replaced the section, which is the moment
        // the archived shape stopped being the live one.
        let replaced: Option<(String, Option<i64>)> = tx
            .query_row(
                "SELECT at, geometry_version FROM section_history
                 WHERE section_id = ? AND kind = 'algorithm_changed' ORDER BY id LIMIT 1",
                params![row.section_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let line = codec::decode_polyline_row(row.blob.as_deref(), row.json.as_deref())
            .unwrap_or_default();
        let version = if line.is_empty() {
            let milestoned = replaced.as_ref().and_then(|(_, version)| *version);
            match milestoned {
                Some(version) => tx
                    .query_row(
                        "SELECT version FROM section_geometry WHERE section_id = ? AND version = ?",
                        params![row.section_id, version],
                        |r| r.get::<_, i64>(0),
                    )
                    .optional()?,
                None => None,
            }
        } else {
            // Read forwards: the carry runs on an upgrade before the migration
            // that lets a line run backwards, and every line it reads was cut
            // forwards.
            let live: Option<(Option<String>, Option<u32>, Option<u32>)> = tx
                .query_row(
                    "SELECT representative_activity_id, rep_start_index, rep_end_index
                     FROM sections WHERE id = ? AND geometry_source = 'exact'",
                    params![row.section_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let reference = live.as_ref().and_then(|(id, start, end)| {
                let reference = geometry::reference(id.as_deref(), *start, *end, false)?;
                let sliced = geometry::rebuild(&tx, reference)?;
                (codec::encode_polyline(&sliced) == codec::encode_polyline(&line))
                    .then_some(reference)
            });
            history::record_archived_geometry_on(&tx, &row.section_id, &line, reference)?
        };
        let details = archived_details(
            &row.token,
            row.name.as_deref(),
            &row.sport_type,
            row.distance_meters,
            row.visit_count,
            row.created_at.as_deref(),
        );
        let id = changes::write_change_on(
            &tx,
            changes::ChangeDraft::new(&row.section_id, KIND_ARCHIVED, changes::Actor::Upgrade)
                .details(Some(details))
                .version(version)
                .at(replaced.as_ref().map(|(at, _)| at.as_str())),
        )?;
        if row.token == CUTOVER_ID {
            range.first.get_or_insert(id);
            range.last = Some(id);
        }
        written += 1;
    }
    if range.first.is_some() {
        store_archive_range_on(&tx, &range)?;
    }
    tx.commit()?;
    Ok(written)
}
