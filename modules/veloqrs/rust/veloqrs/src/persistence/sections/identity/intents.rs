//! Durable section intents: the corridors the athlete hid, removed, named, fixed
//! or lifted, the ground each one owns, and the content ids sections are minted
//! under.

use super::*;
use crate::poison::Recover;

/// Every kind a `section_intents` row may carry, the set the table's `kind`
/// CHECK allows. A row read from outside, such as a restored record, is held
/// to this before it is written, so it can never reach the constraint.
pub(crate) const SECTION_INTENT_KINDS: [&str; 5] =
    ["disabled", "deleted", "named", "fixed", "lift"];

impl PersistentEngine {
    /// Record a durable suppression intent for a corridor the user hid
    /// (`kind = "disabled"`) or removed (`kind = "deleted"`), capturing the
    /// section's current ground so the emitter never re-detects it. A corridor the
    /// user deleted or disabled never re-emerges from detection.
    /// Best-effort: a missing section is a no-op (nothing to suppress) and a write
    /// failure logs rather than propagates, the worst case is the older
    /// behaviour where the corridor could re-emerge, never a crash. For a delete,
    /// call this BEFORE the row is gone.
    pub(crate) fn record_section_intent(&self, section_id: &str, kind: &str) {
        if let Err(e) = self.try_record_section_intent(section_id, kind) {
            log::warn!("veloqrs: [record_section_intent] {section_id} ({kind}): {e}");
        }
    }

    /// [`record_section_intent`](Self::record_section_intent) that reports a
    /// failed write, for a caller that holds a transaction and must roll back
    /// rather than leave a row with no intent.
    pub(crate) fn try_record_section_intent(
        &self,
        section_id: &str,
        kind: &str,
    ) -> Result<(), String> {
        // A missing row is a no-op; a row whose geometry will not decode still
        // gets its intent, so suppression by id survives as it did before.
        let exists: bool = self
            .db
            .query_row(
                "SELECT 1 FROM sections WHERE id = ?",
                rusqlite::params![section_id],
                |_| Ok(true),
            )
            .unwrap_or(false);
        if !exists {
            return Ok(());
        }
        // The intent keeps its own footprint, the section's decoded line.
        let polyline = self.stored_section_polyline(section_id).unwrap_or_default();
        self.db
            .execute(
                "INSERT INTO section_intents (id, kind, polyline_blob, polyline_json, created_at)
                 VALUES (?, ?, ?, NULL, datetime('now'))
                 ON CONFLICT(id, kind) DO UPDATE SET
                    polyline_blob = excluded.polyline_blob,
                    polyline_json = NULL,
                    created_at = excluded.created_at",
                rusqlite::params![section_id, kind, codec::serialize_track_points(&polyline)],
            )
            .map(|_| ())
            .map_err(|e| format!("Failed to record the intent for {section_id}: {e}"))
    }

    /// Record that the athlete removed `section_id`'s corridor, so detection
    /// does not form an auto section there again. Only a detector-owned
    /// corridor is suppressed: a custom section is the athlete's own line, and
    /// a section handed to a live auto section leaves its ground to that
    /// section (`handed_over`), so neither writes an intent.
    pub(crate) fn record_deleted_intent(&self, section_id: &str, handed_over: bool) {
        if handed_over {
            return;
        }
        let custom: bool = self
            .db
            .query_row(
                "SELECT section_type = 'custom' FROM sections WHERE id = ?",
                rusqlite::params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if !custom {
            self.record_section_intent(section_id, "deleted");
        }
    }

    /// Clear a section's suppression intent (on enable), so its corridor can be
    /// detected again. Kind-scoped so an enable can never take a named intent
    /// with it. A failed write is reported, so a caller holding a transaction
    /// rolls back.
    pub(crate) fn clear_section_intent(&self, section_id: &str) -> Result<(), String> {
        self.db
            .execute(
                "DELETE FROM section_intents WHERE id = ? AND kind IN ('disabled', 'deleted')",
                rusqlite::params![section_id],
            )
            .map(|_| ())
            .map_err(|e| format!("Failed to clear the intent for {section_id}: {e}"))
    }

    /// Bounding boxes and ground of the accepted sections. A candidate mostly
    /// inside one of these boxes and lying along its ground is the same corridor
    /// drawn coarsely, so it is suppressed before the registry sees it rather
    /// than dropped at save, where it would leave a row behind with no
    /// catalogue entry.
    pub(super) fn accepted_section_bounds(&self) -> Vec<AcceptedBounds> {
        self.durable_sections().accepted.clone()
    }

    /// Grounds (polylines) and ids of the durable-intent DB rows the emitter must
    /// not re-emit. Two sources, both read raw from the DB because they are the
    /// authority the registry defers to:
    ///
    /// - The wipe-spared section rows, custom, backed-up (trimmed/set-ref), or
    ///   user-defined (accepted/renamed/merged), whose ground a fresh auto
    ///   section would collide with on `UNIQUE sections.id`.
    /// - The `section_intents` suppression records, user-disabled and
    ///   user-deleted corridors that must stay hidden across restart, because a corridor the
    ///   user deleted or disabled never re-emerges from detection.
    ///   The disabled section's own row is is_user_defined=0 and the deleted row
    ///   is gone, so neither is caught by the first query; the retained intent
    ///   ground is what keeps the corridor from re-emerging.
    ///
    /// The section rows are read again only when a write to one of them has
    /// set the stamp afresh since they were last read.
    pub(super) fn durable_intent_rows(&self) -> (Vec<Vec<GpsPoint>>, BTreeSet<String>) {
        let held = self.durable_sections();
        let mut grounds = held.grounds.clone();
        let mut ids = held.ids.clone();
        suppressed_intent_rows_into(&self.db, &mut grounds, &mut ids);
        (grounds, ids)
    }

    /// The lines of the sections the athlete owns: those held when the stamp
    /// still reads as they were read under, else read now. A read made inside
    /// a transaction is not held, since a rollback can undo the write it saw
    /// and put back the stamp it replaced.
    fn durable_sections(&self) -> Arc<DurableSections> {
        let stamp = crate::persistence::schema_info::get(
            &self.db,
            crate::persistence::sections::DURABLE_SECTIONS_STAMP_KEY,
        )
        .ok()
        .flatten();
        let mut held = self.durable_sections.0.lock_recover();
        if let (Some(stamp), Some(rows)) = (&stamp, held.as_ref())
            && rows.stamp.as_ref() == Some(stamp)
        {
            return Arc::clone(rows);
        }
        let (mut rows, rebuilt) = durable_sections_on(&self.db);
        if stamp.is_some() && !rebuilt && self.db.is_autocommit() {
            rows.stamp = stamp;
            let rows = Arc::new(rows);
            *held = Some(Arc::clone(&rows));
            rows
        } else {
            Arc::new(rows)
        }
    }
}

/// The lines of the sections the athlete owns, as read under one stamp.
#[derive(Default)]
pub(crate) struct DurableSections {
    /// The stamp they were read under, `None` for a read not held.
    stamp: Option<String>,
    grounds: Vec<Vec<GpsPoint>>,
    ids: BTreeSet<String>,
    accepted: Vec<AcceptedBounds>,
}

/// The engine's held [`DurableSections`].
#[derive(Default)]
pub(crate) struct DurableSectionsHeld(std::sync::Mutex<Option<Arc<DurableSections>>>);

/// The custom, user-defined and edited section rows, with the ground of each
/// and the box and ground of each accepted one.
/// Returns whether any ground had to be cut from a track, which a stamp on
/// the sections does not follow, so such a read is not held.
fn durable_sections_on(conn: &Connection) -> (DurableSections, bool) {
    let mut rows = DurableSections::default();
    let rebuilt = durable_section_rows_into(conn, &mut rows.grounds, &mut rows.ids);
    let (accepted, accepted_rebuilt) = accepted_section_bounds_on(conn);
    rows.accepted = accepted;
    (rows, rebuilt || accepted_rebuilt)
}

fn accepted_section_bounds_on(conn: &Connection) -> (Vec<AcceptedBounds>, bool) {
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                polyline_blob, polyline_json, representative_activity_id,
                rep_start_index, rep_end_index, rep_reversed
         FROM sections WHERE is_user_defined = 1 AND bounds_min_lat IS NOT NULL",
    ) else {
        return (Vec::new(), true);
    };
    // Collected before resolving: the rebuild queries the same connection
    // this statement is still walking.
    let rows: Vec<_> = match stmt.query_map([], |row| {
        Ok((
            [row.get::<_, f64>(1)?, row.get(2)?, row.get(3)?, row.get(4)?],
            row.get::<_, Option<Vec<u8>>>(5)?,
            row.get::<_, Option<String>>(6)?,
            row.get::<_, Option<String>>(7)?,
            row.get::<_, Option<u32>>(8)?,
            row.get::<_, Option<u32>>(9)?,
            row.get::<_, bool>(10)?,
        ))
    }) {
        Ok(iter) => iter.flatten().collect(),
        Err(_) => return (Vec::new(), true),
    };
    drop(stmt);
    let mut rebuilt = false;
    let accepted = rows
        .into_iter()
        .filter_map(
            |([min_lat, max_lat, min_lng, max_lng], blob, json, rep_id, start, end, reversed)| {
                rebuilt |= !line_is_stored(blob.as_deref(), json.as_deref());
                let reference = geometry::reference(rep_id.as_deref(), start, end, reversed);
                let ground = geometry::line(conn, blob.as_deref(), json.as_deref(), reference)
                    .ok()
                    .filter(|pts| !pts.is_empty())?;
                Some(AcceptedBounds {
                    min_lat,
                    max_lat,
                    min_lng,
                    max_lng,
                    ground,
                })
            },
        )
        .collect();
    (accepted, rebuilt)
}

/// [`PersistentEngine::durable_intent_rows`] on a connection of its own, read
/// whole.
pub(super) fn durable_intent_rows_on(conn: &Connection) -> (Vec<Vec<GpsPoint>>, BTreeSet<String>) {
    let mut grounds = Vec::new();
    let mut ids = BTreeSet::new();
    durable_section_rows_into(conn, &mut grounds, &mut ids);
    suppressed_intent_rows_into(conn, &mut grounds, &mut ids);
    (grounds, ids)
}

/// Whether a stored line is read from the row itself rather than cut again
/// from its reference's track, which can change under a row that does not.
fn line_is_stored(blob: Option<&[u8]>, json: Option<&str>) -> bool {
    codec::decode_polyline_row(blob, json).is_ok_and(|points| !points.is_empty())
}

/// The ids and grounds of the custom, user-defined and edited section rows.
/// Returns whether any ground had to be cut from a track.
fn durable_section_rows_into(
    conn: &Connection,
    grounds: &mut Vec<Vec<GpsPoint>>,
    ids: &mut BTreeSet<String>,
) -> bool {
    let mut stmt = match conn.prepare(concat!(
        "SELECT id, polyline_blob, polyline_json, representative_activity_id,
                rep_start_index, rep_end_index, rep_reversed
         FROM sections
         WHERE section_type = 'custom'
            OR is_user_defined = 1
            OR ",
        super::super::has_original_line!()
    )) {
        Ok(s) => s,
        Err(_) => return true,
    };
    // Collected before resolving: the rebuild queries the same
    // connection this statement is still walking.
    let rows: Vec<_> = match stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<Vec<u8>>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<u32>>(4)?,
            row.get::<_, Option<u32>>(5)?,
            row.get::<_, bool>(6)?,
        ))
    }) {
        Ok(iter) => iter.flatten().collect(),
        Err(_) => return true,
    };
    drop(stmt);
    let mut rebuilt = false;
    for (id, blob, json, rep_id, start, end, reversed) in rows {
        ids.insert(id);
        rebuilt |= !line_is_stored(blob.as_deref(), json.as_deref());
        // The blob is a cache. A cleared one still has to yield the
        // ground, or the corridor the user shaped is re-emitted under
        // a second id on the next detect.
        let reference = geometry::reference(rep_id.as_deref(), start, end, reversed);
        if let Ok(pts) = geometry::line(conn, blob.as_deref(), json.as_deref(), reference)
            && !pts.is_empty()
        {
            grounds.push(pts);
        }
    }
    rebuilt
}

/// The ids and grounds of the corridors the athlete hid or removed.
fn suppressed_intent_rows_into(
    conn: &Connection,
    grounds: &mut Vec<Vec<GpsPoint>>,
    ids: &mut BTreeSet<String>,
) {
    // INVARIANT: suppression reads disabled/deleted rows ONLY. kind='named'
    // rows share this table but are the opposite of suppression, a named
    // corridor must keep detecting and evolving. Widening this query back to
    // all kinds would make naming a corridor silently hide it
    // (`naming_never_suppresses_corridor` is the regression gate).
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, polyline_blob, polyline_json FROM section_intents
         WHERE kind IN ('disabled', 'deleted')",
    ) {
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<Vec<u8>>>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        });
        if let Ok(iter) = rows {
            for (id, blob, json) in iter.flatten() {
                ids.insert(id);
                if let Ok(pts) = codec::decode_polyline_row(blob.as_deref(), json.as_deref())
                    && !pts.is_empty()
                {
                    grounds.push(pts);
                }
            }
        }
    }
}

/// Bounding box of an accepted section, in degrees, with its ground.
#[derive(Clone)]
pub(super) struct AcceptedBounds {
    pub(super) min_lat: f64,
    pub(super) max_lat: f64,
    pub(super) min_lng: f64,
    pub(super) max_lng: f64,
    pub(super) ground: Vec<GpsPoint>,
}

/// How far a candidate may sit from an accepted section's line and still be
/// that section drawn coarsely.
pub(super) const COARSE_REDRAW_TOL_M: f64 = 150.0;

/// Fraction of `samples` within `tol_m` of the polyline `line`, measured to its
/// segments so a sparsely drawn line is not read as a row of isolated points.
pub(super) fn fraction_near_line(samples: &[GpsPoint], line: &[GpsPoint], tol_m: f64) -> f64 {
    if samples.is_empty() || line.len() < 2 {
        return 0.0;
    }
    let lat0 = line[0].latitude.to_radians();
    let to_xy = |p: &GpsPoint| {
        (
            p.longitude.to_radians() * lat0.cos() * 6_371_000.0,
            p.latitude.to_radians() * 6_371_000.0,
        )
    };
    let segments: Vec<((f64, f64), (f64, f64))> = line
        .windows(2)
        .map(|w| (to_xy(&w[0]), to_xy(&w[1])))
        .collect();
    let near = samples
        .iter()
        .filter(|s| {
            let (sx, sy) = to_xy(s);
            segments.iter().any(|&((ax, ay), (bx, by))| {
                let (dx, dy) = (bx - ax, by - ay);
                let len2 = dx * dx + dy * dy;
                let t = if len2 > 0.0 {
                    (((sx - ax) * dx + (sy - ay) * dy) / len2).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let (px, py) = (ax + t * dx - sx, ay + t * dy - sy);
                px * px + py * py <= tol_m * tol_m
            })
        })
        .count();
    near as f64 / samples.len() as f64
}

/// Whether a candidate is an accepted section's ground drawn coarsely: most of
/// its bounding box sits inside the accepted box, and a majority of its points
/// lie within [`COARSE_REDRAW_TOL_M`] of the accepted line. The box is only a
/// prefilter; a road through the interior of an accepted loop passes it and
/// fails the ground test.
pub(super) fn bbox_dominated(polyline: &[GpsPoint], accepted: &[AcceptedBounds]) -> bool {
    if accepted.is_empty() || polyline.len() < 2 {
        return false;
    }
    let b = tracematch::geo_utils::compute_bounds(polyline);
    let area = (b.max_lat - b.min_lat) * (b.max_lng - b.min_lng);
    if area <= 0.0 {
        return false;
    }
    accepted.iter().any(|a| {
        let min_lat = b.min_lat.max(a.min_lat);
        let max_lat = b.max_lat.min(a.max_lat);
        let min_lng = b.min_lng.max(a.min_lng);
        let max_lng = b.max_lng.min(a.max_lng);
        if min_lat >= max_lat || min_lng >= max_lng {
            return false;
        }
        ((max_lat - min_lat) * (max_lng - min_lng)) / area > 0.45
            && fraction_near_line(polyline, &a.ground, COARSE_REDRAW_TOL_M)
                >= tracematch::sections::CARRY_COVERAGE
    })
}

/// Whether a candidate polyline is the same corridor as any durable-intent
/// ground (the harness ground metric: majority coverage either way at 50 m).
pub(super) fn ground_owned_by_intent(
    polyline: &[GpsPoint],
    intent_grounds: &[Vec<GpsPoint>],
) -> bool {
    intent_grounds.iter().any(|g| shares_ground(polyline, g))
}

/// Whether the detector's cut counted `activity_id` against the line it drew.
///
/// The cut counts every track of its partition, the whole pool under
/// `pool_sports` and one sport otherwise, so a track of the partition it leaves
/// out is one it rejected. The line it counted against can be longer than the
/// line it ships, since a chain meet or a seam clip shortens the drawn line
/// after the count, so the shipped line cannot stand in for that verdict.
pub(super) fn cut_judged(
    metadata: &HashMap<String, crate::persistence::ActivityMetadata>,
    pooled: bool,
    cut: &FrequentSection,
    activity_id: &str,
) -> bool {
    metadata
        .get(activity_id)
        .is_some_and(|m| pooled || m.sport_type == cut.sport_type)
}

/// One arrival's passes over a carried section. The cut's verdict decides
/// membership and the held line decides the rows: a row is timed between the
/// gates of the line it is stored under, so the passes are cut over the held
/// line, as the attach and the rematch cut it. The cut's own passes, counted
/// over its own line, stand only when the held line gives the ride none, so a
/// carried section stays monotone across an add.
pub(super) fn arrival_portions<'a>(
    aid: &str,
    track: &[GpsPoint],
    cut: Option<&FrequentSection>,
    judged: &dyn Fn(&FrequentSection, &str) -> bool,
    line: &mut Option<Option<tracematch::PreparedLine<'a>>>,
    polyline: &'a [GpsPoint],
    config: &SectionConfig,
) -> Vec<tracematch::SectionPortion> {
    let mut held = || {
        line.get_or_insert_with(|| tracematch::PreparedLine::new(polyline, config))
            .as_ref()
            .map(|l| l.portions(aid, track))
            .unwrap_or_default()
    };
    match cut {
        Some(cut) if judged(cut, aid) => {
            let counted: Vec<_> = cut
                .activity_portions
                .iter()
                .filter(|p| p.activity_id == aid)
                .cloned()
                .collect();
            if counted.is_empty() {
                return counted;
            }
            let own = held();
            if own.is_empty() { counted } else { own }
        }
        _ => held(),
    }
}

/// Append-only fold: add each new activity the cut counts on this ground, and
/// only those. Never removes a member and never adopts the batch's
/// re-clustered set, so a carried section is monotone across an add, the
/// property the strict single-add gates assert. New laps bump `visit_count` in
/// step with the junction rows `save_sections_with_events` will write. The payload is
/// copied only when an arrival joins it, so a carry that gains nothing stays
/// the allocation the visible catalogue shares.
pub(super) fn fold_new_activities(
    section: &mut Arc<FrequentSection>,
    cut: Option<&FrequentSection>,
    judged: &dyn Fn(&FrequentSection, &str) -> bool,
    new_tracks: &BTreeMap<String, Vec<GpsPoint>>,
    config: &SectionConfig,
) {
    // Cloned so the fold can keep pushing members while the matcher, built
    // at most once for the whole fold, still holds the line.
    let polyline = section.polyline.clone();
    let mut line = None;
    for (aid, track) in new_tracks {
        if section.activity_ids.iter().any(|x| x == aid) {
            continue;
        }
        let portions = arrival_portions(aid, track, cut, judged, &mut line, &polyline, config);
        if portions.is_empty() {
            continue;
        }
        let section = Arc::make_mut(section);
        section.activity_ids.push(aid.clone());
        section.visit_count += portions.len() as u32;
        section.activity_portions.extend(portions);
    }
}

/// Append `prior` members missing from an adopted batch payload that the cut
/// never counted, a member of another sport when sports are not pooled, whose
/// tracks still match the new polyline. A member the cut counted and left out
/// stays out: the member-loss guard has already held the adoption back as a
/// debounced re-cut, and a re-cut that fires is the cut's verdict holding.
/// Portions are computed against the NEW geometry so the junction rows
/// `save_sections_with_events` writes stay coherent; a member whose track genuinely left
/// the adopted ground stays dropped.
pub(super) fn graft_prior_members(
    conn: &Connection,
    section: &mut FrequentSection,
    cut: &FrequentSection,
    prior: &FrequentSection,
    judged: &dyn Fn(&FrequentSection, &str) -> bool,
    config: &SectionConfig,
) {
    let have: BTreeSet<&str> = section.activity_ids.iter().map(String::as_str).collect();
    let missing: Vec<String> = prior
        .activity_ids
        .iter()
        .filter(|aid| !have.contains(aid.as_str()) && !judged(cut, aid))
        .cloned()
        .collect();
    if missing.is_empty() {
        return;
    }
    // Cloned so the fold can keep pushing members while the matcher, built
    // once for the whole fold, still holds the line.
    let polyline = section.polyline.clone();
    let Some(line) = tracematch::PreparedLine::new(&polyline, config) else {
        return;
    };
    for aid in missing {
        let Some(track) = super::super::super::activities::pooled::gps_track(conn, &aid) else {
            continue;
        };
        let portions = line.portions(&aid, &track);
        if portions.is_empty() {
            continue;
        }
        section.activity_ids.push(aid);
        section.visit_count += portions.len() as u32;
        section.activity_portions.extend(portions);
    }
}

/// The id a section carries from birth: `s_<lat>_<lng>`, from the 100 m
/// earth cell its heart sits in. Ground has no sport, so the id names none.
/// A stable, readable name, unique within one library and reproducible for
/// the same activities arriving in the same order under the same config: a
/// carried id keeps the heart of its first cut, and the ordinal is chosen
/// against every id the library has held, so the id depends on the arrival
/// sequence as well as the pool. Ground, not the id, agrees across arrival
/// orders. It is not a cross-library key: two
/// cuts of one corridor seldom put the heart in the same cell, and matching
/// ground across cuts is [`tracematch::shares_ground`]'s job. A cell already
/// taken (a neighbour on the same block, or a grave) gets the next free
/// ordinal; a section with no line falls back to the clock, which never
/// collides. An id minted with a sport term before is kept, never re-keyed:
/// the record tables key on it.
pub fn content_id_for(polyline: &[GpsPoint], taken: &BTreeSet<String>) -> Option<String> {
    content_id_where(polyline, |id| taken.contains(id))
}

/// [`content_id_for`], asking `taken` of each id it tries, so a caller can
/// look an id up rather than hold every id the library has held. The ordinals
/// stop at `u16::MAX`, so a `taken` that holds every id ends in `None` rather
/// than a search that never does.
pub(crate) fn content_id_where(
    polyline: &[GpsPoint],
    mut taken: impl FnMut(&str) -> bool,
) -> Option<String> {
    let heart = tracematch::section_heart(polyline)?;
    let (lat, lng) = tracematch::earth_cell(&heart);
    let base = format!("s_{lat}_{lng}");
    if !taken(&base) {
        return Some(base);
    }
    (2..=u32::from(u16::MAX))
        .map(|n| format!("{base}_{n}"))
        .find(|id| !taken(id))
}

/// The recorded id a mint on `polyline` takes back: the kept section whose
/// line the ground covers best, among those the registry does not hold.
pub(super) fn kept_id_on(
    polyline: &[GpsPoint],
    kept_lines: &[(String, Vec<GpsPoint>)],
    held: &BTreeSet<&str>,
) -> Option<String> {
    let scored: Vec<(&str, tracematch::sections::NamedScore)> = kept_lines
        .iter()
        .filter(|(id, _)| !held.contains(id.as_str()))
        .filter_map(|(id, line)| {
            let core = tracematch::sections::trim_core(line);
            tracematch::sections::score_named_candidate(&core, line, polyline)
                .map(|score| (id.as_str(), score))
        })
        .collect();
    let candidates: Vec<tracematch::sections::NamedCandidate> = scored
        .iter()
        .map(|(id, score)| tracematch::sections::NamedCandidate {
            score: *score,
            created_at: "",
            id,
        })
        .collect();
    tracematch::sections::select_candidate(&candidates)
        .map(|(index, _)| scored[index].0.to_string())
}

pub(super) fn mint_content_id(
    polyline: &[GpsPoint],
    taken: impl FnMut(&str) -> bool,
    seq: &mut u64,
) -> String {
    if let Some(id) = content_id_where(polyline, taken) {
        return id;
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let id = format!("s_{}__{:06}", ts, *seq);
    *seq += 1;
    id
}
