//! Bounds editing, visibility state, and imports.
//!
//! This submodule covers everything that changes a section's geometry
//! (trim/expand/reset) or its visibility (disable/enable/supersede), plus the
//! AsyncStorage → SQLite migration imports. The schema itself is owned by
//! `migrations/`, never by this file.

mod enabled;
use crate::persistence::PersistentEngine;
use crate::persistence::sections::geometry;
use crate::persistence::sections::mutations::UserDecisions;
use rusqlite::{OptionalExtension, params};
use std::collections::HashSet;
use tracematch::GpsPoint;
use tracematch::matching::calculate_route_distance;

/// What `prefer_section` reads of a section to decide which way it goes.
struct PreferenceRow {
    custom: bool,
    superseded_by: Option<String>,
}

/// The distance and profile the engine gives a line: what a section stores for
/// its line, and what a preview of an edit reports.
fn measure(line: &[GpsPoint]) -> (f64, tracematch::Enrichment) {
    let distance = calculate_route_distance(line);
    (distance, tracematch::enrich(line, distance))
}

/// The line a trim keeps: `start_index..=end_index` of the section's line,
/// refused when the range does not index it or keeps too little.
fn trimmed_line(
    polyline: &[GpsPoint],
    start_index: u32,
    end_index: u32,
) -> Result<Vec<GpsPoint>, String> {
    let start = start_index as usize;
    let end = end_index as usize;
    if start >= end {
        return Err("Start index must be less than end index".to_string());
    }
    if end >= polyline.len() {
        return Err(format!(
            "End index {} out of bounds (polyline has {} points)",
            end,
            polyline.len()
        ));
    }
    if end - start + 1 < 5 {
        return Err("Trimmed section must have at least 5 points".to_string());
    }
    let trimmed = polyline[start..=end].to_vec();
    if calculate_route_distance(&trimmed) < 50.0 {
        return Err("Trimmed section must be at least 50 meters".to_string());
    }
    Ok(trimmed)
}

/// The line an expand takes from an activity's track, `start_index..=end_index`
/// of it, read backwards when the section's line ran against that ride.
fn expanded_line(
    track: &[GpsPoint],
    activity_id: &str,
    reversed: bool,
    start_index: u32,
    end_index: u32,
) -> Result<Vec<GpsPoint>, String> {
    let start = start_index as usize;
    let end = end_index as usize;
    if start >= end {
        return Err("Start index must be less than end index".to_string());
    }
    if end >= track.len() {
        return Err(format!(
            "End index {} out of bounds (track has {} points)",
            end,
            track.len()
        ));
    }
    let line = geometry::slice(track, (activity_id, start_index, end_index + 1, reversed))
        .ok_or_else(|| "Expanded range does not index the track".to_string())?;
    if line.len() < 5 {
        return Err("Expanded section must have at least 5 points".to_string());
    }
    if calculate_route_distance(&line) < 50.0 {
        return Err("Expanded section must be at least 50 meters".to_string());
    }
    Ok(line)
}

/// Whether a section's line runs against `activity_id`'s track, when that ride
/// is the section's representative.
fn runs_against(
    conn: &rusqlite::Connection,
    section_id: &str,
    activity_id: &str,
) -> Result<bool, String> {
    conn.query_row(
        "SELECT rep_reversed FROM sections
         WHERE id = ? AND representative_activity_id = ?",
        params![section_id, activity_id],
        |row| row.get(0),
    )
    .optional()
    .map(|reversed| reversed.unwrap_or(false))
    .map_err(|e| format!("Failed to read the section: {e}"))
}

pub(crate) mod pooled {
    use super::{expanded_line, measure, runs_against, trimmed_line};
    use rusqlite::{Connection, params};

    /// A line an edit would give a section, read before it is saved.
    pub(crate) enum ProposedLine<'a> {
        Trim {
            start_index: u32,
            end_index: u32,
        },
        Expand {
            activity_id: &'a str,
            start_index: u32,
            end_index: u32,
        },
    }

    /// What an edit would leave a section measuring.
    #[derive(Debug, Clone, PartialEq)]
    pub(crate) struct BoundsPreview {
        pub distance_meters: f64,
        pub avg_grade_percent: Option<f64>,
        /// The laps the section holds now; the edit deletes them and re-cuts
        /// every one against the new line.
        pub laps_remeasured: u32,
    }

    /// The distance and grade the engine would store for `edit` on a section,
    /// from the same line and the same measure the edit writes. Writes nothing.
    pub(crate) fn bounds_preview(
        conn: &Connection,
        section_id: &str,
        edit: &ProposedLine<'_>,
    ) -> Result<BoundsPreview, String> {
        let line = match *edit {
            ProposedLine::Trim {
                start_index,
                end_index,
            } => {
                let polyline =
                    crate::persistence::sections::geometry::stored_line(conn, section_id)?;
                trimmed_line(&polyline, start_index, end_index)?
            }
            ProposedLine::Expand {
                activity_id,
                start_index,
                end_index,
            } => {
                let track = crate::persistence::activities::pooled::gps_track(conn, activity_id)
                    .ok_or_else(|| format!("GPS track not found for activity: {activity_id}"))?;
                let reversed = runs_against(conn, section_id, activity_id)?;
                expanded_line(&track, activity_id, reversed, start_index, end_index)?
            }
        };
        let (distance_meters, profile) = measure(&line);
        let laps_remeasured: u32 = conn
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE section_id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to count the section's laps: {e}"))?;
        Ok(BoundsPreview {
            distance_meters,
            avg_grade_percent: profile.avg_grade_percent,
            laps_remeasured,
        })
    }
}

/// The reference a row stores for a line, with the provenance word that goes beside it.
/// A line with no triple is a consensus line: the blob is the only copy of it.
fn triple_columns(
    reference: Option<&(String, u32, u32, bool)>,
) -> (Option<&str>, Option<u32>, Option<u32>, bool, &'static str) {
    match reference {
        Some((id, start, end, reversed)) => (
            Some(id.as_str()),
            Some(*start),
            Some(*end),
            *reversed,
            crate::persistence::sections::SOURCE_EXACT,
        ),
        None => (
            None,
            None,
            None,
            false,
            crate::persistence::sections::SOURCE_CONSENSUS,
        ),
    }
}

/// The source anchor a reference triple implies: the activity and its inclusive range,
/// where the triple's end is exclusive. `None` when the line has no reference, so the
/// columns clear and no ride is named as the line's source.
fn anchor_columns(reference: Option<&(String, u32, u32, bool)>) -> Option<(&str, u32, u32)> {
    reference.map(|(id, start, end, _)| (id.as_str(), *start, end.saturating_sub(1)))
}

/// How a line write treats the columns naming the activity the line was cut from.
pub(super) enum SourceAnchor<'a> {
    /// The row's anchor stays.
    Keep,
    /// The anchor becomes this activity and inclusive range, or clears.
    Set(Option<(&'a str, u32, u32)>),
}

/// What a line write changes besides the line itself.
pub(super) struct LineWrite<'a> {
    /// The row's user-defined flag, or `None` to leave it.
    pub is_user_defined: Option<bool>,
    /// Drop the backup of the athlete's first line.
    pub clear_backup: bool,
    /// The geometry source the line now carries.
    pub source: &'a str,
    pub anchor: SourceAnchor<'a>,
    pub updated_at: &'a str,
}

impl PersistentEngine {
    /// The reference a section stores, when it is whole and its range is exactly as long as
    /// the line the row holds now.
    fn section_reference_of_length(
        &self,
        section_id: &str,
        line_len: usize,
    ) -> Option<(String, u32, u32, bool)> {
        type Row = (Option<String>, Option<u32>, Option<u32>, bool);
        let (activity_id, start, end, reversed): Row = self
            .db
            .query_row(
                "SELECT representative_activity_id, rep_start_index, rep_end_index, rep_reversed
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .ok()?;
        let (activity_id, start, end, reversed) =
            geometry::reference(activity_id.as_deref(), start, end, reversed)?;
        (end > start && (end - start) as usize == line_len)
            .then(|| (activity_id.to_string(), start, end, reversed))
    }

    /// Append the ledger row for an athlete's edit, inside the edit's own transaction.
    /// `version` links the geometry version the edit left, when it moved the line.
    pub(super) fn record_edit_event(
        &mut self,
        section_id: &str,
        kind: &str,
        details: serde_json::Value,
        version: Option<i64>,
    ) -> Result<(), String> {
        super::changes::write_change_on(
            &self.db,
            super::changes::ChangeDraft::new(section_id, kind, super::changes::Actor::Athlete)
                .details(Some(details.to_string()))
                .version(version),
        )
        .map(|_| ())
        .map_err(|e| format!("Failed to record the {kind} edit: {e}"))
    }

    /// Store the line the section holds now as a geometry version with the triple that
    /// describes it, then append the edit's ledger row linked to that version.
    pub(super) fn record_edit_with_line(
        &mut self,
        section_id: &str,
        kind: &str,
        details: serde_json::Value,
    ) -> Result<(), String> {
        let line = self.stored_section_polyline(section_id)?;
        let reference = self.section_reference_of_length(section_id, line.len());
        let version = self
            .record_section_geometry(
                section_id,
                &line,
                false,
                reference
                    .as_ref()
                    .map(|(id, s, e, r)| (id.as_str(), *s, *e, *r)),
            )
            .map_err(|e| format!("Failed to record the edited line: {e}"))?;
        self.record_edit_event(section_id, kind, details, Some(version))
    }

    /// Keep the triple of the line an edit is about to back up, so a reset can say where the
    /// restored line came from. The backup column holds the points and nothing else.
    pub(super) fn remember_original_reference(&mut self, section_id: &str, line: &[GpsPoint]) {
        let Some((id, start, end, reversed)) =
            self.section_reference_of_length(section_id, line.len())
        else {
            return;
        };
        if let Err(e) =
            self.record_section_geometry(section_id, line, false, Some((&id, start, end, reversed)))
        {
            log::warn!(
                "veloqrs: [section edit] could not record the original line of {section_id}: {e}"
            );
        }
    }

    /// Back up the line a section has before its first edit, the one a reset puts back. A
    /// section already holding a backup keeps it, so a later edit never replaces the line the
    /// athlete started from.
    pub(super) fn back_up_original_line(
        &mut self,
        section_id: &str,
        line: &[GpsPoint],
    ) -> Result<(), String> {
        if self.has_original_bounds(section_id) {
            return Ok(());
        }
        self.remember_original_reference(section_id, line);
        self.db
            .execute(
                "UPDATE sections SET original_polyline_blob = ?, original_polyline_json = NULL
                 WHERE id = ?",
                params![
                    crate::persistence::codec::serialize_track_points(line),
                    section_id
                ],
            )
            .map_err(|e| format!("Failed to backup original polyline: {}", e))?;
        Ok(())
    }

    /// The triple that describes `original`, a line a reset puts back. The geometry versions
    /// remember the triple each line was cut with, so one that holds this line says where it
    /// came from; failing that, the line is located on the rides the row names.
    fn reference_of_line(
        &self,
        section_id: &str,
        original: &[GpsPoint],
    ) -> Option<(String, u32, u32, bool)> {
        let same = |a: &[GpsPoint], b: &[GpsPoint]| {
            a.len() == b.len()
                && a.iter().zip(b).all(|(x, y)| {
                    (x.latitude - y.latitude).abs() < 1e-6
                        && (x.longitude - y.longitude).abs() < 1e-6
                })
        };
        let mut versions = self.section_geometry_versions(section_id);
        versions.reverse();
        for v in versions {
            if let Some((line, Some(reference))) =
                self.section_geometry_version(section_id, v.version)
                && same(&line, original)
            {
                return Some(reference);
            }
        }
        let named: (Option<String>, Option<String>) = self
            .db
            .query_row(
                "SELECT representative_activity_id, source_activity_id FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .ok()?;
        [named.0, named.1]
            .into_iter()
            .flatten()
            .find_map(|activity_id| {
                let track = self.get_gps_track(&activity_id)?;
                let (start, end, reversed) = geometry::locate_reference(&track, original)?;
                Some((activity_id, start, end, reversed))
            })
    }

    /// The activity range a section's polyline is a slice of, when the section carries one.
    fn section_anchor(&self, section_id: &str) -> Option<(String, u32, u32)> {
        let (activity_id, start, end): (Option<String>, Option<u32>, Option<u32>) = self
            .db
            .query_row(
                "SELECT source_activity_id, start_index, end_index FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .ok()?;
        Some((activity_id?, start?, end?))
    }

    /// The activity a section's source columns name, whether or not its indices are set.
    fn section_source_activity(&self, section_id: &str) -> Option<String> {
        self.db
            .query_row(
                "SELECT source_activity_id FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .ok()
            .flatten()
    }

    /// The activity a section's representative triple names, set for a
    /// detected section and for a custom one.
    fn section_representative(&self, section_id: &str) -> Option<String> {
        self.db
            .query_row(
                "SELECT representative_activity_id FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .ok()
            .flatten()
    }

    /// Write a section's line in one statement: the cached line and its
    /// length and bounds, the reference triple and its direction, the
    /// geometry source, the stamp, and the profile the line measures (gain,
    /// loss, grades, straightness and class). The lift flag is the detector's
    /// verdict on the line's own pass, and an edit does not re-run that, so
    /// it stays. Every writer of a section's line goes through here, so a
    /// line is never stored without its profile, bounds or triple.
    pub(super) fn write_section_line(
        &self,
        section_id: &str,
        line: &[GpsPoint],
        reference: Option<(&str, u32, u32, bool)>,
        write: LineWrite<'_>,
    ) -> rusqlite::Result<()> {
        let (distance, profile) = measure(line);
        let bounds = tracematch::geo_utils::compute_bounds(line);
        let (set_anchor, anchor) = match write.anchor {
            SourceAnchor::Keep => (false, None),
            SourceAnchor::Set(anchor) => (true, anchor),
        };
        self.db.execute(
            "UPDATE sections SET
                polyline_json = ?,
                polyline_blob = ?,
                distance_meters = ?,
                is_user_defined = COALESCE(?, is_user_defined),
                original_polyline_blob = CASE WHEN ? THEN NULL ELSE original_polyline_blob END,
                original_polyline_json = CASE WHEN ? THEN NULL ELSE original_polyline_json END,
                updated_at = ?,
                source_activity_id = CASE WHEN ? THEN ? ELSE source_activity_id END,
                start_index = CASE WHEN ? THEN ? ELSE start_index END,
                end_index = CASE WHEN ? THEN ? ELSE end_index END,
                representative_activity_id = COALESCE(?, representative_activity_id),
                rep_start_index = ?,
                rep_end_index = ?,
                rep_reversed = ?,
                geometry_source = ?,
                bounds_min_lat = ?,
                bounds_max_lat = ?,
                bounds_min_lng = ?,
                bounds_max_lng = ?,
                elevation_gain_m = ?,
                avg_grade_percent = ?,
                elevation_loss_m = ?,
                max_grade_percent = ?,
                straightness = ?,
                klass = ?
             WHERE id = ?",
            params![
                crate::persistence::codec::NO_POLYLINE_JSON,
                crate::persistence::codec::serialize_track_points(line),
                distance,
                write.is_user_defined,
                write.clear_backup,
                write.clear_backup,
                write.updated_at,
                set_anchor,
                anchor.map(|(id, _, _)| id),
                set_anchor,
                anchor.map(|(_, start, _)| start),
                set_anchor,
                anchor.map(|(_, _, end)| end),
                reference.map(|(id, _, _, _)| id),
                reference.map(|(_, start, _, _)| start),
                reference.map(|(_, _, end, _)| end),
                reference.is_some_and(|(_, _, _, reversed)| reversed),
                write.source,
                bounds.min_lat,
                bounds.max_lat,
                bounds.min_lng,
                bounds.max_lng,
                profile.elevation_gain_m,
                profile.avg_grade_percent,
                profile.elevation_loss_m,
                profile.max_grade_percent,
                profile.straightness,
                profile.klass.map(tracematch::SectionClass::as_str),
                section_id
            ],
        )?;
        geometry::store_start(&self.db, section_id, line)
    }

    /// Trim a section's bounds by slicing its polyline to the given index range.
    /// Backs up the original polyline on first trim (preserves true original across multiple trims).
    /// Re-matches all activities against the new trimmed polyline.
    #[doc(hidden)]
    pub fn trim_section(
        &mut self,
        section_id: &str,
        start_index: u32,
        end_index: u32,
    ) -> Result<Vec<String>, String> {
        self.trim_section_of_version(section_id, start_index, end_index, None)
    }

    /// [`Self::trim_section`] for indices read from the line at `line_version`.
    /// The check and the cut share one transaction, so a detection cannot
    /// replace the line between them.
    pub fn trim_section_of_version(
        &mut self,
        section_id: &str,
        start_index: u32,
        end_index: u32,
        line_version: Option<i64>,
    ) -> Result<Vec<String>, String> {
        let hidden_before = self.sections_hidden_by(section_id);
        let done = self.in_write_txn(|e| {
            e.refuse_changed_line(section_id, line_version)?;
            e.write_trim_section(section_id, start_index, end_index)
        });
        self.resync_section_after_edit(section_id, done.is_err());
        if done.is_ok() {
            self.refresh_badges_of_released(section_id, &hidden_before);
        }
        done
    }

    fn refuse_changed_line(
        &self,
        section_id: &str,
        line_version: Option<i64>,
    ) -> Result<(), String> {
        let Some(read) = line_version else {
            return Ok(());
        };
        let now = super::history::pooled::current_geometry_version(&self.db, section_id);
        if now == read {
            return Ok(());
        }
        Err(format!(
            "The line of section {section_id} changed since its indices were read"
        ))
    }

    fn write_trim_section(
        &mut self,
        section_id: &str,
        start_index: u32,
        end_index: u32,
    ) -> Result<Vec<String>, String> {
        // Load current polyline (blob authoritative, JSON fallback)
        let polyline: Vec<GpsPoint> = self.stored_section_polyline(section_id)?;

        let trimmed = trimmed_line(&polyline, start_index, end_index)?;

        let held = self.section_reference_of_length(section_id, polyline.len());

        // The anchor names a range of the source activity, so a trim keeps the stretch of it
        // under the kept line. An anchor on the reference's own range runs the way the line does.
        let anchor = self
            .section_anchor(section_id)
            .filter(|(_, a_start, a_end)| {
                a_end >= a_start && (a_end - a_start) as usize + 1 == polyline.len()
            })
            .map(|(activity_id, a_start, a_end)| {
                let reversed = held.as_ref().is_some_and(|(id, r_start, _, reversed)| {
                    *reversed && *id == activity_id && *r_start == a_start
                });
                let (start, end) =
                    geometry::sub_range((a_start, a_end + 1), reversed, start_index, end_index + 1);
                (activity_id, start, end - 1)
            });

        let reference = held.map(|(id, r_start, r_end, reversed)| {
            let (start, end) =
                geometry::sub_range((r_start, r_end), reversed, start_index, end_index + 1);
            (id, start, end, reversed)
        });

        self.back_up_original_line(section_id, &polyline)?;

        // Compute new bounds and distance
        let updated_at = super::stamp_now();

        // The trim promotes the row to user-defined, which hides it from
        // corridor resolution, so a resolved name lands on the row first.
        self.adopt_corridor_name(section_id);

        let (_, _, _, _, source) = triple_columns(reference.as_ref());
        self.write_section_line(
            section_id,
            &trimmed,
            reference
                .as_ref()
                .map(|(id, start, end, reversed)| (id.as_str(), *start, *end, *reversed)),
            LineWrite {
                is_user_defined: Some(true),
                clear_backup: false,
                source,
                anchor: SourceAnchor::Set(anchor.as_ref().map(|(id, s, e)| (id.as_str(), *s, *e))),
                updated_at: &updated_at,
            },
        )
        .map_err(|e| format!("Failed to update section: {e}"))?;

        // Re-match activities against the new polyline; a custom section
        // rescans the library, an auto one re-cuts the rides it holds.
        let departed = self.rebuild_section_junctions(section_id, &trimmed)?;

        // Invalidate caches, the performance one included: the laps a
        // section holds follow its line.
        self.invalidate_section_cache(section_id);
        self.invalidate_perf_cache();
        self.refresh_section_in_memory(section_id);

        // Trim promotes to user-defined (durable, backed-up); relinquish from the
        // registry so detection stops re-emitting its ground and colliding on it.
        self.section_identity_relinquish(section_id);
        self.drop_section_pin(section_id);

        self.supersede_under_custom_line(section_id, &[])?;

        self.record_edit_with_line(
            section_id,
            super::history::KIND_TRIMMED,
            serde_json::json!({ "start_index": start_index, "end_index": end_index }),
        )?;

        Ok(departed)
    }

    /// Put the in-memory copy of a section back in step with the database.
    ///
    /// An editor's caches are invalidated inside its transaction, so a rollback
    /// would otherwise leave the catalogue holding the edit the database no
    /// longer has.
    pub(super) fn resync_section_after_edit(&mut self, section_id: &str, rolled_back: bool) {
        if rolled_back {
            self.invalidate_section_cache(section_id);
            self.invalidate_perf_cache();
            self.refresh_section_in_memory(section_id);
            return;
        }
        // An editor deletes and re-matches the section's junction rows, so the
        // badges the old line earned belong to laps the section no longer has.
        self.refresh_section_badges(&[section_id]);
    }

    /// Measure the rows a writer left and rewrite the badges of every section
    /// it touched.
    ///
    /// A traversal counts only once its coverage is known, so the rows an edit
    /// writes are measured here, as the detection save measures its own.
    ///
    /// `activity_indicators` has no cascade from `sections` and the feed reads
    /// it raw, so a writer that changes a section's laps, removes it, or hides
    /// or shows it owes this for each id whose badges moved: the section it
    /// edited, and any section whose supersession it set or cleared. Scoped
    /// per section: the whole-table pass costs 31 to 39 ms on a 589-activity
    /// library, and a badge is earned inside one section.
    pub(super) fn refresh_section_badges<S: AsRef<str>>(&mut self, section_ids: &[S]) {
        if !section_ids.is_empty() {
            self.backfill_section_coverage();
        }
        for id in section_ids {
            let id = id.as_ref();
            if let Err(e) = self.recompute_indicators_for_section(id) {
                log::warn!(
                    "veloqrs: [section edit] indicator recompute for {} failed: {}",
                    id,
                    e
                );
            }
        }
    }

    /// Reset a section's bounds to the original (pre-trim) polyline.
    /// Restores the backed-up original line and re-matches activities.
    /// For auto sections, clears is_user_defined. For custom sections, preserves it.
    pub fn reset_section_bounds(&mut self, section_id: &str) -> Result<Vec<String>, String> {
        let hidden_before = self.sections_hidden_by(section_id);
        let done = self.in_write_txn(|e| e.write_reset_section_bounds(section_id));
        self.resync_section_after_edit(section_id, done.is_err());
        if done.is_ok() {
            self.refresh_badges_of_released(section_id, &hidden_before);
        }
        if done.is_ok() {
            self.section_identity_admit(section_id);
        }
        done
    }

    fn write_reset_section_bounds(&mut self, section_id: &str) -> Result<Vec<String>, String> {
        // Load original polyline and section type
        type OriginalRow = (Option<Vec<u8>>, Option<String>, String);
        let (original_blob, original_json, section_type): OriginalRow = self
            .db
            .query_row(
                "SELECT original_polyline_blob, original_polyline_json, section_type
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|_| format!("Section not found: {}", section_id))?;

        if original_blob.is_none() && original_json.is_none() {
            return Err("Section has no original bounds to restore".to_string());
        }
        let original: Vec<GpsPoint> = crate::persistence::codec::decode_polyline_row(
            original_blob.as_deref(),
            original_json.as_deref(),
        )
        .map_err(|e| format!("Failed to parse original polyline: {}", e))?;

        // The restored geometry needs the anchor that describes it, not the edited one
        let anchor = self
            .section_anchor(section_id)
            .and_then(|(activity_id, _, _)| {
                let track = self.get_gps_track(&activity_id)?;
                let (start, end, _) = geometry::locate_reference(&track, &original)?;
                Some((activity_id, start, end - 1))
            });

        // Recompute distance and bounds
        let updated_at = super::stamp_now();

        // Custom sections are always user-defined; auto sections revert to algorithm-defined
        let is_user_defined = if section_type == "custom" { 1 } else { 0 };

        let reference = self.reference_of_line(section_id, &original);
        let (_, _, _, _, source) = triple_columns(reference.as_ref());
        self.write_section_line(
            section_id,
            &original,
            reference
                .as_ref()
                .map(|(id, start, end, reversed)| (id.as_str(), *start, *end, *reversed)),
            LineWrite {
                is_user_defined: Some(is_user_defined == 1),
                clear_backup: true,
                source,
                anchor: SourceAnchor::Set(anchor.as_ref().map(|(id, s, e)| (id.as_str(), *s, *e))),
                updated_at: &updated_at,
            },
        )
        .map_err(|e| format!("Failed to restore section bounds: {e}"))?;

        if is_user_defined == 0 {
            self.return_row_name_to_intent(section_id)?;
        }

        // Re-match activities against the restored polyline.
        let departed = self.rebuild_section_junctions(section_id, &original)?;

        // Invalidate caches, the performance one included: the laps a
        // section holds follow its line.
        self.invalidate_section_cache(section_id);
        self.invalidate_perf_cache();
        self.refresh_section_in_memory(section_id);
        self.drop_section_pin(section_id);

        self.supersede_under_custom_line(section_id, &[])?;

        self.record_edit_with_line(
            section_id,
            super::history::KIND_BOUNDS_RESET,
            serde_json::json!({}),
        )?;

        Ok(departed)
    }

    /// A row handed back to detection holds no typed name, because the next
    /// detect deletes derived rows. The name the trim moved onto it goes back
    /// into a named intent over the restored line.
    pub(crate) fn return_row_name_to_intent(&mut self, section_id: &str) -> Result<(), String> {
        let name: Option<String> = self
            .db
            .query_row(
                "SELECT name FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        let Some(name) = name.filter(|n| !super::named::is_section_handle(n)) else {
            return Ok(());
        };
        self.upsert_named_intent_for(section_id, &name)?;
        self.db
            .execute(
                "UPDATE sections SET name = NULL WHERE id = ?",
                params![section_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Put a stored geometry version back as the section's live line and pin
    /// the section there, so the next re-cut holds it. The row takes the
    /// version's polyline and reference triple, the junction rows are
    /// re-matched against it with exclusions carried, and the ledger gets a
    /// `reverted` event linking the version. Fails when the version is
    /// absent or pruned: a revert must land on a line the user was shown.
    pub fn revert_section_to_version(
        &mut self,
        section_id: &str,
        version: i64,
    ) -> Result<Vec<String>, String> {
        let hidden_before = self.sections_hidden_by(section_id);
        let done = self.in_write_txn(|e| e.write_revert_section_to_version(section_id, version));
        self.resync_section_after_edit(section_id, done.is_err());
        let (departed, handed_back, kept) = done?;
        self.refresh_badges_of_released(section_id, &hidden_before);
        // The undo changed the kept section's laps, so its chips are owed.
        if let Some(kept_id) = kept {
            self.refresh_section_badges(&[kept_id.as_str()]);
        }
        // The kept section of an undone merge is a detected row again, so the
        // registry takes its id back once the row is committed.
        if let Some(kept_id) = handed_back {
            self.section_identity_admit(&kept_id);
        }
        Ok(departed)
    }

    fn write_revert_section_to_version(
        &mut self,
        section_id: &str,
        version: i64,
    ) -> Result<(Vec<String>, Option<String>, Option<String>), String> {
        self.adopt_pending_archived_state(section_id, version)?;
        let (polyline, reference) = self
            .section_geometry_version(section_id, version)
            .ok_or_else(|| format!("Section {section_id} has no stored version {version}"))?;
        if polyline.len() < 2 {
            return Err("Stored version is too short to revert to".to_string());
        }
        let live = self.section_row_exists(section_id);
        if !live {
            self.recreate_retired_section(section_id, version, &polyline, reference.as_ref())?;
            // A restored section is wanted again, so the removal that kept
            // detection off its ground ends.
            self.clear_section_intent(section_id)?;
        }

        let updated_at = super::stamp_now();
        // A version whose range cannot rebuild it carries its own line, and
        // the row says so, or the line reads as a cache of a slice it is not.
        let orphaned: bool = self
            .db
            .query_row(
                "SELECT source IS 'orphaned' FROM section_geometry
                 WHERE section_id = ? AND version = ?",
                params![section_id, version],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read the stored version: {e}"))?;
        let source = match (orphaned, reference.is_some()) {
            (true, _) => crate::persistence::sections::SOURCE_ORPHANED,
            (false, true) => crate::persistence::sections::SOURCE_EXACT,
            (false, false) => crate::persistence::sections::SOURCE_CONSENSUS,
        };
        let anchor = anchor_columns(reference.as_ref());
        self.write_section_line(
            section_id,
            &polyline,
            reference
                .as_ref()
                .map(|(id, start, end, reversed)| (id.as_str(), *start, *end, *reversed)),
            LineWrite {
                is_user_defined: None,
                clear_backup: false,
                source,
                anchor: SourceAnchor::Set(anchor),
                updated_at: &updated_at,
            },
        )
        .map_err(|e| format!("Failed to revert section: {e}"))?;

        let departed = self.rebuild_section_junctions(section_id, &polyline)?;
        let mut handed_back = None;
        let mut kept = None;
        if !live {
            self.reapply_exclusions(section_id, &self.retired_exclusions(section_id))?;
            if let Some((kept_id, handed)) = self.undo_merge_on_kept(section_id)? {
                handed_back = handed.then(|| kept_id.clone());
                kept = Some(kept_id);
            }
        }

        let pinned = self
            .pin_section_geometry(section_id, version)
            .map_err(|e| format!("Failed to pin section: {}", e))?;
        if !pinned {
            return Err(format!(
                "Section {section_id} lost version {version} during the revert"
            ));
        }
        let details = serde_json::json!({ "version": version }).to_string();
        let kind = if live {
            crate::persistence::sections::KIND_REVERTED
        } else {
            crate::persistence::sections::KIND_RESTORED
        };
        super::changes::write_change_on(
            &self.db,
            super::changes::ChangeDraft::new(section_id, kind, super::changes::Actor::Athlete)
                .details(Some(details))
                .version(Some(version)),
        )
        .map_err(|e| format!("Failed to record the revert: {}", e))?;

        // The restored donor covers the section it was merged into, and must
        // not hide it.
        let spared: Vec<&str> = handed_back.iter().map(String::as_str).collect();
        self.supersede_under_custom_line(section_id, &spared)?;

        self.invalidate_section_cache(section_id);
        self.refresh_section_in_memory(section_id);
        self.invalidate_perf_cache();
        Ok((departed, handed_back, kept))
    }

    /// The one place a custom row replaces the auto rows it covers: each live
    /// auto section lying over the custom line (within
    /// [`SUPERSEDE_PROXIMITY_M`] for more than [`SUPERSEDE_OVERLAP`] of its
    /// length) takes `superseded_by`, the `superseded` pair goes to the ledger
    /// with the measured overlap, and the hidden-id set is refreshed. Runs
    /// inside the caller's write transaction and returns the auto ids it hid;
    /// their badges are rewritten after the commit by
    /// [`Self::refresh_badges_of_superseded`], since a badge pass opens a
    /// transaction of its own.
    pub(super) fn supersede_covered_auto_sections(
        &mut self,
        custom_id: &str,
    ) -> Result<Vec<String>, String> {
        self.supersede_covered_auto_sections_sparing(custom_id, &[])
    }

    /// [`Self::supersede_covered_auto_sections`] leaving the `spared` ids
    /// visible, for a restore whose line covers a section the athlete chose
    /// to keep.
    fn supersede_covered_auto_sections_sparing(
        &mut self,
        custom_id: &str,
        spared: &[&str],
    ) -> Result<Vec<String>, String> {
        let covered = self.try_find_measured_superseded_auto_sections(
            custom_id,
            super::SUPERSEDE_PROXIMITY_M,
            super::SUPERSEDE_OVERLAP,
        )?;
        self.release_uncovered_auto_sections(custom_id, &covered)?;
        let mut hidden = Vec::with_capacity(covered.len());
        for (auto_id, overlap) in covered {
            if spared.contains(&auto_id.as_str()) {
                continue;
            }
            self.supersede_auto_section(custom_id, &auto_id, Some(overlap), false)?;
            hidden.push(auto_id);
        }
        self.refresh_superseded_ids();
        Ok(hidden)
    }

    /// The other half of the rule: an auto section `custom_id` hides that the
    /// line no longer covers (`covered` is what it covers now) shows again,
    /// and a pair a catalogue wipe holds for it goes. A pair the athlete chose
    /// stays, and so does a section whose line cannot be read, which the
    /// measure could not have judged. Runs inside the caller's write
    /// transaction; the sections it frees are found again by their badges
    /// through [`Self::refresh_badges_of_released`].
    fn release_uncovered_auto_sections(
        &mut self,
        custom_id: &str,
        covered: &[(String, f64)],
    ) -> Result<(), String> {
        let hidden = self.sections_hidden_by(custom_id);
        let mut freed: Vec<String> = Vec::new();
        for id in hidden {
            if covered.iter().any(|(c, _)| *c == id) {
                continue;
            }
            if geometry::stored_line(&self.db, &id).is_err() {
                continue;
            }
            if super::history::supersession_was_chosen_on(
                &self.db,
                &id,
                custom_id,
                super::SUPERSEDE_OVERLAP,
            ) {
                continue;
            }
            self.db
                .execute(
                    "UPDATE sections SET superseded_by = NULL WHERE id = ? AND superseded_by = ?",
                    params![id, custom_id],
                )
                .map_err(|e| format!("Failed to show the section again: {e}"))?;
            freed.push(id);
        }
        if freed.is_empty() {
            return Ok(());
        }
        let mut held = super::catalogue::held_supersessions(&self.db);
        let before = held.len();
        held.retain(|(id, target)| !(target == custom_id && freed.contains(id)));
        if held.len() != before {
            super::catalogue::write_held_supersessions(&self.db, &held)
                .map_err(|e| format!("Failed to clear the held supersession: {e}"))?;
        }
        Ok(())
    }

    /// The ids of the sections `custom_id` hides now.
    pub(super) fn sections_hidden_by(&self, custom_id: &str) -> Vec<String> {
        self.db
            .prepare("SELECT id FROM sections WHERE superseded_by = ?")
            .and_then(|mut stmt| {
                stmt.query_map(params![custom_id], |row| row.get(0))?
                    .collect::<rusqlite::Result<_>>()
            })
            .unwrap_or_default()
    }

    /// [`Self::supersede_covered_auto_sections`] for a writer of a line that
    /// may belong to an auto row: only a custom row replaces auto rows.
    fn supersede_under_custom_line(
        &mut self,
        section_id: &str,
        spared: &[&str],
    ) -> Result<(), String> {
        let is_custom: bool = self
            .db
            .query_row(
                "SELECT section_type = 'custom' FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read the section type: {e}"))?;
        if is_custom {
            self.supersede_covered_auto_sections_sparing(section_id, spared)?;
        }
        Ok(())
    }

    /// Hide one auto section behind a custom one and put the `superseded`
    /// pair in the ledger. The one writer of the pair for a custom row
    /// replacing an auto one, whether the overlap was measured against the
    /// threshold or the athlete chose it.
    fn supersede_auto_section(
        &mut self,
        custom_id: &str,
        auto_id: &str,
        overlap: Option<f64>,
        chosen: bool,
    ) -> Result<(), String> {
        self.db
            .execute(
                "UPDATE sections SET superseded_by = ? WHERE id = ?",
                params![custom_id, auto_id],
            )
            .map_err(|e| format!("Failed to supersede section: {e}"))?;
        let recorded = if chosen {
            self.record_section_supersession_chosen(auto_id, custom_id, overlap)
        } else {
            self.record_section_superseded(auto_id, custom_id, overlap)
        };
        recorded.map_err(|e| format!("Failed to record the supersession: {e}"))?;
        Ok(())
    }

    /// The athlete's choice between two sections on one ground: `kept` stays
    /// in the catalogue and `other` leaves it with a ledger row naming `kept`.
    /// Nothing is deleted. A custom `kept` hides the auto `other` behind it, as
    /// drawing a section does; an auto `kept` takes the custom `other` onto the
    /// retired list, restorable from its archived state. The overlap threshold
    /// does not apply, since the athlete has decided.
    ///
    /// Refused unless the two are a pair (one hides the other, or their lines
    /// share ground) of one auto and one custom section. Asking again after it
    /// has been done changes nothing, and the answer says so: `true` when the
    /// call changed the catalogue (a restore of the kept section counts), `false` when the choice already stood, so
    /// a caller offers to take back only what was done.
    pub fn prefer_section(&mut self, kept: &str, other: &str) -> Result<bool, String> {
        if kept == other {
            return Err("A section cannot be preferred over itself".to_string());
        }
        let mut kept_row = self.preference_row(kept)?;
        let mut restored = false;
        if kept_row.is_none() {
            self.restore_for_preference(kept, other)?;
            restored = true;
            kept_row = self.preference_row(kept)?;
        }
        let Some(kept_row) = kept_row else {
            return Err(format!("Section not found: {kept}"));
        };
        let Some(other_row) = self.preference_row(other)? else {
            // A retired section is already out of the catalogue, so keeping
            // the live one over it is the state the athlete asked for.
            let retired =
                crate::persistence::sections::history::pooled::retirement_of(&self.db, other)
                    .is_some();
            return if retired {
                Ok(false)
            } else {
                Err(format!("Section not found: {other}"))
            };
        };
        if kept_row.custom == other_row.custom {
            return Err(format!(
                "Sections {kept} and {other} are not one auto and one custom section"
            ));
        }
        let linked = kept_row.superseded_by.as_deref() == Some(other)
            || other_row.superseded_by.as_deref() == Some(kept);
        if !linked {
            let a = self.stored_section_polyline(kept)?;
            let b = self.stored_section_polyline(other)?;
            if !tracematch::sections::shares_ground(&a, &b) {
                return Err(format!("Sections {kept} and {other} do not share ground"));
            }
        }

        if kept_row.custom {
            if other_row.superseded_by.as_deref() == Some(kept) {
                // A restore that ran has already changed the catalogue.
                return Ok(restored);
            }
            let overlap = self
                .try_find_measured_superseded_auto_sections(
                    kept,
                    super::SUPERSEDE_PROXIMITY_M,
                    -1.0,
                )?
                .into_iter()
                .find(|(id, _)| id == other)
                .map(|(_, fraction)| fraction);
            self.in_write_txn(|engine| engine.supersede_auto_section(kept, other, overlap, true))?;
            self.refresh_superseded_ids();
            self.invalidate_section_cache(other);
            self.invalidate_perf_cache();
            self.refresh_section_badges(&[kept, other]);
            return Ok(true);
        }

        let freed = self.in_write_txn(|engine| {
            if kept_row.superseded_by.as_deref() == Some(other) {
                engine
                    .db
                    .execute(
                        "UPDATE sections SET superseded_by = NULL WHERE id = ?",
                        params![kept],
                    )
                    .map_err(|e| format!("Failed to show the section again: {e}"))?;
            }
            engine.retire_section_to_ledger(other, super::history::KIND_SUPERSEDED, Some(kept))
        })?;
        self.finish_retirement(other, &freed);
        self.invalidate_section_cache(kept);
        self.refresh_section_badges(&[kept]);
        Ok(true)
    }

    /// Prefer on a retired `kept` brings it back first, from its newest
    /// restorable state, so the choice runs as it does for a live custom
    /// section. Checked before anything is written: `other` must be a live
    /// auto section on the retired line's ground.
    fn restore_for_preference(&mut self, kept: &str, other: &str) -> Result<(), String> {
        use crate::persistence::sections::history::pooled;
        let Some(version) = pooled::restorable_version_of(&self.db, kept) else {
            return Err(format!("Section not found: {kept}"));
        };
        let Some(other_row) = self.preference_row(other)? else {
            return Err(format!("Section not found: {other}"));
        };
        if other_row.custom {
            return Err(format!(
                "Sections {kept} and {other} are not one auto and one custom section"
            ));
        }
        let line = self
            .section_geometry_polyline(kept, version.0)
            .ok_or_else(|| format!("Section {kept} has no stored version {}", version.0))?;
        let other_line = self.stored_section_polyline(other)?;
        if !tracematch::sections::shares_ground(&line, &other_line) {
            return Err(format!("Sections {kept} and {other} do not share ground"));
        }
        self.revert_section_to_version(kept, version.0)?;
        Ok(())
    }

    fn preference_row(&self, section_id: &str) -> Result<Option<PreferenceRow>, String> {
        self.db
            .query_row(
                "SELECT is_user_defined, superseded_by FROM sections WHERE id = ?",
                params![section_id],
                |row| {
                    Ok(PreferenceRow {
                        custom: row.get::<_, i64>(0)? != 0,
                        superseded_by: row.get(1)?,
                    })
                },
            )
            .optional()
            .map_err(|e| format!("Failed to read section {section_id}: {e}"))
    }

    /// The one place a restorable section leaves the catalogue for the ledger:
    /// its row, junction rows, forced matches and pin go, the sections it hid
    /// show again, and its departure is recorded. Its archived states stay,
    /// and its current state is archived first unless the newest archived row
    /// already holds the same line, name and sport, so the retired list rolls
    /// back to the state it left in. The excluded rides go into the departure
    /// snapshot for the restore to replay. With `into` and the `superseded` kind the pair is written
    /// on both ids, so the retired list shows the link.
    ///
    /// Runs inside the caller's write transaction and returns the ids it freed;
    /// [`Self::finish_retirement`] settles the in-memory state after the
    /// commit. Writes no suppression intent: the ground stays free for the
    /// section it went to.
    pub(super) fn retire_section_to_ledger(
        &mut self,
        section_id: &str,
        kind: &str,
        into: Option<&str>,
    ) -> Result<Vec<String>, String> {
        self.archive_live_section(section_id)?;
        let mut snapshot = serde_json::Map::new();
        crate::persistence::sections::history::pooled::retirement_snapshot_on(
            &self.db,
            section_id,
            &mut snapshot,
        );
        let forced = self.forced_activity_ids(section_id);
        if !forced.is_empty() {
            snapshot.insert("forced_activity_ids".into(), serde_json::json!(forced));
        }
        let decisions = self.capture_exclusions(section_id);
        if !decisions.full.is_empty() || !decisions.partial.is_empty() {
            snapshot.insert(
                "excluded".into(),
                serde_json::json!({ "full": decisions.full, "partial": decisions.partial }),
            );
        }
        let freed: Vec<String> = self
            .db
            .prepare("SELECT id FROM sections WHERE superseded_by = ?")
            .and_then(|mut stmt| {
                stmt.query_map(params![section_id], |row| row.get(0))?
                    .collect::<rusqlite::Result<_>>()
            })
            .map_err(|e| format!("Failed to find superseded sections: {e}"))?;
        for table in [
            "section_activities",
            "section_forced_matches",
            "section_pins",
        ] {
            self.db
                .execute(
                    &format!("DELETE FROM {table} WHERE section_id = ?"),
                    params![section_id],
                )
                .map_err(|e| format!("Failed to drop the section's {table}: {e}"))?;
        }
        self.db
            .execute(
                "UPDATE sections SET superseded_by = NULL WHERE superseded_by = ?",
                params![section_id],
            )
            .map_err(|e| format!("Failed to show superseded sections again: {e}"))?;
        let rows = self
            .db
            .execute("DELETE FROM sections WHERE id = ?", params![section_id])
            .map_err(|e| format!("Failed to retire section: {e}"))?;
        if rows == 0 {
            return Err(format!("Section not found: {section_id}"));
        }
        match into {
            Some(into) if kind == super::history::KIND_SUPERSEDED => {
                super::history::append_superseded_pair_with_on(
                    &self.db, section_id, into, None, snapshot,
                )
                .map(|_| ())
            }
            _ => {
                if let Some(into) = into {
                    snapshot.insert("into".into(), serde_json::json!(into));
                }
                let details = serde_json::Value::Object(snapshot).to_string();
                super::changes::write_change_on(
                    &self.db,
                    super::changes::ChangeDraft::new(
                        section_id,
                        kind,
                        super::changes::Actor::Athlete,
                    )
                    .details(Some(details)),
                )
                .map(|_| ())
            }
        }
        .map_err(|e| format!("Failed to record the retirement: {e}"))?;
        Ok(freed)
    }

    /// Keep a live section's current state as an `archived` ledger row, the
    /// shape a restore reads, so a retired row comes back as it left. Nothing
    /// is written when the newest archived row already holds the same line,
    /// name and sport.
    pub(super) fn archive_live_section(&self, section_id: &str) -> Result<(), String> {
        type Row = (
            Option<String>,
            String,
            f64,
            Option<u32>,
            Option<String>,
            Option<String>,
            Option<u32>,
            Option<u32>,
            bool,
        );
        let (
            name,
            sport,
            distance,
            visits,
            created,
            rep_activity,
            rep_start,
            rep_end,
            rep_reversed,
        ): Row = self
            .db
            .query_row(
                "SELECT name, sport_type, distance_meters, visit_count, created_at,
                        representative_activity_id, rep_start_index, rep_end_index,
                        rep_reversed
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                    ))
                },
            )
            .map_err(|e| format!("Failed to read section {section_id}: {e}"))?;
        let line = self.stored_section_polyline(section_id)?;
        if self.newest_archived_state_matches(section_id, &line, name.as_deref(), &sport) {
            return Ok(());
        }
        let reference =
            super::geometry::reference(rep_activity.as_deref(), rep_start, rep_end, rep_reversed);
        let version =
            super::history::record_archived_geometry_on(&self.db, section_id, &line, reference)
                .map_err(|e| format!("Failed to keep the section's line: {e}"))?;
        let details = serde_json::json!({
            "name": name,
            "sport_type": sport,
            "distance_meters": distance,
            "visit_count": visits,
            "created_at": created,
        })
        .to_string();
        super::changes::write_change_on(
            &self.db,
            super::changes::ChangeDraft::new(
                section_id,
                super::KIND_ARCHIVED,
                super::changes::Actor::Athlete,
            )
            .details(Some(details))
            .version(version),
        )
        .map_err(|e| format!("Failed to keep the section's state: {e}"))?;
        Ok(())
    }

    /// Whether the archived state a restore would read holds `line`, `name`
    /// and `sport`.
    fn newest_archived_state_matches(
        &self,
        section_id: &str,
        line: &[GpsPoint],
        name: Option<&str>,
        sport: &str,
    ) -> bool {
        let Some(version) = crate::persistence::sections::history::pooled::restorable_version_of(
            &self.db, section_id,
        ) else {
            return false;
        };
        let details: Option<String> = self
            .db
            .query_row(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? AND geometry_version = ?
                 ORDER BY id DESC LIMIT 1",
                params![section_id, super::KIND_ARCHIVED, version.0],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        let details: serde_json::Value = details
            .as_deref()
            .and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(serde_json::Value::Null);
        details.get("sport_type").and_then(|v| v.as_str()) == Some(sport)
            && details.get("name").and_then(|v| v.as_str()) == name
            && self
                .section_geometry_version(section_id, version.0)
                .is_some_and(|(stored, _)| stored == line)
    }

    /// The in-memory half of [`Self::retire_section_to_ledger`], after its
    /// commit: caches, the hidden-id set, the identity registry and the chips
    /// of the retired section and of the sections it had hidden.
    pub(super) fn finish_retirement(&mut self, section_id: &str, freed: &[String]) {
        self.invalidate_section_cache(section_id);
        for id in freed {
            self.invalidate_section_cache(id);
        }
        self.refresh_superseded_ids();
        self.remove_section_from_memory(section_id);
        self.section_identity_relinquish(section_id);
        self.refresh_section_badges(&[section_id]);
        self.refresh_section_badges(freed);
    }

    fn section_row_exists(&self, section_id: &str) -> bool {
        self.db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sections WHERE id = ?)",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(false)
    }

    /// Rewrite the badges of every section `custom_id` hides, once the
    /// supersession has committed.
    pub(super) fn refresh_badges_of_superseded(&mut self, custom_id: &str) {
        self.refresh_badges_of_released(custom_id, &[]);
    }

    /// [`Self::refresh_badges_of_superseded`] for an edit that can also show
    /// sections again: `hidden_before` is what `custom_id` hid before the
    /// edit, read ahead of its transaction, so a section the edit freed is
    /// rewritten as well as those it still hides.
    pub(super) fn refresh_badges_of_released(&mut self, custom_id: &str, hidden_before: &[String]) {
        let mut ids = self.sections_hidden_by(custom_id);
        for id in hidden_before {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        self.refresh_section_badges(&ids);
    }

    /// Give a section the cutover retired a row again, under its own id so the
    /// ledger stays attached. Only an archived state carries what the row
    /// needs (name and sport), so a version no archived row names is refused.
    /// The row is custom and user-defined: a detect re-derives auto rows and
    /// would delete it. The caller's revert then writes the line, junctions,
    /// pin and ledger row.
    fn recreate_retired_section(
        &mut self,
        section_id: &str,
        version: i64,
        polyline: &[GpsPoint],
        reference: Option<&(String, u32, u32, bool)>,
    ) -> Result<(), String> {
        let details: Option<String> = self
            .db
            .query_row(
                "SELECT details FROM section_history
                 WHERE section_id = ? AND kind = ? AND geometry_version = ?
                 ORDER BY id DESC LIMIT 1",
                params![
                    section_id,
                    crate::persistence::sections::KIND_ARCHIVED,
                    version
                ],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to read the archived state: {e}"))?
            .ok_or_else(|| format!("Section not found: {}", section_id))?;
        let details: serde_json::Value = details
            .as_deref()
            .and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(serde_json::Value::Null);
        let sport_type = details
            .get("sport_type")
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("Archived state of {section_id} names no sport"))?;
        let name = details.get("name").and_then(|v| v.as_str());
        let created_at = super::stamp_now();
        self.db
            .execute(
                "INSERT INTO sections (
                    id, section_type, name, sport_type, polyline_json, polyline_blob,
                    distance_meters, source_activity_id, start_index, end_index,
                    created_at, is_user_defined
                 ) VALUES (?, 'custom', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
                params![
                    section_id,
                    name,
                    sport_type,
                    crate::persistence::codec::NO_POLYLINE_JSON,
                    crate::persistence::codec::serialize_track_points(polyline),
                    calculate_route_distance(polyline),
                    reference.map(|(id, _, _, _)| id.as_str()),
                    reference.map(|(_, start, _, _)| *start),
                    reference.map(|(_, _, end, _)| *end),
                    created_at,
                ],
            )
            .map_err(|e| format!("Failed to recreate section: {e}"))?;
        self.restore_forced_matches(section_id)
    }

    /// When `section_id` left by a merge, put the kept section back as the
    /// merge found it: its own name (unless the athlete has renamed it since),
    /// its user-defined flag, its pin, and none of the forced rides and
    /// exclusions it took from the donor. A donor that left any other way, or
    /// whose kept section is gone, changes nothing.
    ///
    /// Returns the kept id when the merge was undone, with whether the restore
    /// handed it back to detection, for the caller to refresh its chips and
    /// admit it to the registry after the commit.
    fn undo_merge_on_kept(&mut self, section_id: &str) -> Result<Option<(String, bool)>, String> {
        let Some((kind, details)) = self.last_departure(section_id) else {
            return Ok(None);
        };
        if kind != "merged" {
            return Ok(None);
        }
        let (Some(kept_id), Some(before)) = (
            details.get("into").and_then(|v| v.as_str()),
            details.get("kept"),
        ) else {
            return Ok(None);
        };
        if !self.section_row_exists(kept_id) {
            return Ok(None);
        }
        let strings = |key: &str| -> Vec<String> {
            before
                .get(key)
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default()
        };
        let donor_name = details.get("name").and_then(|v| v.as_str());
        let current: Option<String> = self
            .db
            .query_row(
                "SELECT name FROM sections WHERE id = ?",
                params![kept_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read section {kept_id}: {e}"))?;
        if current.as_deref() == donor_name {
            let name = before.get("name").and_then(|v| v.as_str());
            self.db
                .execute(
                    "UPDATE sections SET name = ? WHERE id = ?",
                    params![name, kept_id],
                )
                .map_err(|e| format!("Failed to restore the kept name: {e}"))?;
        }
        let user_defined = before
            .get("is_user_defined")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        self.db
            .execute(
                "UPDATE sections SET is_user_defined = ? WHERE id = ?",
                params![user_defined, kept_id],
            )
            .map_err(|e| format!("Failed to restore the kept flag: {e}"))?;
        if let Some(version) = before.get("pin").and_then(|v| v.as_i64()) {
            self.db
                .execute(
                    "INSERT OR IGNORE INTO section_pins (section_id, version)
                     SELECT section_id, version FROM section_geometry
                     WHERE section_id = ?1 AND version = ?2",
                    params![kept_id, version],
                )
                .map_err(|e| format!("Failed to restore the kept pin: {e}"))?;
        }
        for activity_id in strings("forced_activity_ids") {
            self.db
                .execute(
                    "DELETE FROM section_forced_matches WHERE section_id = ? AND activity_id = ?",
                    params![kept_id, activity_id],
                )
                .map_err(|e| format!("Failed to drop a carried forced match: {e}"))?;
        }
        for activity_id in strings("excluded_activity_ids") {
            self.db
                .execute(
                    "UPDATE section_activities SET excluded = 0
                     WHERE section_id = ? AND activity_id = ?",
                    params![kept_id, activity_id],
                )
                .map_err(|e| format!("Failed to lift a carried exclusion: {e}"))?;
        }
        for held in before
            .get("kept_laps")
            .and_then(|v| v.as_array())
            .into_iter()
            .flatten()
        {
            self.restore_kept_laps(kept_id, held)?;
        }
        if !user_defined {
            self.return_row_name_to_intent(kept_id)?;
        }
        self.invalidate_section_cache(kept_id);
        self.refresh_section_in_memory(kept_id);
        Ok(Some((kept_id.to_string(), !user_defined)))
    }

    /// Put one ride's lap exclusions on the kept section back as the merge
    /// recorded them: every lap included, then the whole ride or the carried
    /// laps excluded again.
    fn restore_kept_laps(&self, kept_id: &str, held: &serde_json::Value) -> Result<(), String> {
        let Some(activity_id) = held.get("activity_id").and_then(|v| v.as_str()) else {
            return Ok(());
        };
        let starts = |key: &str| -> Vec<u32> {
            held.get(key)
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default()
        };
        let whole = held.get("whole").and_then(|v| v.as_bool()).unwrap_or(false);
        let flag = |excluded: bool, start: Option<u32>| -> Result<(), String> {
            self.db
                .execute(
                    "UPDATE section_activities SET excluded = ?1
                     WHERE section_id = ?2 AND activity_id = ?3
                       AND (?4 IS NULL OR start_index = ?4)",
                    params![i64::from(excluded), kept_id, activity_id, start],
                )
                .map(|_| ())
                .map_err(|e| format!("Failed to restore a kept lap: {e}"))
        };
        flag(whole, None)?;
        if whole {
            return Ok(());
        }
        let rebuilt: Vec<u32> = {
            let mut stmt = self
                .db
                .prepare(
                    "SELECT start_index FROM section_activities
                     WHERE section_id = ? AND activity_id = ? ORDER BY start_index",
                )
                .map_err(|e| format!("Failed to read the kept laps: {e}"))?;
            stmt.query_map(params![kept_id, activity_id], |row| row.get(0))
                .map_err(|e| format!("Failed to read the kept laps: {e}"))?
                .filter_map(|r| r.ok())
                .collect()
        };
        let carry = crate::sections::LapCarry {
            excluded: starts("excluded"),
            included: starts("included"),
        };
        for start in crate::sections::assign_carried_exclusions(&carry, &rebuilt) {
            flag(true, Some(start))?;
        }
        Ok(())
    }

    /// The exclusions the section's newest departure snapshot records, which
    /// the retirement took out with the junction rows.
    fn retired_exclusions(&self, section_id: &str) -> UserDecisions {
        self.last_departure(section_id)
            .and_then(|(_, value)| {
                let held = value.get("excluded")?;
                Some(UserDecisions {
                    full: serde_json::from_value(held.get("full")?.clone()).ok()?,
                    partial: serde_json::from_value(held.get("partial")?.clone()).ok()?,
                    forced: Vec::new(),
                })
            })
            .unwrap_or_default()
    }

    /// How a section last left the catalogue: the kind and details of its
    /// newest departure row, `dissolved`, `merged`, or the `superseded` row
    /// that names what replaced it. The `superseded` row written on the
    /// surviving section carries `supersedes` instead and is not a departure.
    /// A departure that held nothing to snapshot has no keys, so a reader asks
    /// this and treats a missing key as empty, never reaching past it to an
    /// older departure.
    fn last_departure(&self, section_id: &str) -> Option<(String, serde_json::Value)> {
        let mut stmt = self
            .db
            .prepare(
                "SELECT kind, details FROM section_history
                 WHERE section_id = ? AND kind IN ('dissolved', 'merged', 'superseded')
                 ORDER BY id DESC",
            )
            .ok()?;
        let rows = stmt
            .query_map(params![section_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .ok()?;
        rows.flatten().find_map(|(kind, details)| {
            let value = details
                .as_deref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                .unwrap_or_else(|| serde_json::json!({}));
            let departed = kind != "superseded" || value.get("superseded_by").is_some();
            departed.then_some((kind, value))
        })
    }

    /// Record again the rides the athlete attached by hand before the section
    /// was retired, which its departure snapshot names, for each one still
    /// in the library. The caller's junction rebuild then re-cuts them at the
    /// relaxed bar.
    fn restore_forced_matches(&self, section_id: &str) -> Result<(), String> {
        let forced: Option<Vec<String>> = self.last_departure(section_id).and_then(|(_, value)| {
            serde_json::from_value(value.get("forced_activity_ids")?.clone()).ok()
        });
        for activity_id in forced.unwrap_or_default() {
            if self.get_gps_track(&activity_id).is_some() {
                self.record_forced_match(section_id, &activity_id)?;
            }
        }
        Ok(())
    }

    /// Expand section bounds to the given range of an activity's GPS track.
    /// Backs up the original polyline on first edit (preserves true original across multiple edits).
    /// Re-matches all activities against the new polyline.
    pub fn expand_section_bounds(
        &mut self,
        section_id: &str,
        activity_id: &str,
        start_index: u32,
        end_index: u32,
    ) -> Result<Vec<String>, String> {
        let hidden_before = self.sections_hidden_by(section_id);
        let done = self.in_write_txn(|e| {
            e.write_expand_section_bounds(section_id, activity_id, start_index, end_index)
        });
        self.resync_section_after_edit(section_id, done.is_err());
        if done.is_ok() {
            self.refresh_badges_of_released(section_id, &hidden_before);
        }
        done
    }

    fn write_expand_section_bounds(
        &mut self,
        section_id: &str,
        activity_id: &str,
        start_index: u32,
        end_index: u32,
    ) -> Result<Vec<String>, String> {
        let track = self
            .get_gps_track(activity_id)
            .ok_or_else(|| format!("GPS track not found for activity: {}", activity_id))?;

        // A line that ran against this ride keeps running the way it did, so its start stays put.
        let reversed = runs_against(&self.db, section_id, activity_id)?;
        let new_polyline = expanded_line(&track, activity_id, reversed, start_index, end_index)?;

        if !self.has_original_bounds(section_id) {
            let current = self.stored_section_polyline(section_id)?;
            self.back_up_original_line(section_id, &current)?;
        }

        // Compute new bounds and distance
        let updated_at = super::stamp_now();

        // The same promotion as a trim, so the same handoff of the name.
        self.adopt_corridor_name(section_id);

        self.write_section_line(
            section_id,
            &new_polyline,
            Some((activity_id, start_index, end_index + 1, reversed)),
            LineWrite {
                is_user_defined: Some(true),
                clear_backup: false,
                source: crate::persistence::sections::SOURCE_EXACT,
                anchor: SourceAnchor::Set(Some((activity_id, start_index, end_index))),
                updated_at: &updated_at,
            },
        )
        .map_err(|e| format!("Failed to update section: {e}"))?;

        // Re-match activities against new polyline
        let departed = self.rebuild_section_junctions(section_id, &new_polyline)?;

        // Invalidate caches, the performance one included: the laps a
        // section holds follow its line.
        self.invalidate_section_cache(section_id);
        self.invalidate_perf_cache();
        self.refresh_section_in_memory(section_id);

        // The flag flip above makes the row user-owned: it leaves the registry
        // and any pin on an older line goes with the edit.
        self.section_identity_relinquish(section_id);
        self.drop_section_pin(section_id);

        self.supersede_under_custom_line(section_id, &[])?;

        self.record_edit_with_line(
            section_id,
            super::history::KIND_EXPANDED,
            serde_json::json!({
                "activity_id": activity_id,
                "start_index": start_index,
                "end_index": end_index,
            }),
        )?;

        Ok(departed)
    }

    // -----------------------------------------------------------------------
    // Section visibility operations
    // -----------------------------------------------------------------------

    /// Disable a section (hide from all queries except restore UI).
    ///
    /// The one-id case of [`set_sections_enabled`](Self::set_sections_enabled).
    pub fn disable_section(&mut self, section_id: &str) -> Result<(), String> {
        self.set_sections_enabled(&[section_id.to_owned()], false)
    }

    /// Re-enable a previously disabled section.
    ///
    /// The one-id case of [`set_sections_enabled`](Self::set_sections_enabled).
    pub fn enable_section(&mut self, section_id: &str) -> Result<(), String> {
        self.set_sections_enabled(&[section_id.to_owned()], true)
    }

    /// Disable or re-enable sections as one write.
    ///
    /// Every id is checked before any is changed: each must exist and none may
    /// be named twice. The rows and their suppression intents then change in one
    /// transaction, so a fault cannot leave a hidden row with no intent (the
    /// corridor would return on the next detect) or an intent with no hidden
    /// row.
    ///
    /// A disabled row is kept (`disabled = 1`) so enable can restore it with its
    /// members intact, but it leaves the in-memory cache and the identity
    /// registry and a durable suppression intent is recorded, which stops the
    /// corridor re-emerging on the next detect. Enabling clears the intent,
    /// unhides the row and restores it to memory. Memory, badges and the
    /// registry are brought up to date in one pass over the set.
    ///
    /// A pin is kept across hiding, so an undo returns the line the athlete
    /// chose; the pinned-id reads skip hidden rows, so detection does not freeze
    /// a line that is out of the library.
    pub fn set_sections_enabled(
        &mut self,
        section_ids: &[String],
        enabled: bool,
    ) -> Result<(), String> {
        if section_ids.is_empty() {
            return Ok(());
        }
        self.in_write_txn(|e| {
            e.write_sections_enabled(section_ids, enabled)?;
            if enabled {
                for id in section_ids {
                    e.rescan_enabled_section(id)?;
                }
            }
            Ok(())
        })?;
        for id in section_ids {
            self.invalidate_section_cache(id);
        }
        if enabled {
            self.refresh_sections_in_memory(section_ids);
            self.refresh_superseded_ids();
            self.section_identity_admit_many(section_ids);
        } else {
            self.remove_sections_from_memory(section_ids);
            self.section_identity_relinquish_many(section_ids);
        }
        self.refresh_section_badges(section_ids);
        Ok(())
    }

    /// Bring an enabled section's rows up to the library: the attach skips a
    /// disabled section, so rides stored meanwhile have no rows on it.
    fn rescan_enabled_section(&mut self, section_id: &str) -> Result<(), String> {
        let sport_type: String = self
            .db
            .query_row(
                "SELECT sport_type FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to read section {}: {}", section_id, e))?;
        let line = self
            .stored_section_polyline(section_id)
            .map_err(|e| format!("Failed to read section {}: {}", section_id, e))?;
        self.rescan_section_junctions(section_id, &line, &sport_type)
            .map(|_| ())
    }

    /// Match the library's rides against a section's line, for a section
    /// placed from a record whose rides are already stored.
    pub(crate) fn rescan_section_rides(
        &mut self,
        section_id: &str,
        polyline: &[GpsPoint],
        sport_type: &str,
    ) -> Result<(), String> {
        self.rescan_section_junctions(section_id, polyline, sport_type)
            .map(|_| ())
    }

    /// Move a section's reference to another member, because the activity its
    /// line was sliced from has left intervals.icu.
    ///
    /// A section's line is a triple into one stored stream, so an anchor whose
    /// activity is about to be deleted leaves geometry that cannot be read.
    /// The replacement is a lookup rather than a match: `section_activities`
    /// already holds every member's own start and end, so the new line is that
    /// member's own slice of its own track. Among the members the section
    /// counts, the one whose pass is closest in length wins, with the activity
    /// id as a total tie-break so the choice is deterministic.
    ///
    /// **Call this before the delete.** `section_activities` cascades on
    /// `activities(id)`, so removing the activity first takes the candidate
    /// list with it.
    ///
    /// `successor` is a stored copy of the same ride that may carry the line
    /// when no member can. It is tried after every member, and its line is
    /// located in its track rather than read from a junction row, because the
    /// section may not have matched it yet.
    ///
    /// Returns the activity the section now points at, or `None` when nothing
    /// can carry it, after every candidate has been tried, in which case
    /// nothing is touched and the caller protects the row.
    pub fn reanchor_section_reference(
        &mut self,
        section_id: &str,
        vanished_activity_id: &str,
        successor: Option<&str>,
    ) -> rusqlite::Result<Option<String>> {
        let done = self.in_write_txn(|e| {
            e.reanchor_rows(section_id, vanished_activity_id, successor)
                .map_err(|e| e.to_string())
        });
        self.resync_section_after_edit(section_id, done.is_err());
        done.map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))
    }

    fn reanchor_track(&self, id: &str) -> Option<Vec<GpsPoint>> {
        #[cfg(test)]
        REANCHOR_DECODES.with(|count| count.set(count.get() + 1));
        self.get_gps_track(id)
    }

    fn reanchor_rows(
        &mut self,
        section_id: &str,
        vanished_activity_id: &str,
        successor: Option<&str>,
    ) -> rusqlite::Result<Option<String>> {
        let anchored_here = self
            .section_source_activity(section_id)
            .is_some_and(|activity_id| activity_id == vanished_activity_id)
            || self
                .section_representative(section_id)
                .is_some_and(|activity_id| activity_id == vanished_activity_id);
        if !anchored_here {
            return Ok(None);
        }

        let section_distance: f64 = self
            .db
            .query_row(
                "SELECT distance_meters FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(0.0);

        let members: Vec<(String, u32, u32, bool)> = {
            let mut stmt = self.db.prepare(
                "SELECT activity_id, start_index, end_index, direction = 'reverse'
                 FROM section_activities
                 WHERE section_id = ? AND activity_id <> ? AND excluded = 0
                 ORDER BY abs(COALESCE(distance_meters, 0) - ?) ASC, activity_id ASC",
            )?;
            stmt.query_map(
                params![section_id, vanished_activity_id, section_distance],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )?
            .collect::<rusqlite::Result<_>>()?
        };

        // Member rows and the located range are half-open: `end` is one past
        // the last point. The section's own source columns are inclusive, so
        // they store `end - 1`. Each member in order is tried, so a closest member with no stored
        // track or a slice past its end does not strand a section another
        // member can carry. A member's own slice wins; failing that, the line
        // the row holds is located in a member's track, which covers a member
        // whose stored range is unusable. A member that rode against the line gives its slice
        // read backwards, so the line keeps the direction it ran.
        // Tracks decode on first use, so the usual case (the closest member
        // carries the line) reads one stream, not every member's.
        let mut tracks: Vec<(String, Option<Vec<GpsPoint>>)> = Vec::new();
        let track_of =
            |engine: &Self, tracks: &mut Vec<(String, Option<Vec<GpsPoint>>)>, id: &str| {
                tracks
                    .iter()
                    .position(|(known, _)| known == id)
                    .unwrap_or_else(|| {
                        tracks.push((id.to_string(), engine.reanchor_track(id)));
                        tracks.len() - 1
                    })
            };
        let mut located = None;
        for (member_id, start, end, reversed) in &members {
            let at = track_of(self, &mut tracks, member_id);
            let (lo, hi) = (*start as usize, *end as usize);
            if tracks[at]
                .1
                .as_ref()
                .is_some_and(|track| lo + 1 < hi && hi <= track.len())
            {
                located = Some((member_id.clone(), *start, *end, *reversed));
                break;
            }
        }
        if located.is_none()
            && let Ok(line) = self.stored_section_polyline(section_id)
        {
            let others = successor.filter(|id| {
                *id != vanished_activity_id
                    && !members.iter().any(|(member_id, _, _, _)| member_id == id)
            });
            let candidates = members
                .iter()
                .map(|(member_id, _, _, _)| member_id.as_str())
                .chain(others);
            for id in candidates {
                let at = track_of(self, &mut tracks, id);
                if let Some((start, end, reversed)) = tracks[at]
                    .1
                    .as_ref()
                    .and_then(|track| geometry::locate_reference(track, &line))
                {
                    located = Some((id.to_string(), start, end, reversed));
                    break;
                }
            }
        }
        let Some((new_id, start, end, reversed)) = located else {
            return Ok(None);
        };
        let Some(track) = tracks
            .iter()
            .find(|(id, _)| *id == new_id)
            .and_then(|(_, track)| track.as_ref())
        else {
            return Ok(None);
        };
        let Some(polyline) = geometry::slice(track, (new_id.as_str(), start, end, reversed)) else {
            return Ok(None);
        };

        // The outgoing line is kept as stored points before the row moves,
        // because the stream it was cut from is deleted straight after and a
        // version that only names that stream could never be rebuilt.
        let outgoing = self.stored_section_polyline(section_id).ok();
        if let Some(prior) =
            super::history::milestone_prior_geometry_on(&self.db, section_id, outgoing.as_deref())?
            && let Some(line) = outgoing.as_deref().filter(|line| !line.is_empty())
        {
            self.db.execute(
                "UPDATE section_geometry SET blob = ?
                 WHERE section_id = ? AND version = ? AND length(blob) = 0",
                params![
                    crate::persistence::codec::encode_polyline(line),
                    section_id,
                    prior
                ],
            )?;
        }

        let version = self.record_section_geometry(
            section_id,
            &polyline,
            true,
            Some((new_id.as_str(), start, end, reversed)),
        )?;

        self.write_section_line(
            section_id,
            &polyline,
            Some((new_id.as_str(), start, end, reversed)),
            LineWrite {
                is_user_defined: None,
                clear_backup: false,
                source: crate::persistence::sections::SOURCE_EXACT,
                anchor: SourceAnchor::Set(Some((new_id.as_str(), start, end - 1))),
                updated_at: &super::stamp_now(),
            },
        )?;
        let details = serde_json::json!({
            "from": vanished_activity_id,
            "to": new_id,
            "cause": super::history::REANCHOR_CAUSE_ACTIVITY_REMOVED,
        })
        .to_string();
        // The census and the upload answer remove the activity, never the
        // athlete's own delete, which refuses one a section is cut from.
        super::changes::write_change_on(
            &self.db,
            super::changes::ChangeDraft::new(
                section_id,
                super::history::KIND_REFERENCE_REANCHORED,
                super::changes::Actor::Source,
            )
            .details(Some(details))
            .version(Some(version)),
        )?;

        self.invalidate_section_cache(section_id);
        self.refresh_section_in_memory(section_id);

        Ok(Some(new_id))
    }
}

#[cfg(test)]
thread_local! {
    static REANCHOR_DECODES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::codec;
    use crate::persistence::sections::history::KIND_TRIMMED;

    fn line(n: usize) -> Vec<GpsPoint> {
        (0..n)
            .map(|i| GpsPoint {
                latitude: 46.0 + i as f64 * 0.001,
                longitude: 7.0,
                elevation: None,
            })
            .collect()
    }

    /// An engine holding one section of `n` points and one traversal of it.
    fn engine_with_section(n: usize, section_type: &str) -> (PersistentEngine, Vec<GpsPoint>) {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let polyline = line(n);
        engine
            .add_activity("a1".to_string(), polyline.clone(), "Ride".to_string())
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO sections
                 (id, section_type, sport_type, polyline_json, polyline_blob, distance_meters)
                 VALUES ('s1', ?, 'Ride', '[]', ?, 100.0)",
                params![section_type, codec::serialize_track_points(&polyline)],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities
                 (section_id, activity_id, direction, start_index, end_index, distance_meters)
                 VALUES ('s1', 'a1', 'same', 0, ?, 100.0)",
                params![n as i64 - 1],
            )
            .unwrap();
        (engine, polyline)
    }

    /// Scenario: a section is anchored to a ride that is removed, and three
    /// other rides hold its line.
    ///
    /// Expected behaviour: the line moves onto the closest member and only
    /// that member's stream is decoded.
    #[test]
    fn a_reanchor_decodes_only_the_member_that_carries_the_line() {
        let (mut engine, polyline) = engine_with_section(10, "auto");
        engine
            .db
            .execute(
                "UPDATE sections SET source_activity_id = 'a1', start_index = 0, end_index = 9",
                [],
            )
            .unwrap();
        for (id, distance) in [("a2", 100.0), ("a3", 150.0), ("a4", 200.0)] {
            engine
                .add_activity(id.to_string(), polyline.clone(), "Ride".to_string())
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities
                     (section_id, activity_id, direction, start_index, end_index, distance_meters)
                     VALUES ('s1', ?, 'same', 0, 10, ?)",
                    params![id, distance],
                )
                .unwrap();
        }
        REANCHOR_DECODES.with(|count| count.set(0));

        let moved = engine.reanchor_section_reference("s1", "a1", None).unwrap();

        assert_eq!(moved.as_deref(), Some("a2"));
        assert_eq!(REANCHOR_DECODES.with(|count| count.get()), 1);
    }

    fn traversals(engine: &PersistentEngine) -> i64 {
        engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE section_id = 's1'",
                [],
                |row| row.get(0),
            )
            .unwrap()
    }

    /// Scenario: the editors took no transaction at all. `trim_section` wrote
    /// the new polyline, deleted the junction rows, then re-matched, so a
    /// failure in the re-match left the section holding its new line with zero
    /// traversals, and nothing said so.
    ///
    /// Expected behaviour: the whole edit lands or none of it does.
    #[test]
    fn a_trim_that_fails_partway_leaves_the_section_as_it_was() {
        // Custom, so the trim clears the junction rows itself rather than
        // handing that to the re-match, which is the write that fails here.
        let (mut engine, original) = engine_with_section(10, "custom");
        engine
            .db
            .execute_batch("DROP TABLE section_activities")
            .unwrap();

        let failed = engine.trim_section("s1", 2, 7);

        assert!(failed.is_err(), "there were no junction rows to clear");
        assert_eq!(
            engine.stored_section_polyline("s1").unwrap().len(),
            original.len(),
            "the section kept the line it had, rather than the new one with nothing attached"
        );
        assert!(
            engine.db.is_autocommit(),
            "the rollback ran, so the next writer can begin its own"
        );
    }

    #[test]
    fn a_trim_that_lands_shortens_the_section_and_commits() {
        let (mut engine, original) = engine_with_section(10, "auto");

        engine.trim_section("s1", 2, 7).unwrap();

        let trimmed = engine.stored_section_polyline("s1").unwrap();
        assert_eq!(trimmed.len(), 6, "points 2 through 7 inclusive");
        assert!(trimmed.len() < original.len());
        assert_eq!(traversals(&engine), 1, "the one traversal was re-matched");
        assert!(engine.db.is_autocommit());
    }

    fn events_of(
        engine: &PersistentEngine,
        kind: &str,
    ) -> Vec<crate::persistence::sections::SectionHistoryEvent> {
        engine
            .section_history("s1")
            .into_iter()
            .filter(|e| e.kind == kind)
            .collect()
    }

    /// Scenario: the athlete trims a section to a clean climb, then reverts to
    /// an earlier version to compare. Expected behaviour: the trim is a ledger
    /// event linked to the trimmed line, and reverting past it and back to it
    /// restores the trimmed line.
    #[test]
    fn a_trim_is_a_ledger_event_whose_version_a_revert_restores() {
        let (mut engine, _) = engine_with_section(10, "auto");

        engine.trim_section("s1", 2, 7).unwrap();

        let trims = events_of(&engine, KIND_TRIMMED);
        assert_eq!(trims.len(), 1);
        let version = trims[0].geometry_version.expect("a trim stores its line");
        let details: serde_json::Value =
            serde_json::from_str(trims[0].details.as_deref().unwrap()).unwrap();
        assert_eq!(details["start_index"], 2);
        assert_eq!(details["end_index"], 7);
        assert_eq!(
            engine
                .section_geometry_polyline("s1", version)
                .unwrap()
                .len(),
            6
        );

        engine.reset_section_bounds("s1").unwrap();
        assert_eq!(engine.stored_section_polyline("s1").unwrap().len(), 10);
        engine.revert_section_to_version("s1", version).unwrap();
        assert_eq!(engine.stored_section_polyline("s1").unwrap().len(), 6);
    }

    /// Scenario: the stored line is a consensus line denser than the
    /// representative track, so track indices are not indices into it, and
    /// the athlete pulls both ends in from the track.
    /// Expected behaviour: the stored line becomes the track slice, end
    /// points included, and the reference range describes it exactly.
    #[test]
    fn an_expand_inside_the_section_keeps_the_track_slice_end_points() {
        let (mut engine, track) = engine_with_section(30, "auto");
        let consensus: Vec<GpsPoint> = (0..60)
            .map(|i| GpsPoint {
                latitude: 46.002 + i as f64 * 0.0004,
                longitude: 7.0,
                elevation: None,
            })
            .collect();
        engine
            .db
            .execute(
                "UPDATE sections SET polyline_blob = ? WHERE id = 's1'",
                params![codec::serialize_track_points(&consensus)],
            )
            .unwrap();

        engine.expand_section_bounds("s1", "a1", 10, 20).unwrap();

        let stored = engine.stored_section_polyline("s1").unwrap();
        assert_eq!(stored.len(), 11, "track points 10 through 20 inclusive");
        assert_eq!(stored.first(), track.get(10));
        assert_eq!(stored.last(), track.get(20));
        let (rep, start, end, source): (String, i64, i64, String) = engine
            .db
            .query_row(
                "SELECT representative_activity_id, rep_start_index, rep_end_index,
                        geometry_source
                 FROM sections WHERE id = 's1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(rep, "a1");
        assert_eq!((start, end), (10, 21));
        assert_eq!(source, crate::persistence::sections::SOURCE_EXACT);
    }

    /// A climb for its first half and a flat run for the rest.
    fn hill(n: usize) -> Vec<GpsPoint> {
        (0..n)
            .map(|i| GpsPoint {
                latitude: 46.0 + i as f64 * 0.001,
                longitude: 7.0,
                elevation: Some(if i < n / 2 {
                    i as f64 * 8.0
                } else {
                    (n / 2) as f64 * 8.0
                }),
            })
            .collect()
    }

    /// A section over `hill(n)` whose profile columns hold values no line
    /// produces, with the lift flag set.
    fn engine_with_stale_profile(n: usize) -> PersistentEngine {
        let (mut engine, _) = engine_with_section(n, "auto");
        let ride = hill(n);
        engine
            .add_activity("a2".to_string(), ride.clone(), "Ride".to_string())
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE sections SET polyline_blob = ?, elevation_gain_m = 999.0,
                    avg_grade_percent = 99.0, elevation_loss_m = 55.0, max_grade_percent = 77.0,
                    straightness = 0.1, klass = NULL, is_lift = 1 WHERE id = 's1'",
                params![codec::serialize_track_points(&ride)],
            )
            .unwrap();
        engine
    }

    fn stored_profile(engine: &PersistentEngine) -> tracematch::Enrichment {
        engine
            .db
            .query_row(
                "SELECT elevation_gain_m, avg_grade_percent, elevation_loss_m, max_grade_percent,
                        straightness, klass, is_lift FROM sections WHERE id = 's1'",
                [],
                |row| crate::persistence::sections::interest::enrichment_from_row(row, 0, 2),
            )
            .unwrap()
    }

    /// The profile of the line the row holds now, with the flag the row keeps.
    fn profile_of_stored_line(engine: &PersistentEngine) -> tracematch::Enrichment {
        let line = engine.stored_section_polyline("s1").unwrap();
        tracematch::Enrichment {
            is_lift: true,
            ..tracematch::enrich(&line, calculate_route_distance(&line))
        }
    }

    fn make_profile_stale(engine: &PersistentEngine) {
        engine
            .db
            .execute(
                "UPDATE sections SET elevation_gain_m = 999.0, avg_grade_percent = 99.0 WHERE id = 's1'",
                [],
            )
            .unwrap();
    }

    fn laps_held(engine: &PersistentEngine, extra: usize) {
        for at in 0..extra {
            engine
                .db
                .execute(
                    "INSERT INTO section_activities
                     (section_id, activity_id, direction, start_index, end_index, distance_meters)
                     VALUES ('s1', 'a2', 'same', ?, ?, 100.0)",
                    params![at as i64, at as i64 + 10],
                )
                .unwrap();
        }
    }

    fn stored_figures(engine: &PersistentEngine) -> (f64, Option<f64>) {
        engine
            .db
            .query_row(
                "SELECT distance_meters, avg_grade_percent FROM sections WHERE id = 's1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
    }

    /// Scenario: the editor asks what a trim or an expand would measure before
    /// the athlete saves it.
    /// Expected behaviour: the preview's distance and grade are the figures the
    /// section stores after the same edit, the lap count is the laps the edit
    /// re-cuts, and the preview writes nothing.
    #[test]
    fn a_bounds_preview_equals_the_figures_stored_after_the_same_edit() {
        let mut engine = engine_with_stale_profile(20);
        laps_held(&engine, 2);
        let before = stored_figures(&engine);

        let trim = pooled::ProposedLine::Trim {
            start_index: 10,
            end_index: 19,
        };
        let trim_preview = pooled::bounds_preview(&engine.db, "s1", &trim).unwrap();
        let expand = pooled::ProposedLine::Expand {
            activity_id: "a2",
            start_index: 2,
            end_index: 14,
        };
        let expand_preview = pooled::bounds_preview(&engine.db, "s1", &expand).unwrap();
        assert_eq!(stored_figures(&engine), before, "a preview writes nothing");
        assert_eq!(traversals(&engine), 3);

        engine.trim_section("s1", 10, 19).unwrap();
        let (distance, grade) = stored_figures(&engine);
        assert_eq!(trim_preview.distance_meters, distance);
        assert_eq!(trim_preview.avg_grade_percent, grade);
        assert_eq!(trim_preview.laps_remeasured, 3);
        assert_ne!(trim_preview.distance_meters, before.0);

        engine.expand_section_bounds("s1", "a2", 2, 14).unwrap();
        let (distance, grade) = stored_figures(&engine);
        assert_eq!(expand_preview.distance_meters, distance);
        assert_eq!(expand_preview.avg_grade_percent, grade);
        assert!(grade.is_some(), "the climb gives the expanded line a grade");
    }

    /// Scenario: the ends are dragged to a range the engine refuses.
    /// Expected behaviour: the preview refuses with the edit's own reason.
    #[test]
    fn a_bounds_preview_refuses_what_the_edit_refuses() {
        let engine = engine_with_stale_profile(20);
        let refused = |edit: pooled::ProposedLine| {
            pooled::bounds_preview(&engine.db, "s1", &edit).unwrap_err()
        };
        let reasons = [
            refused(pooled::ProposedLine::Trim {
                start_index: 5,
                end_index: 5,
            }),
            refused(pooled::ProposedLine::Trim {
                start_index: 0,
                end_index: 20,
            }),
            refused(pooled::ProposedLine::Trim {
                start_index: 0,
                end_index: 3,
            }),
            refused(pooled::ProposedLine::Expand {
                activity_id: "nobody",
                start_index: 0,
                end_index: 10,
            }),
        ];
        assert!(reasons[0].contains("less than end index"));
        assert!(reasons[1].contains("out of bounds"));
        assert!(reasons[2].contains("at least 5 points"));
        assert!(reasons[3].contains("GPS track not found"));
    }

    /// Scenario: the athlete trims a climb to its flat end, resets the
    /// bounds, reverts to the trimmed version and expands onto a ride.
    /// Expected behaviour: after each edit the profile columns describe the
    /// line the row holds, and the lift flag the detector set is kept.
    #[test]
    fn every_line_edit_rewrites_the_profile_of_the_new_line() {
        let mut engine = engine_with_stale_profile(20);
        let stale = stored_profile(&engine);

        engine.trim_section("s1", 10, 19).unwrap();
        let trimmed = stored_profile(&engine);
        assert_ne!(trimmed, stale);
        assert_eq!(trimmed, profile_of_stored_line(&engine), "trim");
        let version = events_of(&engine, KIND_TRIMMED)[0]
            .geometry_version
            .unwrap();

        make_profile_stale(&engine);
        engine.reset_section_bounds("s1").unwrap();
        assert_eq!(
            stored_profile(&engine),
            profile_of_stored_line(&engine),
            "reset"
        );

        make_profile_stale(&engine);
        engine.revert_section_to_version("s1", version).unwrap();
        assert_eq!(
            stored_profile(&engine),
            profile_of_stored_line(&engine),
            "revert"
        );

        make_profile_stale(&engine);
        engine.expand_section_bounds("s1", "a2", 0, 19).unwrap();
        assert_eq!(
            stored_profile(&engine),
            profile_of_stored_line(&engine),
            "expand"
        );

        make_profile_stale(&engine);
        engine.set_section_reference("s1", "a2").unwrap();
        assert_eq!(
            stored_profile(&engine),
            profile_of_stored_line(&engine),
            "set reference"
        );
    }

    /// Scenario: a custom section's reference is set to a ride that climbs
    /// where the drawn line was flat.
    /// Expected behaviour: the profile columns describe the line the row holds.
    #[test]
    fn setting_the_reference_of_a_custom_section_rewrites_its_profile() {
        let (mut engine, _) = engine_with_section(20, "custom");
        engine
            .add_activity("a2".to_string(), hill(20), "Ride".to_string())
            .unwrap();
        make_profile_stale(&engine);
        engine
            .db
            .execute("UPDATE sections SET is_lift = 1 WHERE id = 's1'", [])
            .unwrap();

        engine.set_section_reference("s1", "a2").unwrap();

        assert_eq!(stored_profile(&engine), profile_of_stored_line(&engine));
    }
}

#[cfg(test)]
#[path = "tests/indicator_refresh.rs"]
mod indicator_refresh;
