//! The ground a restored section or route is placed on: archived states the
//! record carries, the line a ground names, and the section or route group it
//! matches.

use super::*;

/// An archived section state the record carried whose ground is readable here
/// but covered by no local section yet.
pub(super) struct PendingArchived {
    pub(super) row: RecordRow,
    pub(super) section_id: String,
    pub(super) version: i64,
    pub(super) points: Vec<GpsPoint>,
}

pub(super) fn pending_archived(conn: &Connection) -> Vec<PendingArchived> {
    let Ok(rows) = pending_record_rows_from_conn(conn) else {
        return Vec::new();
    };
    rows.into_iter()
        .filter_map(|row| {
            if row.table != "section_history"
                || string(&row.values, "kind") != Some(sections::KIND_ARCHIVED)
            {
                return None;
            }
            let section_id = string(&row.values, "section_id")?.to_string();
            let version = integer(&row.values, "geometry_version")?;
            let points = ground_line(conn, row.ground.as_ref()?)?;
            if matches!(
                matching_section(conn, &points, MatchScope::Any),
                Ok(Some(_))
            ) {
                return None;
            }
            Some(PendingArchived {
                row,
                section_id,
                version,
                points,
            })
        })
        .collect()
}

/// The sections the pending archived states belong to, each once.
pub(crate) fn pending_retired_ids(conn: &Connection) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for state in pending_archived(conn) {
        if !ids.contains(&state.section_id) {
            ids.push(state.section_id);
        }
    }
    ids
}

/// The pending archived states as retired sections, so the athlete can roll
/// back to one before any local section stands on its ground.
pub(crate) fn pending_retired_sections(conn: &Connection) -> Vec<sections::RetiredSection> {
    let mut retired: Vec<sections::RetiredSection> = Vec::new();
    for state in pending_archived(conn) {
        let at = string(&state.row.values, "at")
            .unwrap_or_default()
            .to_string();
        match retired
            .iter_mut()
            .find(|r| r.section_id == state.section_id)
        {
            Some(existing) => {
                existing.versions.push(crate::WholeNumber(state.version));
                existing.at = existing.at.clone().max(at);
            }
            None => retired.push(sections::RetiredSection {
                section_id: state.section_id,
                kind: "superseded".to_string(),
                at,
                into: None,
                versions: vec![crate::WholeNumber(state.version)],
                name: None,
                distance_meters: None,
                visit_count: None,
                restorable_version: None,
            }),
        }
    }
    for r in &mut retired {
        r.versions.sort_unstable();
        r.name = sections::history::pooled::retired_name(conn, &r.section_id);
        r.distance_meters =
            sections::history::pooled::retired_distance(conn, &r.section_id, &r.versions);
        r.visit_count = sections::history::pooled::archived_visit_count(conn, &r.section_id);
    }
    retired
}

/// The line of one pending archived state, for drawing it before it is placed.
pub(crate) fn pending_archived_line(
    conn: &Connection,
    section_id: &str,
    version: i64,
) -> Option<Vec<GpsPoint>> {
    pending_archived(conn)
        .into_iter()
        .find(|s| s.section_id == section_id && s.version == version)
        .map(|s| s.points)
}

impl PersistentEngine {
    /// Place a pending archived state under its own id: its geometry is stored
    /// from the row's ground, its ledger row is written and the pending row is
    /// dropped. False when no pending state names that id and version. The
    /// caller then recreates the section from the ledger row, as it does for
    /// any retired section.
    pub(crate) fn adopt_pending_archived_state(
        &mut self,
        section_id: &str,
        version: i64,
    ) -> Result<bool, String> {
        let Some(state) = pending_archived(&self.db)
            .into_iter()
            .find(|s| s.section_id == section_id && s.version == version)
        else {
            return Ok(false);
        };
        let live: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?)",
                [section_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if live {
            return Ok(false);
        }
        let (Some(ground), Some(at), Some(kind)) = (
            state.row.ground.as_ref(),
            string(&state.row.values, "at"),
            string(&state.row.values, "kind"),
        ) else {
            return Ok(false);
        };
        let stored = store_restored_geometry(
            &self.db,
            section_id,
            version,
            Some(at),
            ground,
            &state.points,
            false,
        )?;
        sections::changes::place_carried_on(
            &self.db,
            &sections::changes::CarriedRow::from_values(
                &state.row.values,
                section_id,
                at,
                kind,
                Some(stored),
            ),
        )
        .map_err(|e| e.to_string())?;
        let remaining: Vec<RecordRow> = self
            .pending_record_rows()?
            .into_iter()
            .filter(|row| {
                !(row.table == "section_history"
                    && string(&row.values, "section_id") == Some(section_id)
                    && integer(&row.values, "geometry_version") == Some(version)
                    && string(&row.values, "kind") == Some(sections::KIND_ARCHIVED))
            })
            .collect();
        self.set_setting(
            PENDING_KEY,
            &serde_json::to_string(&remaining).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        Ok(true)
    }
}

/// A section's reference (activity id, start and end index, read backwards) and the line
/// rebuilt from it.
pub(super) type ReferencedLine<'a> = ((&'a str, u32, u32, bool), Vec<GpsPoint>);

pub(super) fn ground_reference(ground: &RecordGround) -> Option<(&str, u32, u32, bool)> {
    sections::geometry::reference(
        ground.rep_activity_id.as_deref(),
        ground.rep_start_index.and_then(|n| u32::try_from(n).ok()),
        ground.rep_end_index.and_then(|n| u32::try_from(n).ok()),
        ground.rep_reversed,
    )
}

pub(super) fn exact_line<'a>(
    conn: &rusqlite::Connection,
    ground: &'a RecordGround,
) -> Option<ReferencedLine<'a>> {
    let reference = ground_reference(ground)?;
    let points = sections::geometry::rebuild_counted(conn, reference, ground.point_count)?;
    Some((reference, points))
}

/// How far a re-sliced point may sit from the carried line and still be the
/// same point, in metres. Wide enough for the polyline codec's rounding.
pub(super) const CARRIED_LINE_TOLERANCE_M: f64 = 1.0;

pub(super) fn carried_line(ground: &RecordGround) -> Option<Vec<GpsPoint>> {
    let points = match (&ground.polyline_json, &ground.polyline_encoded) {
        (Some(json), _) => serde_json::from_str::<Vec<GpsPoint>>(json).ok()?,
        (None, Some(encoded)) => {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .ok()?;
            codec::decode_polyline(&bytes)?
        }
        (None, None) => return None,
    };
    (points.len() >= 2).then_some(points)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ground(json: Option<String>, encoded: Option<String>) -> RecordGround {
        RecordGround {
            rep_activity_id: None,
            rep_start_index: None,
            rep_end_index: None,
            rep_reversed: false,
            point_count: None,
            polyline_json: json,
            polyline_encoded: encoded,
            activity_ids: None,
            milestone: None,
            version_created_at: None,
            version_missing: false,
        }
    }

    #[test]
    fn a_carried_line_reads_from_json_points_or_the_encoded_bytes() {
        use base64::Engine;
        let line: Vec<GpsPoint> = (0..5)
            .map(|i| GpsPoint::new(46.0 + f64::from(i) * 0.0005, 7.0))
            .collect();
        let json = serde_json::to_string(&line).unwrap();
        let encoded =
            base64::engine::general_purpose::STANDARD.encode(codec::encode_polyline(&line));
        assert_eq!(
            carried_line(&ground(Some(json), None)).map(|p| p.len()),
            Some(5)
        );
        assert_eq!(
            carried_line(&ground(None, Some(encoded))).map(|p| p.len()),
            Some(5)
        );
        assert!(carried_line(&ground(None, Some("not base64!".into()))).is_none());
        assert!(carried_line(&ground(None, None)).is_none());
    }
}

/// Where a restored hand-cut lands: its source ride, its half-open range when
/// the ride still indexes it, and its line.
pub(super) struct CutGround {
    pub(super) source: String,
    pub(super) range: Option<(u32, u32)>,
    pub(super) points: Vec<GpsPoint>,
}

/// A hand-cut's ground, or `None` while the source ride is not stored here
/// and the server has not answered that it is gone.
///
/// A counted triple rebuilds as it stands. An uncounted one, which is what an
/// older backup carries, is trusted only where its slice is the carried line
/// point for point. Anything else keeps the ride and takes the carried line,
/// and a triple with neither count nor line is trusted where it indexes the ride.
pub(super) fn cut_line(conn: &rusqlite::Connection, ground: &RecordGround) -> Option<CutGround> {
    let source = ground
        .rep_activity_id
        .as_deref()
        .filter(|id| !id.is_empty())?;
    if let Some(((_, start, end, _), points)) = exact_line(conn, ground) {
        return Some(CutGround {
            source: source.to_string(),
            range: Some((start, end)),
            points,
        });
    }
    let stored: bool = conn
        .query_row(
            "SELECT 1 FROM gps_tracks WHERE activity_id = ?",
            [source],
            |_| Ok(()),
        )
        .optional()
        .ok()
        .flatten()
        .is_some();
    if !stored {
        // A ride the server no longer has never arrives, so its line is all
        // the ground the cut will ever have.
        let gone = id_set_from_conn(conn, UNAVAILABLE_KEY)
            .ok()?
            .contains(source);
        return gone
            .then(|| carried_line(ground))
            .flatten()
            .map(|points| CutGround {
                source: source.to_string(),
                range: None,
                points,
            });
    }
    let Some(carried) = carried_line(ground) else {
        // A `.veloq` file kept only the triple, so with no count and no line a
        // slice that indexes the stored ride is all the ground it can name.
        if ground.point_count.is_some() {
            return None;
        }
        let reference = ground_reference(ground)?;
        let points = sections::geometry::rebuild(conn, reference)?;
        return Some(CutGround {
            source: source.to_string(),
            range: Some((reference.1, reference.2)),
            points,
        });
    };
    if ground.point_count.is_none()
        && let Some(reference) = ground_reference(ground)
        && let Some(slice) = sections::geometry::rebuild(conn, reference)
        && slice.len() == carried.len()
        && slice.iter().zip(&carried).all(|(a, b)| {
            tracematch::geo_utils::haversine_distance(a, b) <= CARRIED_LINE_TOLERANCE_M
        })
    {
        return Some(CutGround {
            source: source.to_string(),
            range: Some((reference.1, reference.2)),
            points: slice,
        });
    }
    Some(CutGround {
        source: source.to_string(),
        range: None,
        points: carried,
    })
}

pub(super) fn ground_line(
    conn: &rusqlite::Connection,
    ground: &RecordGround,
) -> Option<Vec<GpsPoint>> {
    exact_line(conn, ground)
        .map(|(_, points)| points)
        .or_else(|| carried_line(ground))
}

/// The version of `section_id` that draws a restored record's line, written
/// when none does, and returned. A version this library already stores that
/// draws the line over the record's range is the one, `imported_version` first;
/// a new one takes `imported_version` while it is free. Either is a milestone,
/// so retention keeps what a record names, and is dated no later than the time
/// the record carries for it, or `named_at`, the time of the row that names it,
/// when it carries none.
pub(super) fn store_restored_geometry(
    conn: &rusqlite::Connection,
    section_id: &str,
    imported_version: i64,
    named_at: Option<&str>,
    ground: &RecordGround,
    points: &[GpsPoint],
    own: bool,
) -> Result<i64, String> {
    let reference = ground_reference(ground);
    let dated = ground.version_created_at.as_deref().or(named_at);
    let occupied: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM section_geometry WHERE section_id = ?1 AND version = ?2)",
            params![section_id, imported_version],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    // On the section the row names, a free version number is that section's
    // own version, kept apart from an earlier one that drew the same line.
    let drawn = if own && !occupied {
        None
    } else {
        sections::history::version_drawing_on(
            conn,
            section_id,
            points,
            reference,
            Some(imported_version),
        )
        .map_err(|e| e.to_string())?
    };
    // The mark the library kept the version under. A record that does not
    // say keeps it as a milestone, so nothing prunes a version a row names.
    let milestone = ground.milestone.unwrap_or(true);
    if let Some(version) = drawn {
        conn.execute(
            "UPDATE section_geometry SET milestone = MAX(milestone, ?4),
                 created_at = CASE WHEN ?3 IS NOT NULL AND ?3 < created_at THEN ?3
                                   ELSE created_at END
             WHERE section_id = ?1 AND version = ?2",
            params![section_id, version, dated, milestone],
        )
        .map_err(|e| e.to_string())?;
        return Ok(version);
    }
    let version = if occupied {
        sections::history::next_geometry_version(conn, section_id).map_err(|e| e.to_string())?
    } else {
        imported_version
    };
    let exact = exact_line(conn, ground);
    let source = if exact.is_some() {
        "exact"
    } else if reference.is_some() {
        "orphaned"
    } else {
        "consensus"
    };
    // Stored as the ledger stores a version: a range that re-slices to the
    // line here holds no second copy of it.
    let blob = sections::history::version_blob(points, exact.as_ref().map(|(_, p)| p.as_slice()));
    conn.execute(
        "INSERT INTO section_geometry (section_id, version, created_at, encoding, blob, milestone,
             rep_activity_id, rep_start_index, rep_end_index, rep_reversed, source, point_count)
         VALUES (?1, ?2, COALESCE(?10, datetime('now')), 1, ?3, ?11, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            section_id,
            version,
            blob,
            reference.map(|r| r.0),
            reference.map(|r| r.1),
            reference.map(|r| r.2),
            reference.is_some_and(|r| r.3),
            source,
            ground.point_count,
            dated,
            milestone
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(version)
}

/// Pin `section_id` at the version that draws a restored pin's line, at the
/// time the pin was made.
pub(super) fn place_restored_pin(
    conn: &rusqlite::Connection,
    section_id: &str,
    imported_version: i64,
    row: &RecordRow,
    ground: &RecordGround,
    points: &[GpsPoint],
) -> Result<(), String> {
    let pinned_at = string(&row.values, "created_at");
    let version = store_restored_geometry(
        conn,
        section_id,
        imported_version,
        pinned_at,
        ground,
        points,
        false,
    )?;
    conn.execute(
        "INSERT INTO section_pins (section_id, version, created_at)
         VALUES (?1, ?2, COALESCE(?3, datetime('now')))
         ON CONFLICT(section_id) DO UPDATE SET version = excluded.version,
             created_at = excluded.created_at",
        params![section_id, version, pinned_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// The local route group a restored route decision belongs to, by membership.
///
/// A group holding the old representative wins, since that ride defined the
/// route the athlete named. Otherwise the group sharing the most of the old
/// members does, ties to the lowest id. No shared member means no ground here
/// yet, and the decision waits.
pub(super) fn route_group(
    conn: &Connection,
    ground: &RecordGround,
) -> Result<Option<String>, String> {
    Ok(route_group_match(conn, ground, &|_| false)?.map(|(id, _)| id))
}

/// How closely a local route matches a restored ground: whether it holds the
/// old representative, then how many of the old members it shares.
pub(super) type RouteMatch = (bool, usize);

/// [`route_group`] with the match that chose it.
pub(super) fn route_group_match(
    conn: &Connection,
    ground: &RecordGround,
    claimed: &dyn Fn(&str) -> bool,
) -> Result<Option<(String, RouteMatch)>, String> {
    let representative = ground.rep_activity_id.as_deref();
    let mut members: BTreeSet<&str> = ground
        .activity_ids
        .iter()
        .flatten()
        .map(String::as_str)
        .collect();
    members.extend(representative);
    if members.is_empty() {
        return Ok(None);
    }
    let mut stmt = conn
        .prepare(
            "SELECT id, representative_id, activity_ids, activity_ids_blob FROM route_groups
             ORDER BY id",
        )
        .map_err(|e| e.to_string())?;
    let groups = stmt
        .query_map([], |row| {
            let id: String = row.get(0)?;
            let mut local = super::super::routes::decode_activity_ids(row, &id, 2, 3)?;
            local.push(row.get(1)?);
            Ok((id, local))
        })
        .map_err(|e| e.to_string())?;
    let mut best: Option<(bool, usize, String)> = None;
    for group in groups {
        let Ok((id, local)) = group else { continue };
        if claimed(&id) {
            continue;
        }
        let holds_representative = representative.is_some_and(|rep| local.iter().any(|a| a == rep));
        let shared = local
            .iter()
            .map(String::as_str)
            .collect::<BTreeSet<_>>()
            .intersection(&members)
            .count();
        if shared == 0 {
            continue;
        }
        if best
            .as_ref()
            .is_none_or(|(rep, count, _)| (holds_representative, shared) > (*rep, *count))
        {
            best = Some((holds_representative, shared, id));
        }
    }
    Ok(best.map(|(rep, shared, id)| (id, (rep, shared))))
}

#[derive(Clone, Copy)]
pub(super) enum MatchScope {
    Any,
    Custom,
    UserAuto,
    Auto,
}

pub(super) fn matching_section(
    conn: &rusqlite::Connection,
    footprint: &[GpsPoint],
    scope: MatchScope,
) -> Result<Option<String>, String> {
    matching_unclaimed_section(conn, footprint, scope, &|_| false)
}

/// [`matching_section`] among the sections `claimed` does not hold, so a
/// record whose closest ground another record of the restore already took
/// lands on the next closest.
pub(super) fn matching_unclaimed_section(
    conn: &rusqlite::Connection,
    footprint: &[GpsPoint],
    scope: MatchScope,
    claimed: &dyn Fn(&str) -> bool,
) -> Result<Option<String>, String> {
    let core = trim_core(footprint);
    let mut stmt = conn
        .prepare(
            "SELECT id, polyline_blob, polyline_json, created_at FROM sections
         WHERE disabled = 0 AND (?1 = 0 OR (?1 = 1 AND section_type = 'custom')
             OR (?1 = 2 AND section_type = 'auto' AND is_user_defined = 1)
             OR (?1 = 3 AND section_type = 'auto'))",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            [match scope {
                MatchScope::Any => 0,
                MatchScope::Custom => 1,
                MatchScope::UserAuto => 2,
                MatchScope::Auto => 3,
            }],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<Vec<u8>>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                ))
            },
        )
        .map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    for row in rows {
        let (id, blob, json, created_at) = row.map_err(|e| e.to_string())?;
        if claimed(&id) {
            continue;
        }
        let Ok(line) = codec::decode_polyline_row(blob.as_deref(), json.as_deref()) else {
            continue;
        };
        let Some(score) = score_named_candidate(&core, footprint, &line) else {
            continue;
        };
        candidates.push((id, created_at, score));
    }
    let scored: Vec<NamedCandidate> = candidates
        .iter()
        .map(|(id, created_at, score)| NamedCandidate {
            score: *score,
            created_at,
            id,
        })
        .collect();
    Ok(select_candidate(&scored).map(|(index, _)| candidates[index].0.clone()))
}
