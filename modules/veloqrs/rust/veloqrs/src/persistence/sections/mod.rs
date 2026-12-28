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
#[path = "tests/demo_arrivals.rs"]
mod demo_arrivals_tests;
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
pub(crate) mod ledger_fill;
pub(crate) mod line_elevation;
pub(crate) mod measures;
mod memory;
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
pub(crate) mod pooled;
pub(crate) mod preview;
mod processed;
pub(crate) mod progress;
pub(crate) mod queries;
pub(crate) mod ranking;
pub(crate) mod retired_map;
#[cfg(test)]
#[path = "tests/save_backstop.rs"]
mod save_backstop_tests;
pub(crate) mod scatter_focus;
pub(crate) mod track_pool;
#[cfg(test)]
#[path = "tests/watch_follow.rs"]
mod watch_follow_tests;
pub(crate) mod waiting;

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
/// Member tracks read to count the passes on each line of a moved section,
/// on this thread, for the tests that pin that a quiet change reads none.
#[cfg(feature = "counters")]
#[doc(hidden)]
pub use identity::line_support_tracks_read;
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
pub const DETECTOR_REVISION: u32 = 13;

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

/// What a section held before a detect's write takes its rows: its passes,
/// and its records for a line the detect adopts. Read before the wipe, so its
/// ledger row counts what joined and left and a moved record gets its row.
#[derive(Default)]
pub(super) struct SectionPrior {
    pub(super) members: changes::Members,
    pub(super) records: Option<history::SectionRecords>,
}

impl SectionPrior {
    /// The section as its rows stand on `conn`, records included.
    pub(super) fn read_on(conn: &rusqlite::Connection, section_id: &str) -> SqlResult<Self> {
        Ok(Self {
            members: changes::members_on(conn, section_id)?,
            records: Some(history::current_prs_on(conn, section_id)),
        })
    }
}

/// The passes of a section a registry holds, by activity.
fn members_of(section: &FrequentSection) -> changes::Members {
    let mut members = changes::Members::new();
    for portion in &section.activity_portions {
        *members.entry(portion.activity_id.clone()).or_default() += 1;
    }
    members
}

/// The activities on `section`'s line and no other, as its saved passes have
/// them. A section not saved yet falls back to its detected members. The
/// ledger's writer caps the list and counts it.
fn activities_on_line(
    conn: &rusqlite::Connection,
    section: &FrequentSection,
) -> SqlResult<Vec<String>> {
    let saved: Vec<String> = changes::members_on(conn, &section.id)?
        .into_keys()
        .collect();
    if !saved.is_empty() {
        return Ok(saved);
    }
    Ok(section.activity_ids.clone())
}

/// Version the line a detect adopted outright and store its `recut` row
/// through the ledger's writer. A section whose outgoing extent has no version
/// yet gets one first, so the ledger holds both sides of the change.
///
/// `support` is what the replay counted on each line when the adoption is
/// told, and is stored with the row.
fn write_adoption_on(
    conn: &rusqlite::Connection,
    section: &FrequentSection,
    outgoing: &OutgoingShape,
    names: Option<&std::collections::BTreeMap<String, String>>,
    prior: Option<&SectionPrior>,
    support: Option<&identity::LineSupport>,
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
    let mut details = serde_json::json!({
        "reason": "adopted",
        "from_distance_m": outgoing.distance_meters,
        "to_distance_m": section.distance_meters,
        "from_reference": outgoing.reference.as_ref().map(|r| r.0.as_str()),
        "to_reference": section_reference(section).map(|r| r.0),
    });
    if let Some(records) = prior.and_then(|prior| prior.records.as_ref()) {
        details["prs"] = history::prs_json(records);
    }
    let on_line = activities_on_line(conn, section)?;
    if !on_line.is_empty() {
        details["around"] = serde_json::json!(on_line);
        details[history::AROUND_JUDGED] = true.into();
    }
    if let (Some(support), Some(stored)) = (support, details.as_object_mut()) {
        support.write_into(stored);
    }
    let details = details.to_string();
    changes::write_change_on(
        conn,
        changes::ChangeDraft::new(&section.id, "recut", changes::Actor::Detector)
            .details(Some(details.clone()))
            .version(Some(version))
            .lines(&before, &section.polyline)
            .names(names)
            .members_before(prior.map(|prior| &prior.members)),
    )?;
    // The snapshot was taken before the write rewrote the passes, so a record
    // the new line moved is told beside the re-cut.
    if prior.is_some_and(|prior| prior.records.is_some()) {
        history::record_pr_rebase_on(conn, &section.id, Some(&details))?;
    }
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

    // Section name migration and management methods live in `naming.rs`.

    // ========================================================================
    // Sections (Background Detection)
    // ========================================================================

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
        self.save_sections_over(
            events,
            &std::collections::BTreeMap::new(),
            &identity::CutEnds::new(),
            &[],
            None,
        )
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
    /// beside its changes. `adoptions` is what the replay counted for each
    /// told adoption, by real id.
    pub(super) fn save_sections_over(
        &mut self,
        events: &[identity::SectionLifecycleEvent],
        adoptions: &std::collections::BTreeMap<String, identity::LineSupport>,
        ends: &identity::CutEnds,
        prior: &[Arc<FrequentSection>],
        run: Option<&catalogue::CatalogueRun<'_>>,
    ) -> SqlResult<()> {
        self.apply_lift_intents_to_memory()?;
        self.anchor_unranged_sections();
        let unchanged = self.held_since(prior);
        self.restate_unsaved_lines(&unchanged)?;
        let skipped = self.write_catalogue(events, adoptions, ends, true, &unchanged, run)?;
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
    /// folded into the evidence cache, as the ingest path does for new adds,
    /// beside a bystander the cache also folded.
    /// Expected behaviour: the cache is kept every time, the bystander still
    /// folded, and an evicted id is no longer folded.
    #[test]
    fn eviction_takes_out_of_the_evidence_cache_only_the_ids_it_names() {
        let cases: [(&str, &[&str], bool, bool); 5] = [
            ("processed and folded", &["a"], true, true),
            ("folded, not processed", &["a"], false, true),
            ("processed, not folded", &["a"], true, false),
            ("neither", &["a"], false, false),
            ("empty list", &[], true, true),
        ];
        for (name, ids, processed, folded) in cases {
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
            std::sync::Arc::make_mut(&mut engine.cache_folded_ids).insert("other".to_string());
            let ids: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
            engine.evict_processed_activity_ids(&ids);
            let (_, folded_now) = engine.evidence_cache();
            assert!(folded_now.contains("other"), "{name}: the bystander stays");
            assert_eq!(
                folded_now.contains("a"),
                folded && ids.is_empty(),
                "{name}: an evicted id is no longer folded"
            );
        }
    }

    /// One sync's detect and apply, the cache adopted as the poll path does.
    fn detect_and_apply(engine: &mut crate::persistence::PersistentEngine) {
        let handle = engine.detect_sections_background();
        let (main, cache) = handle.recv_state_with_cache();
        let (sections, processed) = match main {
            crate::persistence::WorkerPoll::Ready(v) => v,
            _ => panic!("the detection worker did not answer"),
        };
        engine
            .apply_sections_with_cache(sections, cache)
            .expect("apply");
        engine
            .save_processed_activity_ids(&processed)
            .expect("save processed");
    }

    const WEST: [&str; 3] = ["west-1", "west-2", "west-3"];
    const EAST: [&str; 3] = ["east-1", "east-2", "east-3"];

    /// Three rides on each of two grounds about 130 km apart, stored and
    /// detected once.
    fn two_grounds(dir: &tempfile::TempDir) -> crate::persistence::PersistentEngine {
        let mut engine = crate::persistence::PersistentEngine::new(
            dir.path().join("two-grounds.db").to_str().unwrap(),
        )
        .expect("engine");
        let line = |lat: f64, lng: f64| -> Vec<tracematch::GpsPoint> {
            (0..200)
                .map(|i| tracematch::GpsPoint::new(lat + f64::from(i) * 0.000_1, lng))
                .collect()
        };
        for (day, (id, track)) in WEST
            .iter()
            .map(|id| (*id, line(46.0, 7.0)))
            .chain(EAST.iter().map(|id| (*id, line(47.0, 8.5))))
            .enumerate()
        {
            engine
                .add_activity(id.to_string(), track, "Ride".to_string())
                .expect("add_activity");
            engine
                .update_activity_metadata(
                    id,
                    Some(1_767_225_600 + day as i64 * 30 * 86_400),
                    None,
                    None,
                    None,
                )
                .expect("update_activity_metadata");
        }
        detect_and_apply(&mut engine);
        assert_eq!(engine.evidence_cache_folded_count(), 6);
        assert_eq!(engine.evidence_cache_dirty_clusters(), 0);
        engine
    }

    /// Scenario: a detect folds two grounds about 130 km apart, three rides
    /// on each, then one ride on the first ground is removed.
    /// Expected behaviour: the second ground's rides are still folded, the
    /// first ground owes a cut, and the next detect plans only the two rides
    /// left there; once it has run the cache folds the five rides left and
    /// owes nothing.
    #[test]
    fn removing_one_ride_keeps_the_other_ground_folded() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let mut engine = two_grounds(&dir);

        engine.remove_activity("west-1").expect("remove_activity");

        let (_, folded) = engine.evidence_cache();
        for id in EAST.iter().chain(&WEST[1..]) {
            assert!(folded.contains(*id), "{id} is still folded");
        }
        assert!(!folded.contains("west-1"), "the removed ride is not");
        assert!(
            engine.evidence_cache_dirty_clusters() > 0,
            "the ground it left owes a cut"
        );
        assert!(engine.detection_owed(), "the removal owes a detect");

        let pool = engine.detect_pool_ids();
        let (cache, folded) = engine.evidence_cache();
        let plan = super::detection::plan_pool(
            &pool,
            folded,
            cache,
            &std::collections::HashMap::new(),
            &tracematch::SectionConfig::default(),
        );
        assert_eq!(
            plan,
            Some(vec!["west-2".to_string(), "west-3".to_string()]),
            "the next detect reads only the rides left on the ground that owes a cut"
        );

        detect_and_apply(&mut engine);
        assert_eq!(engine.evidence_cache_folded_count(), 5);
        assert_eq!(engine.evidence_cache_dirty_clusters(), 0);
        assert!(!engine.detection_owed());
    }

    /// Scenario: every ride on one of two detected grounds is removed, with
    /// no detect between the removals.
    /// Expected behaviour: the emptied ground still owes a cut, the next
    /// detect plans no track at all yet still runs, and after it no section
    /// stands on that ground while the other ground keeps its sections.
    #[test]
    fn removing_a_whole_ground_takes_its_sections_out_reading_no_track() {
        let _serial = crate::test_globals::serial_global_state();
        let dir = tempfile::TempDir::new().expect("tempdir");
        let mut engine = two_grounds(&dir);
        let on = |engine: &crate::persistence::PersistentEngine, ground: &[&str]| {
            engine
                .get_sections()
                .iter()
                .filter(|s| !s.is_user_defined)
                .filter(|s| {
                    s.activity_ids
                        .iter()
                        .any(|id| ground.contains(&id.as_str()))
                })
                .count()
        };
        assert!(on(&engine, &WEST) > 0, "the west ground holds a section");
        let east_sections = on(&engine, &EAST);
        assert!(east_sections > 0, "so does the east");

        for id in WEST {
            engine.remove_activity(id).expect("remove_activity");
        }
        assert!(
            engine.evidence_cache_dirty_clusters() > 0,
            "the emptied ground owes a cut"
        );
        let pool = engine.detect_pool_ids();
        let (cache, folded) = engine.evidence_cache();
        let plan = super::detection::plan_pool(
            &pool,
            folded,
            cache,
            &std::collections::HashMap::new(),
            &tracematch::SectionConfig::default(),
        );
        assert_eq!(plan, Some(Vec::new()), "no track is left to read");

        detect_and_apply(&mut engine);
        assert_eq!(engine.evidence_cache_dirty_clusters(), 0);
        assert_eq!(engine.evidence_cache_folded_count(), 3);
        let standing: Vec<&str> = engine
            .get_sections()
            .iter()
            .filter(|s| !s.is_user_defined)
            .flat_map(|s| s.activity_ids.iter().map(String::as_str))
            .collect();
        assert!(
            standing.iter().all(|id| EAST.contains(id)),
            "no section names a removed ride: {standing:?}"
        );
        assert_eq!(
            on(&engine, &EAST),
            east_sections,
            "the east keeps its sections"
        );
        assert!(!engine.detection_owed());
    }
}

/// What [`PersistentEngine::write_eviction`] wrote, for
/// [`PersistentEngine::publish_eviction`] to put in memory after the commit.
pub(crate) struct Eviction {
    ids: Vec<String>,
    /// The ids the evidence cache had folded and no longer holds.
    taken: Vec<String>,
    /// The evidence cache and its folded shadow with the evicted ids taken
    /// out, and whether the stored row holds them; `None` when the cache
    /// folded none of the ids.
    cache: Option<(Arc<crate::SectionEvidenceCache>, Arc<HashSet<String>>, bool)>,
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
