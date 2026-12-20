//! The elevation of a section's line is the elevation of the track it was cut
//! from, so a track whose elevation is restated restates every line cut from
//! it. Only the elevation moves: the coordinates, the range, the members and
//! the id of a section are untouched, and so is the lift flag, which the
//! detector decides.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, Result as SqlResult, params};
use tracematch::{Enrichment, FrequentSection, GpsPoint, SectionClass};

use super::geometry;
use crate::persistence::PersistentEngine;
use crate::persistence::codec;

/// How far two points may sit apart and still be one sample, in degrees. The
/// stored grid is finer, so this only absorbs float noise.
const SAME_POINT_DEG: f64 = 1e-6;

/// One stored section whose line has taken its track's elevation.
pub(crate) struct RestatedLine {
    section_id: String,
    line: Vec<GpsPoint>,
    profile: Enrichment,
}

/// Whether two lines run over the same samples, whatever their elevation.
fn same_ground(a: &[GpsPoint], b: &[GpsPoint]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|(a, b)| {
            (a.latitude - b.latitude).abs() < SAME_POINT_DEG
                && (a.longitude - b.longitude).abs() < SAME_POINT_DEG
        })
}

/// `line` with the elevation of `cut`, the stretch of track under it.
fn take_elevation(line: &[GpsPoint], cut: &[GpsPoint]) -> Vec<GpsPoint> {
    line.iter()
        .zip(cut)
        .map(|(p, ground)| GpsPoint {
            elevation: ground.elevation,
            ..*p
        })
        .collect()
}

/// Put `line` and the figures it gives on a held section, keeping the lift flag
/// the detector gave it.
fn draw(section: &mut FrequentSection, line: Vec<GpsPoint>, profile: Enrichment) {
    section.elevation_gain_m = profile.elevation_gain_m;
    section.avg_grade_percent = profile.avg_grade_percent;
    section.enrichment = Enrichment {
        is_lift: section.enrichment.is_lift,
        ..profile
    };
    section.polyline = line;
}

/// Put the elevation of `track`, the points stored for `activity_id`, on every
/// stored line cut from that activity, with the figures it gives. The caller
/// hands what comes back to [`PersistentEngine::adopt_restated_lines`] once its
/// transaction has committed.
///
/// A line its range no longer describes is left as it is, since the track says
/// nothing about it, and so is a line with no range.
pub(crate) fn restate_lines(
    conn: &Connection,
    activity_id: &str,
    track: &[GpsPoint],
) -> SqlResult<Vec<RestatedLine>> {
    struct Row {
        id: String,
        blob: Option<Vec<u8>>,
        json: Option<String>,
        range: (u32, u32),
        reversed: bool,
        distance_meters: f64,
        original: Option<Vec<u8>>,
    }
    let rows: Vec<Row> = conn
        .prepare_cached(
            "SELECT id, polyline_blob, polyline_json, rep_start_index, rep_end_index,
                    rep_reversed, distance_meters, original_polyline_blob
             FROM sections
             WHERE representative_activity_id = ?1
               AND rep_start_index IS NOT NULL AND rep_end_index IS NOT NULL",
        )?
        .query_map(params![activity_id], |row| {
            Ok(Row {
                id: row.get(0)?,
                blob: row.get(1)?,
                json: row.get(2)?,
                range: (row.get(3)?, row.get(4)?),
                reversed: row.get(5)?,
                distance_meters: row.get(6)?,
                original: row.get(7)?,
            })
        })?
        .collect::<SqlResult<_>>()?;

    let mut restated = Vec::new();
    for row in rows {
        let reference = (activity_id, row.range.0, row.range.1, row.reversed);
        let Some(cut) = geometry::slice(track, reference) else {
            continue;
        };
        // A row whose line is not cached is the cut itself.
        let line = codec::decode_polyline_row(row.blob.as_deref(), row.json.as_deref())
            .ok()
            .filter(|line| !line.is_empty())
            .unwrap_or_else(|| cut.clone());
        if !same_ground(&line, &cut) {
            continue;
        }
        let line = take_elevation(&line, &cut);
        let profile = tracematch::enrich(&line, row.distance_meters);
        conn.prepare_cached(
            "UPDATE sections SET polyline_blob = ?1, elevation_gain_m = ?2,
                    avg_grade_percent = ?3, elevation_loss_m = ?4, max_grade_percent = ?5,
                    straightness = ?6, klass = ?7,
                    original_polyline_blob = COALESCE(?8, original_polyline_blob)
             WHERE id = ?9",
        )?
        .execute(params![
            codec::serialize_track_points(&line),
            profile.elevation_gain_m,
            profile.avg_grade_percent,
            profile.elevation_loss_m,
            profile.max_grade_percent,
            profile.straightness,
            profile.klass.map(SectionClass::as_str),
            row.original
                .as_deref()
                .and_then(|original| restated_original(original, track)),
            row.id,
        ])?;
        geometry::store_start(conn, &row.id, &line)?;
        restated.push(RestatedLine {
            section_id: row.id,
            line,
            profile,
        });
    }
    Ok(restated)
}

/// The line a trim set aside, with the track's elevation, so resetting the trim
/// does not bring the old one back. `None` leaves the stored copy alone: it has
/// no range of its own, so it is placed only where it sits at one stretch.
fn restated_original(original: &[u8], track: &[GpsPoint]) -> Option<Vec<u8>> {
    let line = codec::deserialize_points(original).ok()?;
    let (start, end, reversed) = geometry::locate_reference(track, &line)?;
    let cut = geometry::slice(track, ("", start, end, reversed))?;
    Some(codec::serialize_track_points(&take_elevation(&line, &cut)))
}

impl PersistentEngine {
    /// Bring the sections held in memory level with the rows
    /// [`restate_lines`] wrote. A copy that runs over other ground than its row
    /// keeps its own line.
    pub(crate) fn adopt_restated_lines(&mut self, restated: Vec<RestatedLine>) {
        if restated.is_empty() {
            return;
        }
        for r in &restated {
            self.invalidate_section_cache(&r.section_id);
        }
        let by_id: HashMap<&str, &RestatedLine> = restated
            .iter()
            .map(|r| (r.section_id.as_str(), r))
            .collect();
        let indices: Vec<usize> = (0..self.sections.len())
            .filter(|&i| by_id.contains_key(self.sections[i].id.as_str()))
            .collect();
        self.edit_sections(indices, |_, section: &mut FrequentSection| {
            let Some(r) = by_id.get(section.id.as_str()) else {
                return;
            };
            if same_ground(&section.polyline, &r.line) {
                draw(section, r.line.clone(), r.profile.clone());
            }
        });
        self.invalidate_perf_cache();
    }

    /// Put each line this catalogue is about to store on the elevation its
    /// track holds now.
    ///
    /// A detect reads its tracks when it starts and carries lines it cut
    /// before, so a track restated since would otherwise have its old elevation
    /// written back. A line the table already holds byte for byte is settled
    /// and costs one read. A user-defined section is not among them, nor one
    /// in `stored`, a payload the table already holds: the catalogue write
    /// leaves either row as it stands, so its line is not this save's to
    /// restate.
    pub(super) fn restate_unsaved_lines(&mut self, stored: &HashSet<String>) -> SqlResult<()> {
        let mut by_track: HashMap<String, Vec<usize>> = HashMap::new();
        {
            let mut same_line = self
                .db
                .prepare_cached("SELECT 1 FROM sections WHERE id = ?1 AND polyline_blob = ?2")?;
            for (idx, section) in self.sections.iter().enumerate() {
                if section.is_user_defined
                    || stored.contains(&section.id)
                    || section.representative_range.is_none()
                    || section.representative_activity_id.is_empty()
                    || same_line.exists(params![
                        section.id,
                        codec::serialize_track_points(&section.polyline)
                    ])?
                {
                    continue;
                }
                by_track
                    .entry(section.representative_activity_id.clone())
                    .or_default()
                    .push(idx);
            }
        }
        for (activity_id, indices) in by_track {
            let Some(track) = geometry::stream(&self.db, &activity_id) else {
                continue;
            };
            let stale: HashSet<usize> = indices
                .into_iter()
                .filter(|&idx| restated_line(&self.sections[idx], &track).is_some())
                .collect();
            self.edit_sections(stale, |_, section| {
                if let Some(line) = restated_line(section, &track) {
                    let profile = tracematch::enrich(&line, section.distance_meters);
                    draw(section, line, profile);
                }
            });
        }
        Ok(())
    }
}

/// The line of `section` on the elevation `track` holds, or `None` when it
/// carries that elevation already or its range does not describe it.
fn restated_line(section: &FrequentSection, track: &[GpsPoint]) -> Option<Vec<GpsPoint>> {
    let (start, end) = section.representative_range?;
    let cut = geometry::slice(
        track,
        (
            section.representative_activity_id.as_str(),
            start,
            end,
            section.representative_reversed,
        ),
    )?;
    if !same_ground(&section.polyline, &cut) {
        return None;
    }
    let line = take_elevation(&section.polyline, &cut);
    (line != section.polyline).then_some(line)
}
