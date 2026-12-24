//! Section management: every read and write of a section on one tree.
//!
//! `queries` reads, `mutations` creates, renames, references and deletes,
//! `editing` handles bounds, visibility and imports, and the rest is
//! detection, identity, ranking, naming and history. All of it is
//! `impl PersistentEngine`, so a question like "what happens on rename" is
//! answered here and nowhere else.

mod anchoring;
#[cfg(all(test, feature = "real-corpus"))]
#[path = "tests/arrival_order_measure.rs"]
mod arrival_order_measure;
pub mod conditioning;
pub mod correlations;
pub(crate) mod detection;
pub(crate) mod detection_slot;
// The encode is the caller's now, not the apply's: a worker pays it before it
// takes the write lock and hands the row in. Both halves are re-exported so a
// gate can put the two encodes side by side.
pub use detection::{ClusterProjectionRead, EvidenceRow, encode_evidence_row};
pub(crate) mod attempt_histogram;
mod catalogue;
pub(crate) mod changes;
pub(crate) use catalogue::wipe_detected_sections;
#[cfg(test)]
#[path = "tests/catalogue_write_lock.rs"]
mod catalogue_write_lock_tests;
#[cfg(test)]
#[path = "tests/catalogue_write_peak.rs"]
mod catalogue_write_peak_tests;
pub(crate) mod editing;
pub(crate) mod geometry;
pub(crate) mod grade_adjusted;
pub(crate) mod history;
pub(crate) mod identity;
mod interest;
pub(crate) mod lap_climb;
pub(crate) mod lap_curves;
pub(crate) mod lap_timing;
pub(crate) mod ledger_details;
pub(crate) mod line_elevation;
pub(crate) mod measures;
pub(crate) mod merging;
mod mutations;
pub(crate) mod named;
pub(crate) mod naming;
#[cfg(all(test, feature = "real-corpus"))]
#[path = "tests/notification_agreement_measure.rs"]
mod notification_agreement_measure;
pub(crate) mod numbers;
pub(crate) mod pace_gap;
pub(crate) mod pace_text;
pub(crate) mod pass_rule;
#[cfg(all(test, feature = "real-corpus"))]
#[path = "tests/pass_timing_measure.rs"]
pub(crate) mod pass_timing_measure;
pub(crate) mod preview;
pub(crate) mod progress;
pub(crate) mod queries;
pub(crate) mod ranking;
pub(crate) mod retired_map;
#[cfg(test)]
#[path = "tests/save_backstop.rs"]
mod save_backstop_tests;
pub(crate) mod scatter_focus;
pub(crate) mod track_pool;

use crate::persistence::schema_info;
use crate::persistence::sql::question_marks;
pub(crate) use anchoring::anchoring_owed;
pub use history::{
    DetectorGeneration, KIND_ARCHIVED, KIND_RESTORED, KIND_REVERTED, RetiredSection,
    SOURCE_CONSENSUS, SOURCE_EXACT, SOURCE_ORPHANED, SalvageCounts, SectionChange,
    SectionGeometryVersion, SectionHistoryEvent, SectionLineage, UnreadCounts,
};
pub(crate) use identity::DurableSectionsHeld;
pub(crate) use identity::SECTION_IDENTITY_KEY;
pub(crate) use identity::SECTION_INTENT_KINDS;
pub(crate) use identity::SectionIdentity;
pub use identity::content_id_for;
pub(crate) use identity::{
    identity_blob_for, purge_activity_from_tiers, shown_sections_for_backup,
};
use interest::IS_LIFT_UNLESS_UNFLAGGED;
pub(crate) use named::is_section_handle;
pub use named::{NamedCorridor, NamedOverlay};
pub use naming::SectionNameError;
pub(crate) use ranking::{chart_from_window, range_cutoff};

pub use detection::detection_workers_started;
pub(crate) use detection::rank_off_lock;
pub use detection::{
    DETECTION_PHASE_CUTOVER_OWED, DETECTION_PHASE_DISABLED, DETECTION_PHASE_SUSPENDED,
    DetectionRefusal, detection_refusal, detection_was_refused,
};
pub use interest::locked_rank_passes;

use crate::sections::{LapCarry, assign_carried_exclusions};
use crate::{FrequentSection, GpsPoint, SectionPortion};
use chrono::Utc;
use rusqlite::{Result as SqlResult, params, types::Type};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use super::schema::{SECTION_SUMMARY_BULK_KEY, recount_section_summaries};
use super::{PersistentEngine, SectionSummary, codec};

pub(crate) fn decode_point_density(
    blob: Option<&[u8]>,
    json: Option<&str>,
    section_id: &str,
    json_column: usize,
    blob_column: usize,
) -> SqlResult<Option<Vec<u32>>> {
    if let Some(bytes) = blob {
        return codec::deserialize(bytes).map(Some).map_err(|error| {
            log::error!(
                "veloqrs: sections.point_density_blob decode failed for id {section_id}: {error}"
            );
            rusqlite::Error::FromSqlConversionFailure(blob_column, Type::Blob, error.into())
        });
    }
    if let Some(value) = json {
        return serde_json::from_str(value).map(Some).map_err(|error| {
            log::error!(
                "veloqrs: sections.point_density_json decode failed for id {section_id}: {error}"
            );
            rusqlite::Error::FromSqlConversionFailure(json_column, Type::Text, Box::new(error))
        });
    }
    Ok(None)
}

/// The stamp a section row's `created_at` or `updated_at` takes for `at`:
/// RFC 3339 in UTC with all nine digits of the fraction. Cut at its trailing
/// zeros, a stamp is three or six bytes short one time in a thousand, which
/// also sorts it out of place against its neighbours as text.
pub(crate) fn stamp(at: chrono::DateTime<Utc>) -> String {
    at.to_rfc3339_opts(chrono::SecondsFormat::Nanos, false)
}

/// [`stamp`] for the present moment.
pub(crate) fn stamp_now() -> String {
    stamp(Utc::now())
}

/// `schema_info` key naming the detection method that cut the stored catalogue.
pub const CATALOGUE_METHOD_KEY: &str = "catalogue_detection_method";

/// The one detector this build ships. Stored beside every catalogue so a
/// database cut by an older build reads as owed a cutover.
pub const DETECTOR_METHOD: &str = "unified";

/// `schema_info` key holding [`section_config_digest`] of the config the stored
/// catalogue ran under.
pub const CATALOGUE_CONFIG_DIGEST_KEY: &str = "catalogue_config_digest";

/// Revision of the detector's code and tunables, bumped by hand whenever a
/// change makes the same activities cut different sections with no
/// [`tracematch::sections::SectionConfig`] field moving.
///
/// It is folded into [`section_config_digest`], so a bump drops the persisted
/// evidence cache and records an algorithm change for the stored catalogue.
/// Revision 0 hashes the config alone, which keeps every digest written before
/// this constant existed valid.
pub const DETECTOR_REVISION: u32 = 10;

/// Stable fingerprint of a detection config under the live detector revision,
/// as 16 lowercase hex digits.
///
/// Two devices holding the same config agree on this string. The input is the
/// serde form, ordered by struct declaration rather than by map iteration, and
/// the hash is FNV-1a, whose output is fixed across processes and releases.
pub fn section_config_digest(config: &tracematch::sections::SectionConfig) -> String {
    section_config_digest_at(config, DETECTOR_REVISION)
}

/// [`section_config_digest`] for an explicit detector revision.
pub(crate) fn section_config_digest_at(
    config: &tracematch::sections::SectionConfig,
    revision: u32,
) -> String {
    let Ok(canonical) = serde_json::to_string(config) else {
        return "unserialisable".to_string();
    };
    let revision_suffix = (revision != 0).then(|| format!("|detector_revision={revision}"));
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let suffix = revision_suffix.as_deref().unwrap_or("").as_bytes();
    for byte in canonical.as_bytes().iter().chain(suffix) {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Haversine distance between two lat/lng points in meters.
pub(super) use crate::persistence::haversine_distance_meters as haversine_distance;

/// The mean heart rate over one traversal, from the activity's own series.
///
/// Indices are the half-open pair every writer of `section_activities` stores,
/// the same space [`lap_timing::time_pass`] reads, so the last sample of
/// the traversal is `end_index - 1`.
///
/// Absent samples are skipped rather than counted as zero: a strap that dropped
/// out for a minute must not read as a minute at nought beats. `None` when
/// there is no series, when either index is out of bounds, or when nothing in
/// the slice was recorded, all of which are "this lap has no heart rate" rather
/// than a heart rate of nought.
pub(super) fn mean_over_traversal(
    series: Option<&[Option<f64>]>,
    start_index: u32,
    end_index: u32,
) -> Option<f64> {
    let series = series?;
    if end_index == 0 || end_index as usize > series.len() {
        return None;
    }
    let si = start_index as usize;
    let ei = end_index as usize - 1;
    if si >= series.len() || ei < si {
        return None;
    }
    let mut present = 0usize;
    let sum: f64 = series[si..=ei]
        .iter()
        .flatten()
        .inspect(|_| present += 1)
        .sum();
    if present == 0 {
        return None;
    }
    Some(sum / present as f64)
}

/// The two sensor means one junction row stores for its traversal.
#[derive(Debug, Clone, Copy, Default)]
struct SensorMeans {
    heart_rate: Option<f64>,
    power: Option<f64>,
}

/// Exclusion rows the auto-section wipe is about to cascade away:
/// `None` fate for a fully excluded activity, `Some(laps)` for per-lap
/// state: the `start_index` of every row, excluded and included.
type CarriedExclusions = Vec<(String, String, Option<LapCarry>)>;

/// Relative change in a section's length from which an adopted line counts as
/// a new extent. Below it the line is the same ground drawn again.
const ADOPTED_EXTENT_FRACTION: f64 = 0.05;

/// A derived section's line, reference and length as the catalogue held them
/// before a detect replaced the row.
struct OutgoingShape {
    line: Vec<GpsPoint>,
    reference: Option<(String, u32, u32, bool)>,
    distance_meters: f64,
}

/// What reading one section for memory found.
enum SectionLoad {
    /// The row is absent or unreadable: memory is left as it is.
    Skip,
    /// The row is disabled, so memory holds none of it.
    Disabled,
    Fresh(Arc<FrequentSection>),
}

/// Whether `a` and `b` write the same section row and the same passes: every
/// field the catalogue write binds, compared exactly. The replay hands back a
/// payload of its own for a section it carried unchanged, so two payloads
/// that are not one allocation may still store as one.
fn stored_alike(a: &FrequentSection, b: &FrequentSection) -> bool {
    let bits = |x: Option<f64>| x.map(f64::to_bits);
    let rank = |s: &FrequentSection| {
        s.rank
            .as_ref()
            .map(|r| (r.score.to_bits(), r.sport_score.to_bits()))
    };
    a.id == b.id
        && a.name == b.name
        && a.sport_type == b.sport_type
        && a.distance_meters.to_bits() == b.distance_meters.to_bits()
        && a.representative_activity_id == b.representative_activity_id
        && a.representative_range == b.representative_range
        && a.representative_reversed == b.representative_reversed
        && a.confidence.to_bits() == b.confidence.to_bits()
        && a.observation_count == b.observation_count
        && a.average_spread.to_bits() == b.average_spread.to_bits()
        && a.scale == b.scale
        && a.version == b.version
        && a.is_user_defined == b.is_user_defined
        && a.stability.to_bits() == b.stability.to_bits()
        && a.created_at == b.created_at
        && a.updated_at == b.updated_at
        && bits(a.elevation_gain_m) == bits(b.elevation_gain_m)
        && bits(a.avg_grade_percent) == bits(b.avg_grade_percent)
        && a.enrichment == b.enrichment
        && rank(a) == rank(b)
        && a.point_density == b.point_density
        && a.polyline == b.polyline
        && a.activity_portions.len() == b.activity_portions.len()
        && a.activity_portions
            .iter()
            .zip(&b.activity_portions)
            .all(|(p, q)| {
                p.activity_id == q.activity_id
                    && p.start_index == q.start_index
                    && p.end_index == q.end_index
                    && p.distance_meters.to_bits() == q.distance_meters.to_bits()
                    && p.direction == q.direction
            })
}

fn outgoing_shapes(conn: &rusqlite::Connection) -> SqlResult<HashMap<String, OutgoingShape>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT id, polyline_blob, polyline_json, representative_activity_id,
                rep_start_index, rep_end_index, distance_meters, rep_reversed
         FROM sections WHERE {REWRITTEN_SECTION_PREDICATE}"
    ))?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<Vec<u8>>>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<u32>>(4)?,
            row.get::<_, Option<u32>>(5)?,
            row.get::<_, f64>(6)?,
            row.get::<_, bool>(7)?,
        ))
    })?;
    let mut shapes = HashMap::new();
    for row in rows {
        let (id, blob, json, rep_id, start, end, distance_meters, reversed) = row?;
        let reference = geometry::reference(rep_id.as_deref(), start, end, reversed);
        let line =
            geometry::line(conn, blob.as_deref(), json.as_deref(), reference).unwrap_or_default();
        let reference =
            reference.map(|(id, start, end, reversed)| (id.to_string(), start, end, reversed));
        shapes.insert(
            id,
            OutgoingShape {
                line,
                reference,
                distance_meters,
            },
        );
    }
    Ok(shapes)
}

/// The shape each of `held` had, as [`outgoing_shapes`] reads it from the
/// rows: every one but a section the athlete has since taken as their own,
/// whose row a detect leaves alone.
fn outgoing_shapes_held<'a>(
    conn: &rusqlite::Connection,
    held: impl Iterator<Item = &'a FrequentSection>,
) -> SqlResult<HashMap<String, OutgoingShape>> {
    let owned: HashSet<String> = conn
        .prepare(&format!(
            "SELECT id FROM sections WHERE NOT ({DERIVED_SECTION_PREDICATE})"
        ))?
        .query_map([], |row| row.get(0))?
        .collect::<SqlResult<_>>()?;
    Ok(held
        .filter(|section| !owned.contains(&section.id))
        .map(|section| {
            let shape = OutgoingShape {
                line: section.polyline.clone(),
                reference: section_reference(section)
                    .map(|(id, start, end, reversed)| (id.to_string(), start, end, reversed)),
                distance_meters: section.distance_meters,
            };
            (section.id.clone(), shape)
        })
        .collect())
}

/// A line cut from one member's track: the member, the range of its stream,
/// whether the line reads that range backwards, and the points.
type MemberSlice = (String, (u32, u32), bool, Vec<GpsPoint>);

/// The reference a detected section's line was cut with: its representative,
/// the range of that activity's stream and whether the line reads it backwards.
fn section_reference(section: &FrequentSection) -> Option<(&str, u32, u32, bool)> {
    let (start, end) = section.representative_range?;
    geometry::reference(
        Some(section.representative_activity_id.as_str()),
        Some(start),
        Some(end),
        section.representative_reversed,
    )
}

/// Whether adopting `section` over `outgoing` moved the reference ride or the
/// length by enough that the ledger has to say so.
fn adoption_moved_extent(section: &FrequentSection, outgoing: &OutgoingShape) -> bool {
    let reference = section_reference(section)
        .map(|(id, start, end, reversed)| (id.to_string(), start, end, reversed));
    if reference != outgoing.reference {
        return true;
    }
    let base = outgoing.distance_meters.max(1.0);
    (section.distance_meters - outgoing.distance_meters).abs() / base >= ADOPTED_EXTENT_FRACTION
}

/// Version the line a detect adopted outright and store its `recut` row
/// through the ledger's writer. A section whose outgoing extent has no version
/// yet gets one first, so the ledger holds both sides of the change.
fn write_adoption_on(
    conn: &rusqlite::Connection,
    section: &FrequentSection,
    outgoing: &OutgoingShape,
    names: Option<&std::collections::BTreeMap<String, String>>,
) -> SqlResult<()> {
    if !adoption_moved_extent(section, outgoing) {
        return Ok(());
    }
    let held: i64 = conn.query_row(
        "SELECT COUNT(*) FROM section_geometry WHERE section_id = ?",
        params![section.id],
        |row| row.get(0),
    )?;
    if held == 0 && outgoing.line.len() >= 2 {
        history::record_geometry_on(
            conn,
            &section.id,
            &outgoing.line,
            false,
            outgoing
                .reference
                .as_ref()
                .map(|(id, start, end, reversed)| (id.as_str(), *start, *end, *reversed)),
        )?;
    }
    let before = history::pooled::newest_stored_line(conn, &section.id);
    let version = history::record_geometry_on(
        conn,
        &section.id,
        &section.polyline,
        false,
        section_reference(section),
    )?;
    let details = serde_json::json!({
        "reason": "adopted",
        "from_distance_m": outgoing.distance_meters,
        "to_distance_m": section.distance_meters,
        "from_reference": outgoing.reference.as_ref().map(|r| r.0.as_str()),
        "to_reference": section_reference(section).map(|r| r.0),
    })
    .to_string();
    changes::write_change_on(
        conn,
        changes::ChangeDraft::new(&section.id, "recut", changes::Actor::Detector)
            .details(Some(details))
            .version(Some(version))
            .lines(&before, &section.polyline)
            .names(names),
    )?;
    Ok(())
}

/// Whether a section kept the line it had before its first edit, as SQL over
/// the bare `sections` columns. An edit writes the quantised blob; a row an
/// older build edited still holds the JSON column instead, and counts the same.
macro_rules! has_original_line {
    () => {
        "(original_polyline_blob IS NOT NULL OR original_polyline_json IS NOT NULL)"
    };
}
pub(crate) use has_original_line;

/// The negation of [`has_original_line`]: a section no edit has touched.
macro_rules! no_original_line {
    () => {
        "(original_polyline_blob IS NULL AND original_polyline_json IS NULL)"
    };
}
pub(super) use no_original_line;

/// The rows a detection run owns. Custom, trimmed, accepted and disabled
/// sections fall outside it, so every wipe that reuses it keeps them.
pub(crate) const DERIVED_SECTION_PREDICATE: &str = concat!(
    "section_type = 'auto' AND ",
    no_original_line!(),
    " AND is_user_defined = 0 AND disabled = 0"
);

/// The rows one catalogue write takes and writes again, held by the
/// connection for that write's transaction (see `write_catalogue`).
pub(super) const REWRITE_TABLE: &str = "temp.catalogue_rewrite";

/// The derived rows a catalogue write takes: [`DERIVED_SECTION_PREDICATE`]
/// narrowed to the ids in [`REWRITE_TABLE`]. The unary `+` keeps the type and
/// disabled indexes out of the plan, so a read walks the ids the write takes
/// rather than every auto section.
pub(super) const REWRITTEN_SECTION_PREDICATE: &str = concat!(
    "id IN (SELECT id FROM temp.catalogue_rewrite) AND +section_type = 'auto' AND ",
    no_original_line!(),
    " AND is_user_defined = 0 AND +disabled = 0"
);

/// `schema_info.key` of the stamp every write to a section the athlete owns
/// sets afresh: a custom, user-defined or edited row, whose line a detection
/// apply must not draw again. The apply keeps those lines read under the stamp
/// it read them at.
pub(crate) const DURABLE_SECTIONS_STAMP_KEY: &str = "durable_sections_stamp";

/// Ids read per `IN (...)` batch when the catalogue pre-fetches streams.
///
/// The same bound the detection pool uses, for the same reason: one `IN` over
/// the whole library holds every decoded series resident at once, which on a
/// long-ride library is around 100 MB on top of the pool that is already there.
const STREAM_READ_CHUNK: usize = 150;

#[cfg(test)]
thread_local! {
    /// Series the catalogue write decoded on this thread, for the tests that
    /// pin how much of the library one save reads.
    static DECODED_SERIES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl PersistentEngine {
    /// Set the user-made flag back on a drawn section a reset reference left
    /// demoted. Such a row falls out of memory at the next detection, so rides
    /// recorded after it never join it. A no-op once every drawn row is set.
    pub(super) fn repair_drawn_sections_user_made(&self) -> SqlResult<usize> {
        self.db.execute(
            "UPDATE sections SET is_user_defined = 1
             WHERE section_type = 'custom' AND is_user_defined = 0",
            [],
        )
    }

    /// Load sections from database.
    pub(super) fn load_sections(&mut self) -> SqlResult<()> {
        self.sections.clear();

        // First check how many rows are in the table
        let count: i64 = self
            .db
            .query_row("SELECT COUNT(*) FROM sections", [], |row| row.get(0))
            .unwrap_or(0);
        log::info!(
            "veloqrs: [PersistentEngine] Loading sections: {} rows in DB",
            count
        );

        // Load full activity portions from junction table (includes direction, indices, distance)
        // After cross-sport merge, sections can have activities from multiple sport types.
        // One row per pass: `portions.len()` IS the visit count, matching the
        // trigger-maintained column. Gating the count on lap_time made the
        // number DROP when one pass gained a time stream.
        let section_portions: HashMap<String, Vec<SectionPortion>> = {
            let mut stmt = self.db.prepare(
                "SELECT sa.section_id, sa.activity_id, sa.direction, sa.start_index, sa.end_index, sa.distance_meters
                 FROM section_activities sa
                 WHERE sa.excluded = 0
                 ORDER BY sa.section_id, sa.start_index"
            )?;
            let mut map: HashMap<String, Vec<SectionPortion>> = HashMap::new();
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?, // section_id
                    SectionPortion {
                        activity_id: row.get(1)?,
                        direction: {
                            let s: String = row.get(2)?;
                            s.parse().map_err(|_| {
                                rusqlite::Error::FromSqlConversionFailure(
                                    2,
                                    Type::Text,
                                    Box::new(std::fmt::Error),
                                )
                            })?
                        },
                        start_index: row.get(3)?,
                        end_index: row.get(4)?,
                        distance_meters: row.get(5)?,
                    },
                ))
            })?;
            for row in rows {
                let row = match row {
                    Ok(r) => r,
                    Err(e) => {
                        log::warn!(
                            "veloqrs: [PersistentEngine] Skipping malformed section_activities row during loading: {:?}",
                            e
                        );
                        continue;
                    }
                };
                map.entry(row.0).or_default().push(row.1);
            }
            map
        };

        // Scope the statement to release its borrow on the connection
        {
            let mut stmt = self.db.prepare(
                "SELECT id, section_type, name, sport_type, polyline_json, distance_meters,
                        representative_activity_id, confidence, observation_count, average_spread,
                        point_density_json, scale, version, is_user_defined, stability,
                        created_at, updated_at,
                        polyline_blob, point_density_blob,
                        elevation_gain_m, avg_grade_percent,
                        rep_start_index, rep_end_index,
                        elevation_loss_m, max_grade_percent, straightness, klass, is_lift, rank_score, sport_rank_score,
                        rep_reversed
                 FROM sections
                 WHERE (section_type = 'auto' OR section_type = 'custom') AND disabled = 0
                 ORDER BY id",
            )?;

            self.sections = stmt
                .query_map([], |row| {
                    let id: String = row.get(0)?;
                    let polyline_json: Option<String> = row.get(4)?;
                    let point_density_json: Option<String> = row.get(10)?;
                    let representative_activity_id: Option<String> = row.get(6)?;
                    let polyline_blob: Option<Vec<u8>> = row.get(17)?;
                    let point_density_blob: Option<Vec<u8>> = row.get(18)?;

                    // Both columns or neither: a half-range indexes nothing.
                    let rep_start: Option<u32> = row.get(21)?;
                    let rep_end: Option<u32> = row.get(22)?;
                    let rep_reversed: bool = row.get(30)?;
                    let polyline: Vec<GpsPoint> = geometry::line(
                        &self.db,
                        polyline_blob.as_deref(),
                        polyline_json.as_deref(),
                        geometry::reference(
                            representative_activity_id.as_deref(),
                            rep_start,
                            rep_end,
                            rep_reversed,
                        ),
                    )
                    .map_err(|e| {
                        log::error!(
                            "load_sections: polyline decode failed for section {} ({}); section is left out",
                            id, e
                        );
                        rusqlite::Error::FromSqlConversionFailure(
                            4,
                            Type::Blob,
                            Box::new(std::io::Error::other(e)),
                        )
                    })?;
                    let point_density = decode_point_density(
                        point_density_blob.as_deref(),
                        point_density_json.as_deref(),
                        &id,
                        10,
                        18,
                    )?
                    .unwrap_or_default();

                    let portions = section_portions.get(&id)
                        .cloned()
                        .unwrap_or_default();
                    // Derive activity_ids from portions, unique and in id order
                    let activity_ids: Vec<String> = portions.iter()
                        .map(|p| p.activity_id.clone())
                        .collect::<std::collections::BTreeSet<_>>()
                        .into_iter()
                        .collect();
                    let visit_count = portions.len() as u32;

                    let representative_range = rep_start.zip(rep_end);

                    Ok(FrequentSection {
                        id,
                        name: row.get(2)?,
                        sport_type: row.get(3)?,
                        polyline,
                        representative_activity_id: representative_activity_id.unwrap_or_default(),
                        representative_range,
                        representative_reversed: rep_reversed,
                        activity_ids,
                        activity_portions: portions,
                        visit_count,
                        distance_meters: row.get(5)?,
                        activity_traces: std::collections::HashMap::new(),
                        confidence: row.get::<_, Option<f64>>(7)?.unwrap_or(0.0),
                        observation_count: row.get::<_, Option<u32>>(8)?.unwrap_or(0),
                        average_spread: row.get::<_, Option<f64>>(9)?.unwrap_or(0.0),
                        point_density,
                        scale: row.get(11)?,
                        is_user_defined: row.get::<_, Option<i32>>(13)?.unwrap_or(0) != 0,
                        stability: row.get::<_, Option<f64>>(14)?.unwrap_or(0.0),
                        elevation_gain_m: row.get(19)?,
                        avg_grade_percent: row.get(20)?,
                        version: row.get::<_, Option<u32>>(12)?.unwrap_or(1),
                        updated_at: row.get(16)?,
                        created_at: row.get(15)?,
                        enrichment: interest::enrichment_from_row(row, 19, 23)?,
                        rank: interest::rank_from_row(row, 28)?,
                    })
                })?
                .filter_map(|r| match r {
                    Ok(v) => Some(v),
                    Err(e) => {
                        log::warn!("veloqrs: [PersistentEngine] Skipping malformed section row during loading: {:?}", e);
                        None
                    }
                })
                .filter(|s: &FrequentSection| !s.id.is_empty())
                .map(Arc::new)
                .collect();
        }

        log::info!(
            "veloqrs: [PersistentEngine] Loaded {} sections into memory (from {} in DB)",
            self.sections.len(),
            count
        );

        // Log section IDs for debugging
        if !self.sections.is_empty() {
            let section_ids: Vec<&str> = self
                .sections
                .iter()
                .take(10)
                .map(|s| s.id.as_str())
                .collect();
            log::info!(
                "veloqrs: [PersistentEngine] First {} section IDs: {:?}",
                section_ids.len(),
                section_ids
            );
        }

        // Backfill any NULL lap_time/lap_pace from available time streams
        // Handles migration edge cases and activities synced after section detection
        let _ = self.backfill_section_performance_cache();
        let _ = self.backfill_section_coverage();

        self.refresh_superseded_ids();
        self.share_loaded_sections();

        self.sections_dirty = false;
        Ok(())
    }

    /// Load processed activity IDs from database (for incremental section detection).
    pub(super) fn load_processed_activity_ids(&mut self) -> SqlResult<()> {
        self.processed_activity_ids.clear();
        let mut stmt = self
            .db
            .prepare("SELECT activity_id FROM processed_activities")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows.flatten() {
            self.processed_activity_ids.insert(row);
        }
        log::info!(
            "veloqrs: [PersistentEngine] Loaded {} processed activity IDs",
            self.processed_activity_ids.len()
        );
        Ok(())
    }

    /// The section's line as a slice of one member's stored track, found by
    /// matching the current line against each member (the representative
    /// first), read the way the line runs. `None` when no member's track
    /// covers it.
    pub(super) fn slice_of_member_track(&self, section: &FrequentSection) -> Option<MemberSlice> {
        if section.polyline.len() < 2 {
            return None;
        }
        let representative = section.representative_activity_id.as_str();
        let candidates = std::iter::once(representative)
            .filter(|id| !id.is_empty())
            .chain(
                section
                    .activity_ids
                    .iter()
                    .map(String::as_str)
                    .filter(|id| *id != representative),
            );
        for activity_id in candidates {
            let Some(track) = self.load_gps_track_from_db(activity_id) else {
                continue;
            };
            let portions = compute_section_portions(
                activity_id,
                &track,
                &section.polyline,
                &self.section_config,
            );
            for portion in portions {
                let (lo, hi) = (portion.start_index, portion.end_index);
                let reversed = portion.direction == tracematch::Direction::Reverse;
                if lo + 1 < hi
                    && let Some(line) = geometry::slice(&track, (activity_id, lo, hi, reversed))
                {
                    return Some((activity_id.to_string(), (lo, hi), reversed, line));
                }
            }
        }
        None
    }

    /// How many stored activities have never been through a detect.
    ///
    /// The jobs screen lists every job always, with a resting state, and a
    /// resting row is only honest if it says what is waiting. Detection's phase
    /// cannot say: it is a process-global value starting at idle, so after a
    /// relaunch it reads idle whatever is outstanding.
    ///
    /// `processed_activities` is the durable half and is read back by
    /// `load_processed_activity_ids`, so this counts against the table rather
    /// than the in-memory set: the two agree once loaded, and only the table
    /// survives the launch the row has to be honest across.
    pub fn activities_awaiting_detection(&self) -> SqlResult<u64> {
        pooled::activities_awaiting_detection(&self.db)
    }

    /// Mark `activity_ids` processed. A detect hands back its whole pool, and
    /// the set in memory holds only ids the table holds (it is filled after
    /// the insert commits and cleared with the table), so only the ids it does
    /// not hold yet are written.
    pub fn save_processed_activity_ids(&mut self, activity_ids: &[String]) -> SqlResult<()> {
        let tx = crate::persistence::WriteTxn::begin(&self.db)?;
        let mut stmt =
            tx.prepare("INSERT OR IGNORE INTO processed_activities (activity_id) VALUES (?)")?;
        for id in activity_ids
            .iter()
            .filter(|id| !self.processed_activity_ids.contains(*id))
        {
            stmt.execute(params![id])?;
        }
        drop(stmt);
        tx.commit()?;
        // Update in-memory set
        for id in activity_ids {
            self.processed_activity_ids.insert(id.clone());
        }
        self.settle_open_ingest();
        Ok(())
    }

    /// Clear all processed activity IDs to force full re-detection.
    pub(crate) fn clear_processed_activity_ids(&mut self) {
        // The evidence cache goes first and unconditionally. Its caller has
        // already persisted the config that provoked the clear, so a cache
        // folded under the old one is wrong from here on however the DELETE
        // goes; dropping it only costs a cold rebatch.
        self.invalidate_evidence_cache();
        // Only clear the in-memory set when the DB delete succeeds; otherwise
        // the rows reload on next start and memory would disagree with disk.
        match self.db.execute("DELETE FROM processed_activities", []) {
            Ok(_) => {
                self.processed_activity_ids.clear();
                self.pending_processed_clear = false;
                log::info!(
                    "veloqrs: [PersistentEngine] Cleared all processed activity IDs for forced re-detection"
                );
            }
            Err(e) => {
                // Leaving the set intact would short-circuit the next detect on
                // every activity it holds, under a config that no longer matches
                // them. Flag it so the next detect retries before it reads.
                self.pending_processed_clear = true;
                log::warn!("veloqrs: failed to clear processed activity IDs: {e:?}");
            }
        }
    }

    /// Whether a processed-set clear is still owed. Exposed so a test can see
    /// the flag without reaching into the engine's private state.
    #[doc(hidden)]
    pub fn processed_clear_pending(&self) -> bool {
        self.pending_processed_clear
    }

    /// Re-run a clear whose DELETE failed. Called at the head of every detect,
    /// which is the first moment the stale processed set would be read.
    pub(crate) fn retry_pending_processed_clear(&mut self) {
        if !self.pending_processed_clear {
            return;
        }
        log::info!("veloqrs: retrying the processed-activity clear owed from a failed DELETE");
        self.clear_processed_activity_ids();
    }

    /// Evict specific activity IDs from the processed set (DB + in memory) so a
    /// GPS mutation forces the next detect to re-analyse just those activities,
    /// leaving the rest processed. A no-op for IDs not currently processed (e.g.
    /// brand-new adds), and it leaves the evidence cache alone when no id was
    /// processed or folded into it, since a cut made without that activity
    /// cannot be stale for it. Mirrors `clear_processed_activity_ids`: the in-memory set
    /// is only mutated when the DB delete commits, so memory can't disagree with
    /// disk after a failed write.
    pub(crate) fn evict_processed_activity_ids(&mut self, activity_ids: &[String]) {
        if activity_ids.is_empty() {
            return;
        }
        let touches_cache = activity_ids.iter().any(|id| {
            self.processed_activity_ids.contains(id) || self.cache_folded_ids.contains(id)
        });
        let tx = match crate::persistence::WriteTxn::begin(&self.db) {
            Ok(tx) => tx,
            Err(e) => {
                log::warn!("veloqrs: processed-id eviction begin failed: {e:?}");
                return;
            }
        };
        let mut ok = true;
        match tx.prepare("DELETE FROM processed_activities WHERE activity_id = ?") {
            Ok(mut stmt) => {
                for id in activity_ids {
                    if stmt.execute(params![id]).is_err() {
                        ok = false;
                        break;
                    }
                }
            }
            Err(_) => ok = false,
        }
        if ok && tx.commit().is_ok() {
            for id in activity_ids {
                self.processed_activity_ids.remove(id);
            }
            // A mutated activity's cluster in the evidence cache is now stale and
            // the cache cannot drop one member surgically, so clear the whole
            // cache; the next detect cold-rebatches the correct pool. An id the
            // cache never folded has no cluster in it, so the cache stays.
            if touches_cache {
                self.invalidate_evidence_cache();
            }
        } else {
            log::warn!("veloqrs: processed-id eviction failed; in-memory set left intact");
        }
    }

    // Section name migration and management methods live in `naming.rs`.

    // ========================================================================
    // Sections (Background Detection)
    // ========================================================================

    /// Get sections (must call detect_sections first or load from DB). The whole
    /// catalogue, superseded entries included: they are still detection priors,
    /// so dropping them here would re-mint their ground under a new id. Reads
    /// that answer a user use [`get_visible_sections`](Self::get_visible_sections).
    pub fn get_sections(&self) -> &[Arc<FrequentSection>] {
        &self.sections
    }

    /// Re-read which sections a custom section has replaced. Queries `self.db`,
    /// so it needs the engine; every path that writes `superseded_by` calls it
    /// so the memory-only views stay pure memory.
    pub(crate) fn refresh_superseded_ids(&mut self) {
        let Ok(mut stmt) = self
            .db
            .prepare("SELECT id FROM sections WHERE superseded_by IS NOT NULL")
        else {
            return;
        };
        self.superseded_ids = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default();
    }

    /// The catalogue as a user should see it: superseded sections hidden, matching
    /// the DB visible view. Disabled sections are already absent (the loader
    /// filters them). Pure memory, so it never touches `self.db`.
    pub fn get_visible_sections(&self) -> Vec<&FrequentSection> {
        self.sections
            .iter()
            .filter(|s| !self.superseded_ids.contains(&s.id))
            .map(|s| &**s)
            .collect()
    }

    /// The outing floor a section list applies: enough distinct outings, or
    /// a pin, which freezes the section's existence whatever its support.
    pub(crate) fn meets_section_floor(outings: u32, pinned: bool, min: u32) -> bool {
        outings >= min || pinned
    }

    /// The activity's sport, read through the one owner: the synced metrics
    /// sport, else the track's, else the stored body's type.
    pub(crate) fn sport_of_activity(&self, activity_id: &str) -> Option<String> {
        crate::persistence::activities::pooled::activity_sport(&self.db, activity_id)
    }

    /// The stored catalogue narrowed by sport and distinct outings, through
    /// the one filter the sections export reads. A pin exempts only the
    /// outing floor, never the sport filter.
    pub fn get_sections_filtered(
        &self,
        sport_type: Option<&str>,
        min_visits: Option<u32>,
    ) -> Vec<FrequentSection> {
        pooled::catalogue_sections(&self.db, sport_type, min_visits)
    }

    /// An accepted section leaves the registry's care, so the flag is set on
    /// the visible copy alone and the registry row keeps the auto payload it
    /// relinquishes.
    pub fn mark_sections_accepted_in_memory(&mut self, section_ids: &[String]) {
        let accepted: HashSet<&str> = section_ids.iter().map(String::as_str).collect();
        for section in &mut self.sections {
            if accepted.contains(section.id.as_str()) {
                Arc::make_mut(section).is_user_defined = true;
            }
        }
    }

    /// Refresh a section in memory from the database. Auto and custom
    /// sections are both cached in `self.sections`, so this applies to any
    /// row. A disabled row is dropped from memory instead, as `load_sections`
    /// leaves it out. Call it after modifying a section's polyline or activity
    /// list.
    pub fn refresh_section_in_memory(&mut self, section_id: &str) {
        self.refresh_sections_in_memory(&[section_id.to_owned()]);
    }

    /// Refresh each of the sections from the database in one pass over the
    /// catalogue: one index of where each section sits, instead of a walk to
    /// find each.
    pub fn refresh_sections_in_memory(&mut self, section_ids: &[String]) {
        let mut at: HashMap<String, usize> = self
            .sections
            .iter()
            .enumerate()
            .map(|(i, s)| (s.id.clone(), i))
            .collect();
        let mut disabled: HashSet<&str> = HashSet::new();
        for id in section_ids {
            match self.load_section_for_memory(id) {
                SectionLoad::Skip => {}
                SectionLoad::Disabled => {
                    disabled.insert(id.as_str());
                }
                SectionLoad::Fresh(section) => match at.get(id) {
                    Some(&i) => self.sections[i] = section,
                    None => {
                        at.insert(id.clone(), self.sections.len());
                        self.sections.push(section);
                    }
                },
            }
        }
        if !disabled.is_empty() {
            self.sections.retain(|s| !disabled.contains(s.id.as_str()));
            self.invalidate_perf_cache();
        }
    }

    /// Read a section as memory holds it. Auto and custom
    /// sections are both cached in `self.sections`, so this applies to any
    /// row. A disabled row is dropped from memory instead, as `load_sections`
    /// leaves it out. Call it after modifying a section's polyline or activity
    /// list.
    fn load_section_for_memory(&self, section_id: &str) -> SectionLoad {
        type SectionRow = (
            String,
            String,
            Option<String>,
            Option<String>,
            f64,
            Option<String>,
            Option<f64>,
            Option<u32>,
            Option<f64>,
            Option<String>,
            Option<String>,
            Option<u32>,
            Option<i32>,
            Option<f64>,
            Option<String>,
            Option<String>,
            Option<Vec<u8>>,
            Option<Vec<u8>>,
            Option<f64>,
            Option<f64>,
            Option<u32>,
            Option<u32>,
            bool,
            bool,
        );
        let section_data: Option<SectionRow> = {
            // Cached: the attach loop refreshes one section per match and the
            // parse of these twenty-three columns is the cost, not the row.
            let mut stmt = match self.db.prepare_cached(
                "SELECT section_type, sport_type, name, polyline_json, distance_meters,
                        representative_activity_id, confidence, observation_count, average_spread,
                        point_density_json, scale, version, is_user_defined, stability,
                        created_at, updated_at, polyline_blob, point_density_blob,
                        elevation_gain_m, avg_grade_percent,
                        rep_start_index, rep_end_index, rep_reversed, disabled
                 FROM sections WHERE id = ?",
            ) {
                Ok(s) => s,
                Err(_) => return SectionLoad::Skip,
            };

            stmt.query_row(params![section_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,           // section_type
                    row.get::<_, String>(1)?,           // sport_type
                    row.get::<_, Option<String>>(2)?,   // name
                    row.get::<_, Option<String>>(3)?,   // polyline_json
                    row.get::<_, f64>(4)?,              // distance_meters
                    row.get::<_, Option<String>>(5)?,   // representative_activity_id
                    row.get::<_, Option<f64>>(6)?,      // confidence
                    row.get::<_, Option<u32>>(7)?,      // observation_count
                    row.get::<_, Option<f64>>(8)?,      // average_spread
                    row.get::<_, Option<String>>(9)?,   // point_density_json
                    row.get::<_, Option<String>>(10)?,  // scale
                    row.get::<_, Option<u32>>(11)?,     // version
                    row.get::<_, Option<i32>>(12)?,     // is_user_defined
                    row.get::<_, Option<f64>>(13)?,     // stability
                    row.get::<_, Option<String>>(14)?,  // created_at
                    row.get::<_, Option<String>>(15)?,  // updated_at
                    row.get::<_, Option<Vec<u8>>>(16)?, // polyline_blob
                    row.get::<_, Option<Vec<u8>>>(17)?, // point_density_blob
                    row.get::<_, Option<f64>>(18)?,     // elevation_gain_m
                    row.get::<_, Option<f64>>(19)?,     // avg_grade_percent
                    row.get::<_, Option<u32>>(20)?,     // rep_start_index
                    row.get::<_, Option<u32>>(21)?,     // rep_end_index
                    row.get::<_, bool>(22)?,            // rep_reversed
                    row.get::<_, bool>(23)?,            // disabled
                ))
            })
            .ok()
        };

        let (
            _section_type,
            sport_type,
            name,
            polyline_json,
            distance_meters,
            representative_activity_id,
            confidence,
            observation_count,
            average_spread,
            point_density_json,
            scale,
            version,
            is_user_defined,
            stability,
            created_at,
            updated_at,
            polyline_blob,
            point_density_blob,
            elevation_gain_m,
            avg_grade_percent,
            rep_start_index,
            rep_end_index,
            rep_reversed,
            disabled,
        ) = match section_data {
            Some(data) => data,
            None => return SectionLoad::Skip, // Section not found
        };

        // load_sections holds only the rows with disabled = 0, so a removed
        // section leaves memory here and comes back only through enable_section.
        if disabled {
            return SectionLoad::Disabled;
        }

        // Both auto and custom sections are cached in memory now: the in-memory
        // matcher (index_new_activity) scans get_sections(), so a custom section
        // must be there for a new activity to join it. save_sections_over skips
        // user-defined rows, so caching custom here cannot round-trip into an
        // 'auto' re-insert.

        // Get activity IDs from junction table (deduplicated)
        let activity_ids: Vec<String> = {
            let mut stmt = match self.db.prepare(
                "SELECT DISTINCT sa.activity_id FROM section_activities sa
                 WHERE sa.section_id = ? AND sa.excluded = 0
                 ORDER BY sa.activity_id",
            ) {
                Ok(s) => s,
                Err(_) => return SectionLoad::Skip,
            };
            stmt.query_map(params![section_id], |row| row.get(0))
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default()
        };

        // The cached blob first, then the reference triple, so a refresh after a
        // cleared cache reads the same line the load does.
        let polyline: Vec<GpsPoint> = match geometry::line(
            &self.db,
            polyline_blob.as_deref(),
            polyline_json.as_deref(),
            geometry::reference(
                representative_activity_id.as_deref(),
                rep_start_index,
                rep_end_index,
                rep_reversed,
            ),
        ) {
            Ok(p) => p,
            Err(e) => {
                log::error!(
                    "veloqrs: [refresh_section_in_memory] Failed to decode polyline for {}: {}",
                    section_id,
                    e
                );
                return SectionLoad::Skip;
            }
        };
        let Ok(point_density) = decode_point_density(
            point_density_blob.as_deref(),
            point_density_json.as_deref(),
            section_id,
            9,
            17,
        ) else {
            return SectionLoad::Skip;
        };
        let point_density = point_density.unwrap_or_default();

        // The trigger-maintained column: one row per pass, no lap_time gate.
        let visit_count: u32 = self
            .db
            .query_row(
                "SELECT visit_count FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .unwrap_or(activity_ids.len() as u32);

        let (enrichment, rank) = self.read_enrichment(section_id);
        let updated_section = FrequentSection {
            id: section_id.to_string(),
            name,
            sport_type,
            polyline,
            representative_activity_id: representative_activity_id.unwrap_or_default(),
            // Dropping this here would demote an exact section to consensus on
            // the next save, permanently.
            representative_range: rep_start_index.zip(rep_end_index),
            representative_reversed: rep_reversed,
            activity_ids,
            // From the junction table: `save_sections_over` writes junction rows
            // FROM this field, so a blank here turns the next save into a
            // wipe of the section's traversals.
            activity_portions: self.get_section_portions(section_id),
            visit_count,
            distance_meters,
            activity_traces: std::collections::HashMap::new(), // Not stored in DB
            confidence: confidence.unwrap_or(0.0),
            observation_count: observation_count.unwrap_or(0),
            average_spread: average_spread.unwrap_or(0.0),
            point_density,
            scale,
            is_user_defined: is_user_defined.unwrap_or(0) != 0,
            stability: stability.unwrap_or(0.0),
            elevation_gain_m,
            avg_grade_percent,
            version: version.unwrap_or(1),
            updated_at,
            created_at,
            enrichment,
            rank,
        };

        SectionLoad::Fresh(Arc::new(updated_section))
    }

    /// Remove a section from in-memory cache.
    /// Call this after deleting a section.
    pub fn remove_section_from_memory(&mut self, section_id: &str) {
        self.remove_sections_from_memory(&[section_id.to_owned()]);
    }

    /// Remove each of the sections from the in-memory cache in one pass.
    pub fn remove_sections_from_memory(&mut self, section_ids: &[String]) {
        let gone: HashSet<&str> = section_ids.iter().map(String::as_str).collect();
        self.sections.retain(|s| !gone.contains(s.id.as_str()));
        self.invalidate_perf_cache();
        log::debug!(
            "veloqrs: [remove_sections_from_memory] Removed {} sections from memory",
            section_ids.len()
        );
    }

    /// Get section count directly from SQLite (no data loading).
    /// This is O(1) and doesn't require loading sections into memory.
    ///
    /// Counts what the section views show, so it carries the same visibility
    /// predicate `get_section_summaries` and `get_sections_by_type` use. A
    /// disabled or superseded section reaches no list, and every caller here
    /// is asking whether the athlete has sections to look at.
    pub fn get_section_count(&self) -> u32 {
        queries::pooled::section_count(&self.db)
    }

    /// Get lightweight section summaries without polyline data.
    /// Queries SQLite and extracts only summary fields, skipping heavy data like
    /// polylines, activityTraces, and pointDensity.
    pub fn get_section_summaries(&self) -> Vec<SectionSummary> {
        self.get_section_summaries_by_type(None)
    }

    /// Get section summaries filtered by sport type.
    pub fn get_section_summaries_for_sport(&self, sport_type: &str) -> Vec<SectionSummary> {
        self.get_section_summaries()
            .into_iter()
            .filter(|s| Self::summary_covers_sport(s, sport_type))
            .collect()
    }

    /// Whether a sport traverses a section: one of its included outings was
    /// that sport. Ground has no sport of its own.
    pub fn summary_covers_sport(s: &SectionSummary, sport: &str) -> bool {
        s.sport_types.iter().any(|t| t == sport)
    }

    /// Get a single section by ID with LRU caching.
    /// Returns the full FrequentSection with polyline data.
    /// Uses LRU cache to avoid repeated SQLite queries for hot sections.
    ///
    /// Delegates to crud.rs get_section() which handles both auto and custom sections
    /// reliably, then loads activity portions from the junction table.
    pub fn get_section_by_id(&mut self, section_id: &str) -> Option<FrequentSection> {
        // Cached entries bake the named-corridor overlay of their read; drop
        // them whenever the overlay had to recompute.
        // The LRU stores RAW rows; the corridor-name overlay is applied on
        // the way out of every call, so an overlay change can never leave a
        // baked stale name behind in the cache.
        let cached = self.section_cache.get(&section_id.to_string()).cloned();
        if let Some(mut section) = cached {
            log::debug!(
                "veloqrs: [PersistentEngine] get_section_by_id cache hit for {}",
                section_id
            );
            self.apply_named_overlay_to_frequent(&mut section);
            return Some(section);
        }

        // Use crud.rs get_section_raw() which is proven to work for both auto and custom sections
        let section = match self.get_section_raw(section_id) {
            Some(s) => s,
            None => {
                log::info!(
                    "veloqrs: [PersistentEngine] get_section_by_id: section {} not found in DB",
                    section_id
                );
                return None;
            }
        };

        // Load full activity portions from junction table
        let portions = self.get_section_portions(section_id);

        let frequent = pooled::to_frequent(section, portions);

        // Cache the raw row for future access; overlay applies per read.
        self.section_cache
            .put(section_id.to_string(), frequent.clone());
        log::info!(
            "veloqrs: [PersistentEngine] get_section_by_id found and cached section {} (type={:?})",
            section_id,
            frequent.is_user_defined
        );

        let mut out = frequent;
        self.apply_named_overlay_to_frequent(&mut out);
        Some(out)
    }

    /// Load activity portions for a section from the junction table.
    pub(crate) fn get_section_portions(&self, section_id: &str) -> Vec<SectionPortion> {
        pooled::section_portions(&self.db, section_id)
    }

    /// Invalidate a section in the LRU cache.
    /// Call this after modifying a section to ensure fresh data on next fetch.
    pub fn invalidate_section_cache(&mut self, section_id: &str) {
        self.section_cache.pop(&section_id.to_string());
    }

    pub fn invalidate_all_section_caches(&mut self) {
        self.section_cache.clear();
    }

    /// The visible copies alone, as for one accepted section.
    pub fn mark_all_auto_sections_accepted(&mut self) {
        for section in &mut self.sections {
            if !section.is_user_defined {
                Arc::make_mut(section).is_user_defined = true;
            }
        }
    }

    /// Get section polyline only (flat coordinates for map rendering).
    /// Returns [lat1, lng1, lat2, lng2, ...] or empty vec if not found.
    pub fn get_section_polyline(&self, section_id: &str) -> Vec<f64> {
        pooled::section_polyline(&self.db, section_id)
    }

    /// Sections as the regional map draws them: the summary fields it labels and
    /// colours with, and the line, in one pass.
    ///
    /// The map's own read used to be `get_sections_filtered`, which carries the
    /// activity ids, one portion record per traversal and the point density for
    /// every section, all of it discarded after six fields were read. The
    /// polylines come from the batch query rather than one call per section.
    ///
    /// One difference from that read, and it is deliberate: this answers from
    /// the `sections` table rather than the in-memory catalogue. The table is
    /// the record and the catalogue is a cache of it, and `VISIBLE_FILTER`
    /// excludes the disabled and superseded rows the other read excluded by
    /// holding a set of ids.
    pub fn get_map_sections(
        &self,
        sport_type: Option<&str>,
        min_visits: Option<u32>,
    ) -> Vec<crate::FfiMapSection> {
        self.ensure_named_overlay();
        pooled::map_sections(
            &self.db,
            sport_type,
            min_visits,
            &self.named_overlay_cached_names(),
        )
    }

    /// Insert a single section_activities row for a manually matched activity.
    pub fn insert_section_activity(
        &self,
        section_id: &str,
        activity_id: &str,
        direction: &tracematch::Direction,
        start_index: u32,
        end_index: u32,
        distance_meters: f64,
    ) -> Result<(), String> {
        let heartrate = self.load_heartrate_series(activity_id);
        let power = self.load_power_series(activity_id);
        self.insert_section_activity_with_sensors(
            section_id,
            activity_id,
            direction,
            start_index,
            end_index,
            distance_meters,
            heartrate.as_deref(),
            power.as_deref(),
        )?;
        self.time_untimed_laps(Some(section_id), false);
        Ok(())
    }

    /// The same insert for a caller that already holds the activity's sensor series.
    ///
    /// The caller loads each activity series once for all of its portions.
    // The traversal coordinates and both sensor slices belong to one insert.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn insert_section_activity_with_sensors(
        &self,
        section_id: &str,
        activity_id: &str,
        direction: &tracematch::Direction,
        start_index: u32,
        end_index: u32,
        distance_meters: f64,
        heartrate: Option<&[Option<f64>]>,
        power: Option<&[Option<f64>]>,
    ) -> Result<(), String> {
        let dir_str = direction.to_string();

        // The pass is timed by the lap backfill, which holds the activity's
        // track and the section's gates; a time here would be a second rule.
        // Each sensor mean uses the traversal's own samples.
        let avg_hr = mean_over_traversal(heartrate, start_index, end_index);
        let avg_power = mean_over_traversal(power, start_index, end_index);

        // Cached: an activity with twelve portions runs this insert twelve
        // times, and an attach runs it once per portion of every match.
        self.db
            .prepare_cached(
                "INSERT OR IGNORE INTO section_activities (section_id, activity_id, direction, start_index, end_index, distance_meters, avg_hr, avg_power)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .and_then(|mut stmt| stmt.execute(rusqlite::params![section_id, activity_id, dir_str, start_index, end_index, distance_meters, avg_hr, avg_power]))
            .map_err(|e| format!("Failed to insert section_activity: {}", e))?;
        Ok(())
    }

    /// The activity's stored heart rate series, if it has one.
    ///
    /// `activity_streams` is where the sync puts every series but the ones the
    /// track already carries, so this is one row and one decode.
    pub(super) fn load_heartrate_series(&self, activity_id: &str) -> Option<Vec<Option<f64>>> {
        let blob: Vec<u8> = self
            .db
            .prepare_cached(
                "SELECT data FROM activity_streams WHERE activity_id = ? AND kind = 'heartrate'",
            )
            .ok()?
            .query_row(rusqlite::params![activity_id], |row| row.get(0))
            .ok()?;
        codec::decode_stored_series(&self.db, activity_id, "heartrate", &blob)
    }

    pub(super) fn load_power_series(&self, activity_id: &str) -> Option<Vec<Option<f64>>> {
        let blob: Vec<u8> = self
            .db
            .prepare_cached(
                "SELECT data FROM activity_streams WHERE activity_id = ? AND kind = 'watts'",
            )
            .ok()?
            .query_row(rusqlite::params![activity_id], |row| row.get(0))
            .ok()?;
        codec::decode_stored_series(&self.db, activity_id, "watts", &blob)
    }

    /// [`save_sections_over`](Self::save_sections_over) with no prior
    /// catalogue, which writes every derived section again.
    #[cfg(test)]
    pub(super) fn save_sections_with_events(
        &mut self,
        events: &[identity::SectionLifecycleEvent],
    ) -> SqlResult<()> {
        self.save_sections_over(events, &[], None)
    }

    /// Save the catalogue plus the lifecycle events the identity apply fired
    /// this step: geometry versions and history rows land in the SAME
    /// transaction as the catalogue and the registry blob, so a
    /// rolled-back save leaves no orphan narrative behind.
    ///
    /// `prior` is the catalogue this one replaces, the one memory held, and so
    /// the table, before it. A derived section memory still holds as `prior`
    /// held it is stored as it stands: its line is not restated, and the
    /// write leaves its row and passes alone. A restated line no longer
    /// matches `prior`, so the set is taken once, before the restate.
    ///
    /// `run` is the run the save belongs to, whose history row the save writes
    /// beside its changes.
    pub(super) fn save_sections_over(
        &mut self,
        events: &[identity::SectionLifecycleEvent],
        prior: &[Arc<FrequentSection>],
        run: Option<&catalogue::CatalogueRun<'_>>,
    ) -> SqlResult<()> {
        self.apply_lift_intents_to_memory()?;
        self.anchor_unranged_sections();
        let unchanged = self.held_since(prior);
        self.restate_unsaved_lines(&unchanged)?;
        let skipped = self.write_catalogue(events, true, &unchanged, run)?;
        self.drop_unwritten(&skipped);
        self.refresh_superseded_ids();
        Ok(())
    }

    /// The derived sections memory holds as `prior` held them under the same
    /// id, field for field of what their row and passes are written from.
    /// `prior` is what memory held before, which the table stores.
    fn held_since(&self, prior: &[Arc<FrequentSection>]) -> HashSet<String> {
        let prior: HashMap<&str, &Arc<FrequentSection>> = prior
            .iter()
            .filter(|s| !s.is_user_defined)
            .map(|s| (s.id.as_str(), s))
            .collect();
        self.sections
            .iter()
            .filter(|s| {
                !s.is_user_defined
                    && prior
                        .get(s.id.as_str())
                        .is_some_and(|held| Arc::ptr_eq(held, s) || stored_alike(held, s))
            })
            .map(|s| s.id.clone())
            .collect()
    }

    /// Give every new derived section that arrives without a reference range
    /// a line cut from one member's own track. A line is never an average, so
    /// a new section no member's track covers is dropped and not written. A
    /// row already stored or pinned keeps the line it has: re-cutting a line
    /// the athlete already holds is not a save's call.
    fn anchor_unranged_sections(&mut self) {
        let pinned: HashSet<String> = self.pinned_section_ids().into_iter().collect();
        let is_stored = |id: &str| {
            self.db
                .query_row("SELECT 1 FROM sections WHERE id = ?", params![id], |_| {
                    Ok(())
                })
                .is_ok()
        };
        let unranged: Vec<usize> = self
            .sections
            .iter()
            .enumerate()
            .filter(|(_, s)| {
                !s.is_user_defined
                    && s.representative_range.is_none()
                    && !pinned.contains(&s.id)
                    && !is_stored(&s.id)
            })
            .map(|(i, _)| i)
            .collect();
        let mut refused = Vec::new();
        for idx in unranged {
            match self.slice_of_member_track(&self.sections[idx]) {
                Some((activity_id, range, reversed, polyline)) => {
                    let distance = tracematch::matching::calculate_route_distance(&polyline);
                    self.edit_sections([idx], |_, section| {
                        section.distance_meters = distance;
                        section.representative_activity_id = activity_id.clone();
                        section.representative_range = Some(range);
                        section.representative_reversed = reversed;
                        section.polyline = polyline.clone();
                    });
                }
                None => refused.push(idx),
            }
        }
        for idx in refused.into_iter().rev() {
            let section = self.sections.remove(idx);
            log::warn!(
                "veloqrs: [save_sections_over] dropping new section {}: no member track covers its line",
                section.id
            );
        }
    }

    /// Memory follows the table: a section the save skipped has no row, so it
    /// leaves `self.sections` too. Its registry row stays, as in a detect, so
    /// the ground can re-emerge under its old id.
    fn drop_unwritten(&mut self, skipped: &HashSet<String>) {
        if !skipped.is_empty() {
            self.sections.retain(|s| !skipped.contains(&s.id));
        }
    }

    /// Put back the rides the athlete attached by hand to a section the apply
    /// has just written. The wipe cascaded their rows and the detector's own
    /// portions never include them, so each is re-cut at the relaxed bar.
    /// A record whose section did not come back, or whose ride the relaxed
    /// cut no longer finds, is left as it stands for a later apply.
    fn recut_forced_rides(&self, tx: &rusqlite::Connection) -> SqlResult<()> {
        let forced: Vec<(String, String)> = {
            let mut stmt = tx.prepare(&format!(
                "SELECT section_id, activity_id FROM section_forced_matches
                 WHERE section_id IN (SELECT id FROM sections WHERE {REWRITTEN_SECTION_PREDICATE})
                 ORDER BY section_id, activity_id"
            ))?;
            stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<SqlResult<_>>()?
        };
        for (section_id, activity_id) in forced {
            let Some(section) = self.sections.iter().find(|s| s.id == section_id) else {
                continue;
            };
            let Some(track) = self.get_gps_track(&activity_id) else {
                continue;
            };
            let portions = forced_portions(
                &activity_id,
                &track,
                &section.polyline,
                &self.section_config,
            );
            if portions.is_empty() {
                continue;
            }
            tx.execute(
                "DELETE FROM section_activities WHERE section_id = ? AND activity_id = ?",
                params![section_id, activity_id],
            )?;
            let heartrate = self.load_heartrate_series(&activity_id);
            let power = self.load_power_series(&activity_id);
            for portion in &portions {
                self.insert_section_activity_with_sensors(
                    &section_id,
                    &activity_id,
                    &portion.direction,
                    portion.start_index,
                    portion.end_index,
                    portion.distance_meters,
                    heartrate.as_deref(),
                    power.as_deref(),
                )
                .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            }
        }
        Ok(())
    }

    /// Cut every stored ride the applying run did not fold, and that a run
    /// starting now would pool, against the derived sections just written. The
    /// run's batch carries portions only for its own pool, so a ride stored
    /// while it ran, and attached at once, would otherwise lose the rows the
    /// wipe cascaded. A ride the run's pool held back, such as one owed its
    /// elevation when the run started, stays off the catalogue whatever the
    /// owed set reads at the apply, and joins at the run that reads it. An
    /// apply with no pool to compare keeps its rows as they stand.
    fn cut_rides_outside_the_pool(&self, tx: &rusqlite::Connection) -> SqlResult<()> {
        let (Some(pool), Some(held_out)) = (&self.apply_pool, &self.apply_held_out) else {
            return Ok(());
        };
        let written: HashSet<String> = {
            let mut stmt = tx.prepare(&format!(
                "SELECT id FROM sections WHERE {REWRITTEN_SECTION_PREDICATE}"
            ))?;
            stmt.query_map([], |row| row.get(0))?
                .collect::<SqlResult<_>>()?
        };
        let outside: Vec<String> = self
            .detect_pool_ids()
            .into_iter()
            .filter(|id| !pool.contains(id) && !held_out.contains(id))
            .collect();
        for activity_id in outside.iter().map(String::as_str) {
            let matched = self.matched_section_portions(activity_id, false);
            let heartrate = self.load_heartrate_series(activity_id);
            let power = self.load_power_series(activity_id);
            for (section_id, portions) in matched {
                if !written.contains(&section_id) {
                    continue;
                }
                for portion in &portions {
                    self.insert_section_activity_with_sensors(
                        &section_id,
                        activity_id,
                        &portion.direction,
                        portion.start_index,
                        portion.end_index,
                        portion.distance_meters,
                        heartrate.as_deref(),
                        power.as_deref(),
                    )
                    .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
                }
            }
        }
        Ok(())
    }

    /// The detection method that cut the stored catalogue, absent until a save
    /// has run under a build that records it.
    pub fn catalogue_detection_method(&self) -> Option<String> {
        self.schema_info_value(CATALOGUE_METHOD_KEY)
    }

    /// [`section_config_digest`] of the config the stored catalogue ran under.
    pub fn catalogue_config_digest(&self) -> Option<String> {
        self.schema_info_value(CATALOGUE_CONFIG_DIGEST_KEY)
    }

    fn schema_info_value(&self, key: &str) -> Option<String> {
        schema_info::get(&self.db, key).ok().flatten()
    }
}

#[cfg(test)]
mod tests {
    /// A line running north from a fixed origin, one point every `spacing_m`
    /// metres, shifted `east_m` metres east and starting `start_index` points
    /// along it.
    fn northbound(
        points: usize,
        spacing_m: f64,
        east_m: f64,
        start_index: f64,
    ) -> Vec<tracematch::GpsPoint> {
        let lat0 = 46.5_f64;
        let lng0 = 6.6_f64;
        let m_per_deg_lat = 111_320.0;
        let m_per_deg_lng = m_per_deg_lat * lat0.to_radians().cos();
        (0..points)
            .map(|i| {
                tracematch::GpsPoint::new(
                    lat0 + (start_index + i as f64) * spacing_m / m_per_deg_lat,
                    lng0 + east_m / m_per_deg_lng,
                )
            })
            .collect()
    }

    fn forced(
        track: &[tracematch::GpsPoint],
        line: &[tracematch::GpsPoint],
    ) -> Vec<tracematch::SectionPortion> {
        super::forced_portions("ride", track, line, &tracematch::SectionConfig::default())
    }

    /// Scenario: a ride on the line with 100 points of approach and run-out,
    /// forced to sections of 150, 222 and 300 m, on the line and 300 m east.
    /// Expected behaviour: one row whose ends sit within one point of the
    /// section's and whose distance is within 10 per cent of the section's.
    #[test]
    fn a_forced_ride_row_ends_where_the_section_ends() {
        let spacing = 11.1;
        let lead = 100;
        for section_m in [150.0_f64, 222.0, 300.0] {
            let points = (section_m / spacing).round() as usize + 1;
            for east_m in [0.0, 300.0] {
                let line = northbound(points, spacing, 0.0, lead as f64);
                let ride = northbound(points + 2 * lead, spacing, east_m, 0.0);

                let rows = forced(&ride, &line);

                let label = format!("{section_m} m section, {east_m} m east: {rows:?}");
                assert_eq!(rows.len(), 1, "{label}");
                let row = &rows[0];
                assert!((row.start_index as usize).abs_diff(lead) <= 1, "{label}");
                assert!(
                    (row.end_index as usize).abs_diff(lead + points) <= 1,
                    "{label}"
                );
                let section_len = tracematch::matching::calculate_route_distance(&line);
                assert!(
                    (row.distance_meters - section_len).abs() <= 0.1 * section_len,
                    "{label}"
                );
            }
        }
    }

    /// `(activity, sport, start_date, direction, lap_time, coverage)`.
    type Outing<'a> = (&'a str, &'a str, i64, &'a str, Option<f64>, f64);

    /// One section `s`, 1 km long, and the given outings on it. Only
    /// `records` hold a `section_pr` indicator.
    fn record_library(
        outings: &[Outing<'_>],
        records: &[&str],
    ) -> crate::persistence::PersistentEngine {
        let engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s', 'auto', 'S', 'Ride', '[]', 1000.0, 0, 1,
                    '2026-01-01T00:00:00Z', 46.0, 46.1, 7.0, 7.1)",
                [],
            )
            .unwrap();
        for (activity, sport, date, direction, lap_time, coverage) in outings {
            engine
                .db
                .execute(
                    "INSERT INTO activities (id, sport_type, min_lat, max_lat, min_lng,
                        max_lng, start_date)
                     VALUES (?1, ?2, 46.0, 46.1, 7.0, 7.1, ?3)",
                    rusqlite::params![activity, sport, date],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters, lap_time, coverage)
                     VALUES ('s', ?1, ?2, 0, 30, ?3, ?4, ?5)",
                    rusqlite::params![activity, direction, 1000.0 * coverage, lap_time, coverage],
                )
                .unwrap();
        }
        for activity in records {
            engine
                .db
                .execute(
                    "INSERT INTO activity_indicators (activity_id, indicator_type, target_id,
                        target_name, direction, lap_time, trend, computed_at)
                     VALUES (?1, 'section_pr', 's', 'S', 'same', 100.0, 1, 0)",
                    [activity],
                )
                .unwrap();
        }
        engine
    }

    fn latest_is_record(
        engine: &crate::persistence::PersistentEngine,
        sport: Option<&str>,
    ) -> bool {
        super::pooled::sections_where_latest_is_record(&engine.db, &["s"], sport).contains("s")
    }

    /// Scenario: a ride sets the record, then a walk clips part of the
    /// section, a ride is saved with no lap time and another ride crosses only
    /// a fifth of it, all later.
    /// Expected behaviour: none of those can hold a record, so the record ride
    /// is still the latest outing that counts and the row keeps its mark.
    #[test]
    fn outings_that_cannot_hold_a_record_do_not_take_the_mark_away() {
        let engine = record_library(
            &[
                ("ride1", "Ride", 1_000, "same", Some(120.0), 1.0),
                ("ride2", "Ride", 2_000, "same", Some(100.0), 1.0),
                ("walk", "Walk", 3_000, "partial", Some(400.0), 0.2),
                ("untimed", "Ride", 4_000, "same", None, 1.0),
                ("clip", "Ride", 5_000, "same", Some(20.0), 0.2),
            ],
            &["ride2"],
        );

        assert!(latest_is_record(&engine, None));
        assert!(latest_is_record(&engine, Some("Ride")));
    }

    /// Scenario: the latest ride is slower than an older one, and a run on
    /// the same ground after it sets the run record.
    /// Expected behaviour: with rides selected the row claims nothing, since
    /// the run is not a ride; with no sport selected the run is the latest
    /// outing and holds its record.
    #[test]
    fn the_mark_is_judged_within_the_selected_sport() {
        let engine = record_library(
            &[
                ("ride1", "Ride", 1_000, "same", Some(100.0), 1.0),
                ("ride2", "Ride", 2_000, "same", Some(120.0), 1.0),
                ("run1", "Run", 3_000, "same", Some(300.0), 1.0),
                ("run2", "Run", 4_000, "same", Some(280.0), 1.0),
            ],
            &["ride1", "run2"],
        );

        assert!(!latest_is_record(&engine, Some("Ride")));
        assert!(latest_is_record(&engine, Some("Run")));
        assert!(latest_is_record(&engine, None));
    }

    /// Scenario: an activity stored as a ride is retyped to a run by an edit
    /// that writes only its metrics row, and it is the only outing on the
    /// section and holds its record.
    /// Expected behaviour: filtered to Run the section has its time, its
    /// last date and its mark; filtered to Ride it has none of them.
    #[test]
    fn a_retyped_activity_counts_under_its_metrics_sport() {
        let engine = record_library(&[("a", "Ride", 1_000, "same", Some(100.0), 1.0)], &["a"]);
        engine
            .db
            .execute(
                "INSERT INTO activity_metrics
                 (activity_id, name, date, distance, moving_time, elapsed_time,
                  elevation_gain, sport_type) VALUES ('a', 'a', 1000, 0, 0, 0, 0, 'Run')",
                [],
            )
            .unwrap();

        let run = super::pooled::section_best_and_last(&engine.db, Some(&["s"]), Some("Run"));
        let ride = super::pooled::section_best_and_last(&engine.db, Some(&["s"]), Some("Ride"));

        assert_eq!(run.get("s"), Some(&(100.0, 1_000)));
        assert!(ride.is_empty());
        assert!(latest_is_record(&engine, Some("Run")));
        assert!(!latest_is_record(&engine, Some("Ride")));
    }

    /// Scenario: the DELETE behind a forced re-detect fails, after the config
    /// that provoked it has already been persisted.
    /// Expected behaviour: the evidence cache goes anyway, the processed set is
    /// left matching disk, and the clear is retried at the next detect.
    #[test]
    fn a_failed_processed_clear_drops_the_cache_and_is_retried() {
        let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
        engine
            .save_processed_activity_ids(&["a".to_string(), "b".to_string()])
            .unwrap();
        std::sync::Arc::make_mut(&mut engine.cache_folded_ids).insert("a".to_string());

        engine
            .db
            .execute("DROP TABLE processed_activities", [])
            .unwrap();
        engine.clear_processed_activity_ids();

        assert!(engine.processed_clear_pending());
        assert_eq!(engine.processed_activity_ids.len(), 2);
        assert_eq!(engine.evidence_cache_folded_count(), 0);

        engine
            .db
            .execute(
                "CREATE TABLE processed_activities (activity_id TEXT PRIMARY KEY)",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO processed_activities (activity_id) VALUES ('a'), ('b')",
                [],
            )
            .unwrap();

        engine.retry_pending_processed_clear();

        assert!(!engine.processed_clear_pending());
        assert!(engine.processed_activity_ids.is_empty());
        let remaining: i64 = engine
            .db
            .query_row("SELECT COUNT(*) FROM processed_activities", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(remaining, 0);
    }

    /// Scenario: an eviction names ids in each combination of processed and
    /// folded into the evidence cache, as the ingest path does for new adds.
    /// Expected behaviour: the cache drops when any id was processed or
    /// folded, and stays warm for ids in neither or for an empty list.
    #[test]
    fn eviction_drops_the_evidence_cache_only_for_ids_it_holds() {
        let cases: [(&str, &[&str], bool, bool, bool); 5] = [
            ("processed and folded", &["a"], true, true, false),
            ("folded, not processed", &["a"], false, true, false),
            ("processed, not folded", &["a"], true, false, false),
            ("neither", &["a"], false, false, true),
            ("empty list", &[], true, true, true),
        ];
        for (name, ids, processed, folded, kept) in cases {
            let mut engine = crate::persistence::PersistentEngine::in_memory().unwrap();
            if processed {
                engine
                    .save_processed_activity_ids(&["a".to_string()])
                    .unwrap();
                engine.processed_activity_ids.insert("a".to_string());
            }
            engine.evidence_cache_folded_count();
            if folded {
                std::sync::Arc::make_mut(&mut engine.cache_folded_ids).insert("a".to_string());
            }
            // A bystander folded id proves the cache is kept, not just empty.
            std::sync::Arc::make_mut(&mut engine.cache_folded_ids).insert("other".to_string());
            let ids: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
            engine.evict_processed_activity_ids(&ids);
            let kept_now = engine.evidence_cache_folded_count() > 0;
            assert_eq!(kept_now, kept, "{name}");
        }
    }
}

/// Every traversal of a section line by one activity, counted the way
/// detection counts it, so an attached row and a detected row agree.
pub(crate) fn compute_section_portions(
    activity_id: &str,
    track: &[tracematch::GpsPoint],
    section_polyline: &[tracematch::GpsPoint],
    config: &tracematch::SectionConfig,
) -> Vec<tracematch::SectionPortion> {
    tracematch::track_portions(activity_id, track, section_polyline, config)
}

/// How far past the proximity threshold a ride the athlete attached by hand
/// may sit: they have asserted it passes the section, so the bar relaxes.
pub(crate) const FORCED_PROXIMITY_FACTOR: f64 = 2.5;

/// How near a custom section's line an auto section's must lie, in metres,
/// to count as covered by it.
pub(crate) const SUPERSEDE_PROXIMITY_M: f64 = 50.0;

/// The fraction of an auto section's length that must lie within
/// [`SUPERSEDE_PROXIMITY_M`] of a custom section for the custom one to
/// replace it.
pub(crate) const SUPERSEDE_OVERLAP: f64 = 0.8;

/// Every traversal of a section line by a ride the athlete attached by hand,
/// cut by the pass matcher with the relaxed bar as its lateral tolerance. The attach, every junction rebuild that re-cuts the
/// ride and the scan that offers it all cut here, so what the scan offers is
/// what the attach writes and what a rebuild keeps.
pub(crate) fn forced_portions(
    activity_id: &str,
    track: &[tracematch::GpsPoint],
    section_polyline: &[tracematch::GpsPoint],
    config: &tracematch::SectionConfig,
) -> Vec<tracematch::SectionPortion> {
    // The matcher counts a pass within the ground tolerance plus its lateral
    // tolerance of the line, so the lateral tolerance is the relaxed bar less
    // the ground tolerance. It trims each pass to the line's ends itself.
    let lateral_m =
        config.proximity_threshold * FORCED_PROXIMITY_FACTOR - tracematch::sections::GROUND_TOL_M;
    match tracematch::PreparedLine::with_lateral_tolerance(section_polyline, config, lateral_m) {
        Some(line) => line.portions(activity_id, track),
        None => Vec::new(),
    }
}

/// How far off a section line the strict cut finds a pass: the padding its
/// own bounds test grows the line by.
pub(crate) fn strict_reach_m(config: &tracematch::SectionConfig) -> f64 {
    config.proximity_threshold
}

/// How far off a section line [`forced_portions`] finds a pass. Its bounds
/// test pads by the larger of the threshold and its lateral tolerance, and
/// that tolerance sits below the relaxed bar.
pub(crate) fn forced_reach_m(config: &tracematch::SectionConfig) -> f64 {
    config.proximity_threshold * FORCED_PROXIMITY_FACTOR
}

/// Whether a track spanning `track` comes within `reach_m` of `line`'s box.
///
/// A cut builds the line's matcher and index before its own bounds test, so
/// a caller holding many sections asks this first and cuts only those it
/// admits. The box is never narrower than the cut's: a degree of latitude is
/// taken as shorter than it is, and a degree of longitude at the line's
/// pole-most latitude, where it is shortest. A section refused here is one
/// the cut would have found no pass on.
pub(crate) fn may_reach(track: &tracematch::Bounds, line: &[GpsPoint], reach_m: f64) -> bool {
    let Some(line) = tracematch::Bounds::from_points(line) else {
        return false;
    };
    let pole = line.min_lat.abs().max(line.max_lat.abs());
    let d_lat = reach_m / 110_000.0;
    let d_lng = reach_m / (111_320.0 * pole.to_radians().cos()).max(1.0);
    track.max_lat >= line.min_lat - d_lat
        && track.min_lat <= line.max_lat + d_lat
        && track.max_lng >= line.min_lng - d_lng
        && track.min_lng <= line.max_lng + d_lng
}

/// Pair every summary with each sport that travels it, most travelled first.
///
/// One pass over a list the caller already holds. Asking the database per
/// sport, which is what the insights bundle used to do, re-runs the whole
/// summary query once per sport and discards every row belonging to the other
/// thirteen: measured at a third of a 15 ms bundle on a 152-section library.
///
/// `min_outings` is the returning floor. A PR slot is earned by coming back,
/// so a section travelled once does not hold one however fast the pass was.
pub fn summaries_by_sport(
    summaries: &[SectionSummary],
    sports: &[String],
    min_outings: u32,
) -> Vec<(String, SectionSummary)> {
    let mut paired: Vec<(String, SectionSummary)> = sports
        .iter()
        .flat_map(|sport| {
            summaries
                .iter()
                .filter(|s| PersistentEngine::summary_covers_sport(s, sport))
                .filter(|s| s.activity_count >= min_outings)
                .map(move |s| (sport.clone(), s.clone()))
        })
        .collect();
    paired.sort_by_key(|(_, s)| std::cmp::Reverse(s.visit_count));
    paired
}

pub(crate) mod pooled {
    use rusqlite::types::Type;
    use rusqlite::{Connection, params};

    use super::{FrequentSection, SectionPortion};
    use crate::sections::Section;

    use crate::persistence::PersistentEngine;
    use crate::persistence::schema_info;

    /// The detection method that cut the stored catalogue.
    pub(crate) fn catalogue_detection_method(conn: &Connection) -> Option<String> {
        schema_info::get(conn, super::CATALOGUE_METHOD_KEY)
            .ok()
            .flatten()
    }

    /// The sports a sport chip covers, as the JSON array the figure queries
    /// match against: the chip's family, so a trail run counts under Run, as
    /// it does in the routes list. `None` is no chip.
    pub(crate) fn sport_family_json(sport: Option<&str>) -> Option<String> {
        sport.map(|sport| {
            serde_json::to_string(&crate::sport::family_of(sport)).unwrap_or_else(|_| "[]".into())
        })
    }

    /// Sections whose latest outing that could hold a record does hold one.
    /// The candidates are the ones the record pass judges: complete, timed
    /// traversals, in `sport` when one is selected, so a later fragment, an
    /// untimed pass or another sport's outing neither takes the mark away nor
    /// lends it.
    pub(crate) fn sections_where_latest_is_record(
        conn: &Connection,
        section_ids: &[&str],
        sport: Option<&str>,
    ) -> std::collections::HashSet<String> {
        if section_ids.is_empty() {
            return std::collections::HashSet::new();
        }
        let placeholders = crate::persistence::sql::question_marks(section_ids.len());
        let sport_param = section_ids.len() + 1;
        let sport = sport_family_json(sport);
        let query = format!(
            "SELECT DISTINCT ai.target_id
             FROM activity_indicators ai
             WHERE ai.indicator_type = 'section_pr'
               AND ai.target_id IN ({placeholders})
               AND ai.activity_id = (
                 SELECT sa.activity_id
                 FROM section_activities sa
                 JOIN activities a ON a.id = sa.activity_id
                 LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                 JOIN sections s ON s.id = sa.section_id
                 WHERE sa.section_id = ai.target_id
                   AND sa.excluded = 0
                   AND sa.lap_time IS NOT NULL
                   AND (?{sport_param} IS NULL OR {activity_sport} IN (SELECT value FROM json_each(?{sport_param})))
                   {complete}
                 ORDER BY a.start_date DESC, sa.activity_id DESC
                 LIMIT 1
               )",
            activity_sport = crate::persistence::records::activity_sport_sql(),
            complete = crate::persistence::records::complete_traversal_clause("sa", "s"),
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return std::collections::HashSet::new();
        };
        let mut params: Vec<&dyn rusqlite::types::ToSql> = section_ids
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();
        params.push(&sport);
        stmt.query_map(params.as_slice(), |row| row.get::<_, String>(0))
            .map(|rows| rows.filter_map(Result::ok).collect())
            .unwrap_or_default()
    }

    /// Each section's fastest timed pass and the start of its newest, over the
    /// complete, timed, included traversals, in `sport` when one is selected.
    /// `section_ids` of `None` reads every section. A section with no such
    /// pass is absent.
    pub(crate) fn section_best_and_last(
        conn: &Connection,
        section_ids: Option<&[&str]>,
        sport: Option<&str>,
    ) -> std::collections::HashMap<String, (f64, i64)> {
        let mut out = std::collections::HashMap::new();
        let scope = match section_ids {
            Some([]) => return out,
            Some(ids) => format!(
                "AND sa.section_id IN ({})",
                crate::persistence::sql::question_marks(ids.len())
            ),
            None => String::new(),
        };
        let sport_param = section_ids.map_or(0, <[&str]>::len) + 1;
        let sport = sport_family_json(sport);
        let query = format!(
            "SELECT sa.section_id, MIN(sa.lap_time), MAX(a.start_date)
             FROM section_activities sa
             JOIN activities a ON a.id = sa.activity_id
             LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
             JOIN sections s ON s.id = sa.section_id
             WHERE sa.excluded = 0
               AND sa.lap_time IS NOT NULL
               {scope}
               AND (?{sport_param} IS NULL OR {activity_sport} IN (SELECT value FROM json_each(?{sport_param})))
               {complete}
             GROUP BY sa.section_id",
            activity_sport = crate::persistence::records::activity_sport_sql(),
            complete = crate::persistence::records::complete_traversal_clause("sa", "s"),
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return out;
        };
        let mut params: Vec<&dyn rusqlite::types::ToSql> = section_ids
            .unwrap_or(&[])
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();
        params.push(&sport);
        if let Ok(rows) = stmt.query_map(params.as_slice(), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, i64>(2)?,
            ))
        }) {
            for (id, best, last) in rows.flatten() {
                out.insert(id, (best, last));
            }
        }
        out
    }

    /// Stored catalogue rows and their portions, narrowed by sport and distinct
    /// outings. A pin exempts only the outing floor, never the sport filter.
    pub(crate) fn catalogue_section_rows(
        conn: &Connection,
        sport_type: Option<&str>,
        min_visits: Option<u32>,
    ) -> Vec<(Section, Vec<SectionPortion>)> {
        let sport = crate::persistence::records::activity_sport_sql();
        let Ok(mut stmt) = conn.prepare(&format!(
            "SELECT s.id FROM sections s
             WHERE s.section_type IN ('auto', 'custom')
               AND s.disabled = 0 AND s.superseded_by IS NULL
               AND (?1 IS NULL OR EXISTS (
                    SELECT 1 FROM section_activities sa
                    JOIN activities a ON a.id = sa.activity_id
                    LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                    WHERE sa.section_id = s.id AND sa.excluded = 0
                      AND {sport} = ?1
               ))
               AND (?2 = 0 OR EXISTS (SELECT 1 FROM section_pins p WHERE p.section_id = s.id)
                    OR (SELECT COUNT(DISTINCT sa.activity_id)
                        FROM section_activities sa
                        JOIN activities a ON a.id = sa.activity_id
                        LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                        WHERE sa.section_id = s.id AND sa.excluded = 0
                          AND (?1 IS NULL OR {sport} = ?1)) >= ?2)
             ORDER BY s.id"
        )) else {
            return Vec::new();
        };
        let ids: Vec<String> = stmt
            .query_map(params![sport_type, min_visits.unwrap_or(0)], |row| {
                row.get(0)
            })
            .map(|rows| rows.filter_map(Result::ok).collect())
            .unwrap_or_default();
        ids.into_iter()
            .filter_map(|id| {
                let section = super::queries::pooled::section_raw(conn, &id)?;
                Some((section, section_portions(conn, &id)))
            })
            .collect()
    }

    /// The frequent-section view of the same stored catalogue rows.
    pub(crate) fn catalogue_sections(
        conn: &Connection,
        sport_type: Option<&str>,
        min_visits: Option<u32>,
    ) -> Vec<FrequentSection> {
        catalogue_section_rows(conn, sport_type, min_visits)
            .into_iter()
            .map(|(section, portions)| to_frequent(section, portions))
            .collect()
    }

    /// How many stored activities have never been through a detect, counted
    /// against the persisted processed set.
    pub(crate) fn activities_awaiting_detection(conn: &Connection) -> rusqlite::Result<u64> {
        conn.query_row(
            "SELECT COUNT(*) FROM activities
             WHERE id NOT IN (SELECT activity_id FROM processed_activities)",
            [],
            |row| row.get::<_, i64>(0).map(|n| n.max(0) as u64),
        )
    }

    /// Whether one activity stores a track, and whether that track has been
    /// through a detect, in that order.
    pub(crate) fn activity_detection_state(
        conn: &Connection,
        activity_id: &str,
    ) -> rusqlite::Result<(bool, bool)> {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM activities WHERE id = ?1),
                    EXISTS(SELECT 1 FROM processed_activities WHERE activity_id = ?1)",
            [activity_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
    }

    /// Ids of the shown sections the user has pinned, sorted. A hidden section
    /// keeps its pin, so showing it again returns the line the athlete chose,
    /// but detection and the preview must not freeze a line that is hidden.
    pub(crate) fn pinned_section_ids(conn: &Connection) -> Vec<String> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT p.section_id FROM section_pins p
             WHERE NOT EXISTS (SELECT 1 FROM sections s
                               WHERE s.id = p.section_id AND s.disabled = 1)
             ORDER BY p.section_id",
        ) else {
            return Vec::new();
        };
        stmt.query_map([], |row| row.get::<_, String>(0))
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default()
    }

    /// One section's line as flat `[lat, lng, lat, lng, ...]`, or empty when
    /// the section is absent or its line will not decode.
    pub(crate) fn section_polyline(conn: &Connection, section_id: &str) -> Vec<f64> {
        match super::geometry::stored_line(conn, section_id) {
            Ok(points) => points
                .iter()
                .flat_map(|p| [p.latitude, p.longitude])
                .collect(),
            Err(e) => {
                log::error!("veloqrs: get_section_polyline decode error for {section_id}: {e}");
                Vec::new()
            }
        }
    }

    #[cfg(test)]
    thread_local! {
        /// How many overlays this thread has built, each a decode and re-encode
        /// of every line in it.
        pub(crate) static MAP_SECTION_BUILDS: std::cell::Cell<usize> =
            const { std::cell::Cell::new(0) };
    }

    /// [`PersistentEngine::get_map_sections`] on a connection. `names` is the
    /// corridor-name overlay: the engine passes its cached map, a pooled reader
    /// `named::pooled::overlay_names`.
    pub(crate) fn map_sections(
        conn: &Connection,
        sport_type: Option<&str>,
        min_visits: Option<u32>,
        names: &std::collections::BTreeMap<String, String>,
    ) -> Vec<crate::FfiMapSection> {
        #[cfg(test)]
        MAP_SECTION_BUILDS.with(|builds| builds.set(builds.get() + 1));
        let mut summaries =
            super::queries::pooled::section_summaries_filtered(conn, None, true, names);
        if let Some(sport) = sport_type {
            summaries.retain(|s| PersistentEngine::summary_covers_sport(s, sport));
        }
        // Outings, not passes, counted in the filtered sport, and a pin exempts
        // the floor: the same rule `get_sections_filtered` applies, so the
        // map's overlay does not change which sections it shows. With no floor
        // there is nothing to count.
        if let Some(min_visits) = min_visits.filter(|&min| min > 0) {
            let supported =
                super::queries::pooled::supported_section_ids(conn, sport_type, min_visits);
            summaries.retain(|s| supported.contains(&s.id));
        }
        if summaries.is_empty() {
            return Vec::new();
        }

        let ids: Vec<&str> = summaries.iter().map(|s| s.id.as_str()).collect();
        let mut polylines = section_polylines(conn, &ids);
        let mut last_dates = section_last_dates(conn);

        summaries
            .into_iter()
            .filter_map(|summary| {
                // A section whose line will not decode has nothing to draw, and
                // the map skipped it anyway once it counted the points.
                let encoded_polyline = polylines.remove(&summary.id)?;
                if encoded_polyline.is_empty() {
                    return None;
                }
                let name = summary
                    .name
                    .clone()
                    .or_else(|| names.get(&summary.id).cloned());
                let last_date = last_dates.remove(&summary.id);
                Some(crate::FfiMapSection {
                    id: summary.id,
                    name,
                    sport_types: summary.sport_types,
                    visit_count: summary.visit_count,
                    distance_meters: summary.distance_meters,
                    klass: summary.klass,
                    max_grade_percent: summary.max_grade_percent,
                    last_date,
                    encoded_polyline,
                })
            })
            .collect()
    }

    /// The start of each section's newest traversal, in one statement: the
    /// included, complete passes `visit_count` counts, dated by their
    /// activity. A section with none has no entry.
    pub(crate) fn section_last_dates(conn: &Connection) -> std::collections::HashMap<String, f64> {
        read_last_dates(conn, "", &[])
    }

    /// One section's newest traversal, by the same rule as `section_last_dates`.
    pub(crate) fn section_last_date(conn: &Connection, section_id: &str) -> Option<f64> {
        read_last_dates(conn, " AND sa.section_id = ?", &[&section_id]).remove(section_id)
    }

    fn read_last_dates(
        conn: &Connection,
        extra_filter: &str,
        params: &[&dyn rusqlite::ToSql],
    ) -> std::collections::HashMap<String, f64> {
        let query = format!(
            "SELECT sa.section_id, MAX(am.date)
             FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             JOIN activity_metrics am ON am.activity_id = sa.activity_id
             WHERE sa.excluded = 0{}{extra_filter}
             GROUP BY sa.section_id",
            crate::persistence::records::complete_traversal_clause("sa", "s")
        );
        let read = || -> rusqlite::Result<std::collections::HashMap<String, f64>> {
            conn.prepare(&query)?
                .query_map(params, |row| {
                    Ok((row.get(0)?, row.get::<_, i64>(1)? as f64))
                })?
                .collect()
        };
        read().unwrap_or_else(|error| {
            log::warn!("veloqrs: [sections] last dates unreadable: {error}");
            std::collections::HashMap::new()
        })
    }

    /// Every named section's line in one query, encoded as it leaves the
    /// engine. The map asks for a whole catalogue of them, so this is one
    /// statement rather than a read per section.
    pub(crate) fn section_polylines(
        conn: &Connection,
        section_ids: &[&str],
    ) -> std::collections::HashMap<String, Vec<u8>> {
        use std::collections::HashMap;
        if section_ids.is_empty() {
            return HashMap::new();
        }

        let placeholders = crate::persistence::sql::question_marks(section_ids.len());
        let query = format!(
            "SELECT id, polyline_blob, polyline_json, representative_activity_id,
                    rep_start_index, rep_end_index, rep_reversed
             FROM sections WHERE id IN ({})",
            placeholders
        );

        let mut stmt = match conn.prepare(&query) {
            Ok(s) => s,
            Err(e) => {
                log::error!("veloqrs: [sections] batch section polyline query failed: {e}");
                return HashMap::new();
            }
        };

        let params: Vec<&dyn rusqlite::types::ToSql> = section_ids
            .iter()
            .map(|id| id as &dyn rusqlite::types::ToSql)
            .collect();

        stmt.query_map(params.as_slice(), |row| {
            let section_id: String = row.get(0)?;
            let polyline_blob: Option<Vec<u8>> = row.get(1)?;
            let polyline_json: Option<String> = row.get(2)?;
            let rep: Option<String> = row.get(3)?;
            let rep_start: Option<u32> = row.get(4)?;
            let rep_end: Option<u32> = row.get(5)?;
            let rep_reversed: bool = row.get(6)?;
            let points = super::geometry::line(
                conn,
                polyline_blob.as_deref(),
                polyline_json.as_deref(),
                super::geometry::reference(rep.as_deref(), rep_start, rep_end, rep_reversed),
            )
            .unwrap_or_default();
            Ok((
                section_id,
                crate::persistence::codec::encode_polyline(&points),
            ))
        })
        .ok()
        .map(|iter| iter.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    }

    pub(crate) fn section_portions(conn: &Connection, section_id: &str) -> Vec<SectionPortion> {
        let mut stmt = match conn.prepare(
            "SELECT sa.activity_id, sa.direction, sa.start_index, sa.end_index, sa.distance_meters
             FROM section_activities sa
             WHERE sa.section_id = ? AND sa.excluded = 0
             ORDER BY sa.start_index",
        ) {
            Ok(s) => s,
            Err(e) => {
                log::error!(
                    "veloqrs: [PersistentEngine] section_portions query failed for {}: {}",
                    section_id,
                    e
                );
                return Vec::new();
            }
        };
        stmt.query_map(params![section_id], |row| {
            Ok(SectionPortion {
                activity_id: row.get(0)?,
                direction: {
                    let s: String = row.get(1)?;
                    s.parse().map_err(|_| {
                        rusqlite::Error::FromSqlConversionFailure(
                            1,
                            Type::Text,
                            Box::new(std::fmt::Error),
                        )
                    })?
                },
                start_index: row.get(2)?,
                end_index: row.get(3)?,
                distance_meters: row.get(4)?,
            })
        })
        .map(|iter| iter.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
    }

    /// One stored section as the detail screens want it: the row, its
    /// junction portions, and nothing the engine holds in memory. Lifted out
    /// of `get_section_by_id` so the pooled read and the lock-holding one
    /// cannot build a different record from the same row.
    pub(crate) fn to_frequent(section: Section, portions: Vec<SectionPortion>) -> FrequentSection {
        FrequentSection {
            id: section.id,
            name: section.name,
            sport_type: section.sport_type,
            polyline: section.polyline,
            representative_activity_id: section.representative_activity_id.unwrap_or_default(),
            representative_range: section.representative_range,
            representative_reversed: section.representative_reversed,
            activity_ids: section.activity_ids,
            activity_portions: portions,
            visit_count: section.visit_count,
            distance_meters: section.distance_meters,
            activity_traces: std::collections::HashMap::new(),
            confidence: section.confidence.unwrap_or(0.0),
            observation_count: section.observation_count.unwrap_or(0),
            average_spread: section.average_spread.unwrap_or(0.0),
            point_density: section.point_density.unwrap_or_default(),
            scale: section.scale,
            is_user_defined: section.is_user_defined,
            stability: section.stability.unwrap_or(0.0),
            elevation_gain_m: section.elevation_gain_m,
            avg_grade_percent: section.avg_grade_percent,
            version: section.version.unwrap_or(1),
            updated_at: section.updated_at,
            created_at: Some(section.created_at),
            enrichment: tracematch::Enrichment {
                elevation_gain_m: section.elevation_gain_m,
                avg_grade_percent: section.avg_grade_percent,
                elevation_loss_m: section.elevation_loss_m,
                max_grade_percent: section.max_grade_percent,
                straightness: section.straightness,
                klass: section
                    .klass
                    .as_deref()
                    .and_then(tracematch::SectionClass::parse),
                is_lift: section.is_lift,
            },
            rank: section.rank_score.map(|score| tracematch::RankFeatures {
                score,
                sport_score: section.sport_rank_score.unwrap_or(score),
                ..Default::default()
            }),
        }
    }
}
