//! Assign-once section identity: the stateful half of the identity layer.
//!
//! tracematch emits GROUND (sections with throwaway positional ids that
//! renumber on every detect). This layer owns the id over time: an
//! content id from the sport and heart cell, assigned once and carried forward
//! (or a clock `s_<ts>__<seq>` id for a section with no line),
//! plus the hysteresis debounce that stops a single add flipping the visible
//! catalogue while it still converges to the batch. It generalises the one thing
//! that already survives resync today, a custom section's non-positional id
//! excluded from the detection wipe, to every auto section.
//!
//! The pure decision + debounce machinery lives in
//! `tracematch::sections::identity` ([`HysteresisState`]); this is the engine
//! registry on top. Two things the pure layer cannot hold:
//!
//! - REAL IDS. The pure layer mints deterministic `s_<n>` placeholders so its
//!   plans are byte-stable; those must never reach the DB. The registry owns the
//!   content id with the next free ordinal, or a clock id for a line-free
//!   section, and joins it onto the pure plan by the
//!   `s_<n>` key returned from [`HysteresisState::step_assign`].
//! - THE VELOQRS PAYLOAD. A section is more than a polyline: members, portions,
//!   name. The payload mirrors the pure layer's held ground through the
//!   [`CandidateFate`] on each carry: a FROZEN carry (mid re-cut debounce) keeps
//!   the prior payload and folds in only the genuinely-new activities that
//!   traverse it; an ADOPTED carry (extents agreed, or a sustained re-cut fired)
//!   takes the batch payload wholesale, polyline, portions, and consensus
//!   family are one coherent unit, under the carried identity (real id, name,
//!   created_at, version), grafting back any prior member the non-monotone
//!   batch re-clustering dropped whose track still matches the new geometry.
//!   A mint/restore takes the fresh batch payload under the same identity rule.
//!
//! INTENT SUPPRESSION generalises the custom-section rule that already dodges
//! the id collision: before the plan runs, any candidate whose ground is owned
//! by a durable-intent DB row (accepted / trimmed / renamed / set-ref / merged /
//! custom, the rows the detection wipe spares) is dropped, and any registry row
//! whose id has passed to such a durable row is relinquished. So auto detection
//! never re-emits, and never collides on `UNIQUE sections.id` with, a section the
//! user has frozen. That is what flips accept/trim/merge survival by construction.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, Result as SqlResult};
use serde::{Deserialize, Serialize};

use crate::persistence::codec;
use crate::persistence::sections::{DERIVED_SECTION_PREDICATE, geometry};
use crate::persistence::{ActivityMetadata, PersistentEngine};
use tracematch::{
    CandidateFate, CandidateSection, FrequentSection, GpsPoint, HysteresisParams, HysteresisState,
    PendingChange, SectionConfig, shares_ground,
};

#[cfg(all(test, feature = "synthetic"))]
#[path = "tests/replay_off_lock.rs"]
mod replay_off_lock_tests;

#[cfg(all(test, feature = "synthetic"))]
#[path = "tests/shared_payload.rs"]
mod shared_payload_tests;

/// Sets each row's sport to the dominant sport of its members. A row none of
/// whose members has a known sport keeps its label.
fn relabel_by_member_sport(
    rows: &mut BTreeMap<String, IdentityRow>,
    sports: &HashMap<String, String>,
) {
    for row in rows.values_mut() {
        if row
            .section
            .activity_ids
            .iter()
            .any(|id| sports.contains_key(id))
        {
            let sport = tracematch::dominant_sport(&row.section.activity_ids, sports);
            if row.section.sport_type != sport {
                Arc::make_mut(&mut row.section).sport_type = sport;
            }
        }
    }
}

/// Position a split piece on the line that existed before the split. A nearest
/// point on the new parent piece would lose the line's original start.
fn split_piece_progress(parent: &[GpsPoint], piece: &[GpsPoint]) -> Option<f64> {
    let target = piece.get(piece.len() / 2)?;
    let mut travelled = 0.0;
    let mut best: Option<(f64, f64)> = None;
    for pair in parent.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        let lon_scale = a.latitude.to_radians().cos().abs().max(0.01);
        let dx = (b.longitude - a.longitude) * lon_scale;
        let dy = b.latitude - a.latitude;
        let tx = (target.longitude - a.longitude) * lon_scale;
        let ty = target.latitude - a.latitude;
        let length_sq = dx * dx + dy * dy;
        let fraction = if length_sq > 0.0 {
            ((tx * dx + ty * dy) / length_sq).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let gap_sq = (tx - fraction * dx).powi(2) + (ty - fraction * dy).powi(2);
        let length = tracematch::geo_utils::haversine_distance(a, b);
        let progress = travelled + fraction * length;
        if best.is_none_or(|(gap, along)| gap_sq < gap || (gap_sq == gap && progress < along)) {
            best = Some((gap_sq, progress));
        }
        travelled += length;
    }
    best.map(|(_, progress)| progress)
}

/// `identity_state.key` for the section registry blob.
pub(crate) const SECTION_IDENTITY_KEY: &str = "section_identity";

/// The registry as the detector cutover left it, kept while the library is
/// still owed elevation. The drain's final re-cut starts from it, so ordinary
/// detects that folded part of the library in between leave no mark on the
/// catalogue it ends on.
pub(crate) const SECTION_IDENTITY_CUTOVER_KEY: &str = "section_identity_cutover";

/// What the detector recorded about one cut: the activities its forks
/// collected, and each record's reason as the detector wrote it.
#[derive(Default)]
struct CutRecords {
    fork_around: Vec<String>,
    reasons: Vec<serde_json::Value>,
}

/// The arrivals whose track has portions on any of `lines`, the ones that
/// rode the ground a change moved. An arrival with no stored track rode
/// nothing. A ride elsewhere in the library synced beside the change is not
/// around it.
pub(super) fn arrivals_on(
    lines: &[&[GpsPoint]],
    tracks: &BTreeMap<String, Vec<GpsPoint>>,
    config: &SectionConfig,
) -> BTreeSet<String> {
    let prepared: Vec<tracematch::PreparedLine> = lines
        .iter()
        .filter_map(|line| tracematch::PreparedLine::new(line, config))
        .collect();
    tracks
        .iter()
        .filter(|(aid, track)| {
            prepared
                .iter()
                .any(|line| !line.portions(aid, track).is_empty())
        })
        .map(|(aid, _)| aid.clone())
        .collect()
}

/// Write what was around a change into an event's details: `around` is the
/// activities that arrived while the change was pending, `fork_around` the
/// activities a fork at the line's end collected. Empty lists are omitted,
/// so a reader never renders an empty claim. Neither is a cause.
fn attribute(
    details: &mut serde_json::Map<String, serde_json::Value>,
    around: &[String],
    cut: &CutRecords,
) {
    if !around.is_empty() {
        details.insert("around".into(), serde_json::json!(around));
        details.insert(super::history::AROUND_JUDGED.into(), true.into());
    }
    if !cut.fork_around.is_empty() {
        details.insert("fork_around".into(), serde_json::json!(cut.fork_around));
    }
    explain(details, cut);
}

/// Write why the detector cut the line where it did into an event's details,
/// under `boundaries`, one object per record keyed by its `kind`. A change
/// with no record writes no key, so a reader renders an event with no reason
/// rather than an empty list of them. The ledger is a record: what one
/// detector version wrote stays after a later one re-cuts the line.
fn explain(details: &mut serde_json::Map<String, serde_json::Value>, cut: &CutRecords) {
    if !cut.reasons.is_empty() {
        details.insert("boundaries".into(), serde_json::json!(cut.reasons));
    }
}

/// Every record naming the detector's section `cut_id`, in the detector's
/// order. A record names the sections it is about, so a line whose end moved
/// to a junction can name what made it one, and of two forks at one junction
/// only the one that cut this line. A fork's activities go to `fork_around`,
/// sorted and unique, and leave its reason, so an id is written once and
/// under the key the restore path rewrites. Each reason keeps where the
/// detector took the decision, so a reader can tell which end of a re-cut it
/// explains, and the persisted ids of the other sections the record names.
fn cut_records(
    records: &[tracematch::BoundaryRecord],
    cut_id: &str,
    real_id_of: &dyn Fn(&str) -> Option<String>,
) -> CutRecords {
    let mut fork_around = BTreeSet::new();
    let mut reasons = Vec::new();
    for r in records
        .iter()
        .filter(|r| r.section_ids.iter().any(|id| id == cut_id))
    {
        if let tracematch::BoundaryReason::Fork {
            branch_activity_ids,
            ..
        } = &r.reason
        {
            fork_around.extend(branch_activity_ids.iter().cloned());
        }
        let Ok(mut reason) = serde_json::to_value(&r.reason) else {
            continue;
        };
        if let Some(fields) = reason.as_object_mut() {
            fields.remove("branch_activity_ids");
            fields.insert("latitude".into(), serde_json::json!(r.latitude));
            fields.insert("longitude".into(), serde_json::json!(r.longitude));
            let neighbours: Vec<String> = r
                .section_ids
                .iter()
                .filter(|id| id.as_str() != cut_id)
                .filter_map(|id| real_id_of(id))
                .collect();
            if !neighbours.is_empty() {
                fields.insert("neighbours".into(), serde_json::json!(neighbours));
            }
        }
        reasons.push(reason);
    }
    CutRecords {
        fork_around: fork_around.into_iter().collect(),
        reasons,
    }
}

/// A section's geometry provenance, when its line is a real slice.
fn reference_of(section: &FrequentSection) -> Option<(String, u32, u32, bool)> {
    let (start, end) = section.representative_range?;
    if section.representative_activity_id.is_empty() {
        return None;
    }
    Some((
        section.representative_activity_id.clone(),
        start,
        end,
        section.representative_reversed,
    ))
}

/// What one apply did to the catalogue, in the three words the last-run line
/// uses. A split's children arrive as `formed` events, so they count as added.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct SectionChangeCounts {
    pub added: u32,
    pub changed: u32,
    pub retired: u32,
}

impl SectionChangeCounts {
    pub(crate) fn from_events(events: &[SectionLifecycleEvent]) -> Self {
        let mut counts = Self::default();
        for event in events {
            match event.kind {
                "formed" | "restored" => counts.added += 1,
                "recut" | "split" => counts.changed += 1,
                "merged" | "dissolved" => counts.retired += 1,
                _ => {}
            }
        }
        counts
    }
}

/// One fired lifecycle change, keyed by real id, produced by the identity
/// apply (the one emitter) and written to `section_history` /
/// `section_geometry` inside the catalogue-save transaction. `kind` is the
/// durable event vocabulary: formed, split, merged, dissolved, restored,
/// recut. `details` is a JSON object (era snapshot, lineage links);
/// `geometry` is versioned by the save when present and linked from the
/// event row.
pub(crate) struct SectionLifecycleEvent {
    pub real_id: String,
    pub kind: &'static str,
    pub details: Option<String>,
    pub geometry: Option<Vec<GpsPoint>>,
    /// Where `geometry` was sliced from, when it is a slice of one activity,
    /// and whether it reads that range backwards.
    pub reference: Option<(String, u32, u32, bool)>,
}

/// What arrives with one replay step.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Arrival {
    /// Every pooled activity the registry has not seen yet: a detect that cut
    /// one catalogue for its whole batch. The step counts for the debounce as
    /// those activities one after another in date order.
    Unseen,
    /// The one activity the step's catalogue was cut after. Nothing arrives
    /// when the pool does not hold it or the registry has already seen it.
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "a per-arrival detect is the first to build one")
    )]
    Activity(String),
}

/// One arrival and the raw catalogue detection cut after it, carried as the
/// blocks of that catalogue that changed against the step before. A block
/// mapped to `None` left the catalogue.
pub(crate) struct ReplayStep<K> {
    pub arrival: Arrival,
    pub changed: Vec<(K, Option<Vec<FrequentSection>>)>,
}

/// The arrivals of one ingest in the order the debounce counts them, each with
/// the raw catalogue cut after it. A step's catalogue is every block live after
/// its changes, concatenated in key order, so a step carries only what its
/// arrival changed and memory grows with the changes, not with the ingest
/// times the catalogue. Raw section ids carry no meaning to the apply.
pub(crate) struct SectionReplay<K> {
    steps: Vec<ReplayStep<K>>,
}

impl<K: Ord> SectionReplay<K> {
    pub(crate) fn new(steps: Vec<ReplayStep<K>>) -> Self {
        Self { steps }
    }
}

impl SectionReplay<()> {
    /// One step under one catalogue, with every unseen activity arriving at
    /// once.
    pub(crate) fn whole(raw: Vec<FrequentSection>) -> Self {
        Self::new(vec![ReplayStep {
            arrival: Arrival::Unseen,
            changed: vec![((), Some(raw))],
        }])
    }
}

/// What a replay applied: the visible catalogue after its last step, every
/// lifecycle event its steps fired in step order, and the raw catalogue of the
/// last step, which is `None` for a replay with no step.
pub(crate) struct ReplayApplied {
    pub visible: Vec<Arc<FrequentSection>>,
    pub events: Vec<SectionLifecycleEvent>,
    pub raw: Option<Vec<FrequentSection>>,
}

/// What every step of one replay reads and none of them moves.
struct ReplayContext {
    config: SectionConfig,
    /// The durable-intent grounds and ids (see `durable_intent_rows`).
    intent_grounds: Vec<Vec<GpsPoint>>,
    intent_ids: BTreeSet<String>,
    accepted_bounds: Vec<AcceptedBounds>,
    /// Every id a mint must avoid, from one scan of the database.
    stored_ids: BTreeSet<String>,
    /// The ids the open ingest's earlier runs minted and this run supersedes,
    /// which a mint may take again (see `superseded_section_ids`).
    superseded_ids: BTreeSet<String>,
    /// Each live section that holds an id a restore recorded, with its line.
    /// A mint on that ground takes the id back, so a run that replays from a
    /// registry predating the restore does not mint the ground a new one.
    kept_lines: Vec<(String, Vec<GpsPoint>)>,
    /// The pooled activity ids.
    pool: BTreeSet<String>,
    /// Member sports for the pooled relabel, when sports are pooled.
    sports: Option<HashMap<String, String>>,
}

struct ReplaySource<'a> {
    context: &'a ReplayContext,
    metadata: &'a HashMap<String, ActivityMetadata>,
    boundary_records: &'a [tracematch::BoundaryRecord],
    section_ids: &'a BTreeSet<String>,
    conn: &'a Connection,
}

pub(crate) struct IdentityReplaySnapshot {
    context: ReplayContext,
    metadata: HashMap<String, ActivityMetadata>,
    section_ids: BTreeSet<String>,
    identity: SectionIdentity,
}

impl IdentityReplaySnapshot {
    pub(crate) fn capture(engine: &PersistentEngine) -> SqlResult<Self> {
        Ok(Self {
            context: ReplayContext::capture(engine)?,
            metadata: engine.activity_metadata.clone(),
            section_ids: engine.sections.iter().map(|s| s.id.clone()).collect(),
            identity: engine.identity.replay_origin(),
        })
    }

    pub(crate) fn replay<K: Ord>(
        mut self,
        conn: &Connection,
        replay: SectionReplay<K>,
        boundary_records: &[tracematch::BoundaryRecord],
    ) -> (SectionIdentity, ReplayApplied) {
        let source = ReplaySource {
            context: &self.context,
            metadata: &self.metadata,
            boundary_records,
            section_ids: &self.section_ids,
            conn,
        };
        let applied = ReplaySource::replay(&mut self.identity, replay, source);
        (self.identity, applied)
    }
}

/// Version byte on the persisted section-registry blob. Bump on any
/// serialisation-breaking change to [`SectionIdentity`]; an old byte then reseeds
/// gracefully instead of misparsing. Version 2 moved to rmp encoding: the
/// payload carries [`FrequentSection`]s whose trailing skip-if-None fields
/// (`GpsPoint.elevation`) desync postcard's positional
/// stream, so a v1 postcard blob never decoded and always fell back to a
/// reseed, dropping graves, tombstones, and debounce streaks on every
/// restart. rmp's length-prefixed arrays recover a skipped trailing field
/// through its serde default. Version 3 reshaped the hysteresis debounce
/// record (the streak ledger holds both directions' streaks in place of
/// one kind + one streak), which rmp encodes positionally, so a v2 blob
/// reseeds rather than misreading a kind byte as a streak. Version 5 names the
/// fields: the payload carries [`FrequentSection`], which skips
/// `elevation_gain_m` and `avg_grade_percent` when they are None, so a
/// positional encoding wrote a short array for every section in a library that
/// pre-dates the elevation backfill and the blob could never be read back.
///
/// Bump on any serialisation-breaking change to [`SectionIdentity`] **or to any
/// type it reaches**, tracematch's included: the encoding is one graph and a
/// field added three types down moves everything after it.
pub(super) const SECTION_IDENTITY_BLOB_VERSION: u8 = 5;

/// Merge-candidacy mutual-overlap floor for the registry's hysteresis. SHIPS AT
/// 0.0 (the pure-layer default): a prior competes for a candidate's merge
/// nomination on same-corridor coverage alone, seniority deciding.
///
/// A non-zero floor was trialled to tame the synthetic marginal-capture
/// pathology, a short senior prior with marginal one-sided overlap capturing or
/// blocking a dominant candidate (`tracematch/tests/inheritance_stress.rs`),
/// which at defaults can mint a duplicate every detect on an unchanged catalogue.
/// But 0.4 failed to generalise: on GeoLife dense-urban data (204 trajectories)
/// it broke ~7 legitimate low-overlap carries into mints/merges and worsened
/// churn, WITHOUT reducing the real duplication. Constants discipline: a value
/// that fails generalisation does not ship. The duplication family, visible-
/// catalogue inflation from the re-cut debounce holding stale covered geometry
/// (see the seam note in `section_identity_step`), was a FOLD-level fix in
/// the pure layer, landed, not a merge floor. Kept as an explicit knob so a
/// revisit can carry a TARGETED trigger, not a blanket floor.
const MERGE_MUTUAL_FLOOR: f64 = 0.0;

/// Least share of a candidate's metres a CONTAINED prior must carry to stay its
/// merge successor. Below it the prior drops to the bare same-corridor tier, so
/// a short senior cannot take a much longer candidate's ground and leave its
/// own name, birth date and PR era sitting on it.
///
/// Unlike [`MERGE_MUTUAL_FLOOR`] this demotes rather than filters: a dwarfed
/// prior still competes, so it keeps its own ground wherever that ground is
/// detected. Sweep it in `unified_lab` with `--hyst-ratio` before moving it.
///
/// Swept 2026-09-06 on the 1,203-file private corpus at floor 0.0. Small-senior
/// captures fall 11 at 0.00 to 7 at 0.25 and 6 at 0.30, and 0.50 buys nothing
/// over 0.30: same captures, same 343 visible sections, same 67 overlaps, same
/// 95% id retention. 0.75 reaches 4 and costs an extra visible section, two more
/// overlaps and three merges given up. This value is the knee. Moving off it
/// moves detector output, so the bitwise golden report is owed before it moves.
const MERGE_SIZE_RATIO: f64 = 0.3;

/// One visible or tombstoned section the registry manages: the durable opaque id
/// the DB carries, and the full payload persisted under it. Keyed elsewhere by
/// the pure layer's `s_<n>` join id.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct IdentityRow {
    /// The content or clock id written to `sections.id`, or a seeded existing id.
    real_id: String,
    /// The section persisted under `real_id`. `section.id == real_id` always.
    /// The visible catalogue holds the same allocation, so an edit goes through
    /// [`PersistentEngine::edit_sections`] to land in both. Encoded exactly as
    /// the bare section, so the blob layout does not depend on the sharing.
    #[serde(serialize_with = "section_without_rank")]
    section: Arc<FrequentSection>,
}

/// A row's payload as the registry persists it: with no rank. The registry
/// holds identity, the tables hold the score, and ranking runs again after
/// every apply, so a rank in the blob would describe a catalogue that is gone,
/// and one the tables could not give back after a restart. Only a ranked
/// section is copied to leave it out, one at a time.
fn section_without_rank<S: serde::Serializer>(
    section: &Arc<FrequentSection>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    if section.rank.is_none() {
        return section.serialize(serializer);
    }
    let mut unranked = FrequentSection::clone(section);
    unranked.rank = None;
    unranked.serialize(serializer)
}

/// One tombstoned section: its real id and the identity fields a restore puts
/// back on the batch candidate when the ground re-emerges. The candidate brings
/// the line, the members and everything else, and the pure layer's tombstone
/// holds the ground, so a grave carries no payload of its own.
///
/// Reads either this shape or the whole [`IdentityRow`] that graves were before
/// it, so a registry written by an older build restores without a reseed.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(from = "GraveWire")]
pub(crate) struct GraveRow {
    real_id: String,
    name: Option<String>,
    created_at: Option<String>,
    version: u32,
    updated_at: Option<String>,
    sport_type: String,
}

impl GraveRow {
    /// The section the ground re-emerged as, under the grave's identity: the
    /// batch candidate with the real id, name, birth date, version,
    /// recalibration stamp and sport put back.
    fn restore(self, mut section: FrequentSection) -> IdentityRow {
        section.id = self.real_id.clone();
        section.name = self.name;
        section.created_at = self.created_at;
        section.version = self.version;
        section.updated_at = self.updated_at;
        // Sport stays with the identity: the ground may re-emerge in another
        // sport's cut, and a section that comes back as itself must not come
        // back as another sport.
        section.sport_type = self.sport_type;
        IdentityRow {
            real_id: self.real_id,
            section: Arc::new(section),
        }
    }
}

impl From<IdentityRow> for GraveRow {
    fn from(row: IdentityRow) -> Self {
        let IdentityRow { real_id, section } = row;
        // Field by field: the payload is usually still shared with the
        // visible catalogue, and a grave needs none of the rest of it.
        Self {
            real_id,
            name: section.name.clone(),
            created_at: section.created_at.clone(),
            version: section.version,
            updated_at: section.updated_at.clone(),
            sport_type: section.sport_type.clone(),
        }
    }
}

/// A grave as persisted: the slim fields at the top level, or an older
/// [`IdentityRow`] holding them inside `section`, whose other fields are skipped.
#[derive(Deserialize)]
struct GraveWire {
    real_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    version: Option<u32>,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    sport_type: Option<String>,
    #[serde(default)]
    section: Option<WholeGraveSection>,
}

/// The identity fields of a whole [`FrequentSection`], under its encoded names.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WholeGraveSection {
    #[serde(default)]
    name: Option<String>,
    #[serde(default, alias = "created_at")]
    created_at: Option<String>,
    #[serde(default)]
    version: Option<u32>,
    #[serde(default, alias = "updated_at")]
    updated_at: Option<String>,
    #[serde(default, alias = "sport_type")]
    sport_type: Option<String>,
}

impl From<GraveWire> for GraveRow {
    fn from(wire: GraveWire) -> Self {
        let (name, created_at, version, updated_at, sport_type) = match wire.section {
            Some(s) => (s.name, s.created_at, s.version, s.updated_at, s.sport_type),
            None => (
                wire.name,
                wire.created_at,
                wire.version,
                wire.updated_at,
                wire.sport_type,
            ),
        };
        Self {
            real_id: wire.real_id,
            name,
            created_at,
            // A section's version starts at 1, as `FrequentSection` defaults it.
            version: version.unwrap_or(1),
            updated_at,
            sport_type: sport_type.unwrap_or_default(),
        }
    }
}

/// The engine-held section identity registry: the pure churn brain plus the
/// veloqrs payloads it carries. The whole blob is persisted so a debounce
/// survives an app kill, and it reseeds from the DB rows when there is none.
/// Serde-derived so that migration is a straight `serde` of this type.
/// `Default` is hand written (below) so the hysteresis tunables, the merge
/// floor especially, are an explicit knob at the one construction site, not a
/// buried derive.
///
/// `#[serde(default)]` so a field added in a later version deserialises from an
/// older blob (paired with the version tag on the persisted bytes, which reseeds
/// on a hard shape change since postcard is positional, not self-describing).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct SectionIdentity {
    /// Pure churn damping over grounds. Its internal `s_<n>` ids are the join key
    /// into [`rows`](Self::rows)/[`graves`](Self::graves), never persisted.
    hysteresis: HysteresisState,
    /// Visible sections: pure `s_<n>` id -> payload.
    rows: BTreeMap<String, IdentityRow>,
    /// Tombstoned (sustained-dissolve) sections, retained so a re-emerged ground
    /// returns under its OLD real id rather than a fresh one. Pure `s_<n>` id ->
    /// the identity a restore puts back, matching the pure layer's own
    /// tombstones, which hold the ground.
    graves: BTreeMap<String, GraveRow>,
    /// Activity ids already folded into the catalogue. A detect folds only ids
    /// not in here into carried sections (append-only), so re-clustering of an
    /// already-seen activity never moves it between sections in the visible view.
    seen: BTreeSet<String>,
    /// Monotonic salt guaranteeing a fresh real id is unique even for many mints
    /// inside one millisecond. Only grows within a session.
    mint_seq: u64,
    /// Activities that arrived while a change was pending, per pure id. A
    /// fired change reports them as what was around it; a decisive
    /// continuation drops them with the debounce. Trails the struct so an
    /// older blob restores with it empty.
    around: BTreeMap<String, BTreeSet<String>>,
    /// The ingest a download has open, when one has. Persisted with the rest,
    /// so a backfill killed mid-way resumes from the registry it began on, and
    /// left out of the blob when there is none.
    #[serde(skip_serializing_if = "Option::is_none")]
    ingest: Option<Box<OpenIngest>>,
    /// Set when the registry was seeded from a backup, until a ride it has not
    /// seen arrives outside a download. Until then a detect holds it as the
    /// backup left it: the rides a restore stores are the ones the backed-up
    /// library had already counted, and counting them again would move every
    /// pending change on. Left out of the blob when clear.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    resumed: bool,
    /// Set when the saved catalogue does not show what this registry would,
    /// so the next detect runs and applies it even with every ride already
    /// detected: a restore replaced the registry, or a download ended with
    /// rides it held for later. Cleared by the replay of the next apply.
    /// Left out of the blob when clear.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    owes_apply: bool,
}

/// A section registry read from a backup and given this library's ids, not
/// yet in place.
pub(crate) struct SeededRegistry(SectionIdentity);

impl SeededRegistry {
    /// Every ride the backed-up registry had folded into its catalogue.
    pub(crate) fn rides(&self) -> &BTreeSet<String> {
        &self.0.seen
    }
}

/// One download's ingest while it is open.
///
/// A backfill stores its rides in the order the download finishes them, and a
/// conditioning run fires every few dozen stores. Each run is one detect, but
/// the debounce counts the download's rides as one ingest: every run replays
/// every ride the ingest has stored so far, in date order, from `base`, so the
/// run after the download ends lands where one detect of the same rides lands.
/// A run before that is provisional: its view shows, and the next run
/// supersedes the ids it minted and the ledger rows it wrote.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct OpenIngest {
    /// True from the download's start to its end.
    downloading: bool,
    /// The registry before the ingest's first apply, with no ingest of its
    /// own. Recorded by the first apply that runs while the download is
    /// storing, so a sync whose one run comes after the download records none.
    base: Option<SectionIdentity>,
    /// The ledger rows the last provisional save wrote, which the next save of
    /// the ingest takes back before it writes its own.
    superseded: LedgerRows,
}

/// Inclusive row-id ranges of `section_history` and `section_geometry`.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct LedgerRows {
    history: Option<(i64, i64)>,
    geometry: Option<(i64, i64)>,
}

impl Default for SectionIdentity {
    fn default() -> Self {
        Self {
            // The one place the registry's hysteresis is tuned. k and the
            // dissolve/re-cut thresholds ride the pure-layer defaults. Both
            // merge guards are stated EXPLICITLY, [`MERGE_MUTUAL_FLOOR`] at
            // 0.0 and [`MERGE_SIZE_RATIO`] at 0.3, so changing one is a
            // one-line edit here, not a hunt through derives.
            hysteresis: HysteresisState::new(HysteresisParams {
                merge_mutual_floor: MERGE_MUTUAL_FLOOR,
                merge_size_ratio: MERGE_SIZE_RATIO,
                ..HysteresisParams::default()
            }),
            rows: BTreeMap::new(),
            graves: BTreeMap::new(),
            seen: BTreeSet::new(),
            mint_seq: 0,
            around: BTreeMap::new(),
            ingest: None,
            resumed: false,
            owes_apply: false,
        }
    }
}

impl SectionIdentity {
    /// The registry an apply replays from, carrying the ingest on.
    ///
    /// With an ingest open that is the registry the ingest began on, so the
    /// apply counts every ride the ingest has stored so far. The first apply
    /// while the download is storing begins it on this registry. Otherwise it
    /// is this registry.
    pub(super) fn replay_origin(&self) -> SectionIdentity {
        let Some(ingest) = self.ingest.as_deref() else {
            return self.clone();
        };
        let base = match &ingest.base {
            Some(base) => base.clone(),
            None if ingest.downloading => self.without_ingest(),
            None => return self.without_ingest(),
        };
        let mut origin = base.clone();
        origin.ingest = Some(Box::new(OpenIngest {
            downloading: ingest.downloading,
            base: Some(base),
            superseded: ingest.superseded,
        }));
        origin
    }

    /// A copy of every field but the ingest, which a base never carries.
    fn without_ingest(&self) -> SectionIdentity {
        SectionIdentity {
            hysteresis: self.hysteresis.clone(),
            rows: self.rows.clone(),
            graves: self.graves.clone(),
            seen: self.seen.clone(),
            mint_seq: self.mint_seq,
            around: self.around.clone(),
            ingest: None,
            resumed: self.resumed,
            owes_apply: self.owes_apply,
        }
    }

    /// The registry the open ingest began on, once an apply has recorded it.
    fn ingest_base_mut(&mut self) -> Option<&mut SectionIdentity> {
        self.ingest.as_deref_mut().and_then(|i| i.base.as_mut())
    }

    pub(super) fn ingest_base(&self) -> Option<&SectionIdentity> {
        self.ingest.as_deref().and_then(|i| i.base.as_ref())
    }

    /// Delete the ledger rows the open ingest's last provisional save wrote,
    /// keeping those of a section the athlete has since pinned, kept or
    /// hidden: that section is the athlete's now, whatever the ingest does.
    pub(super) fn take_back_superseded(&self, conn: &Connection) -> rusqlite::Result<()> {
        let Some(ingest) = self.ingest.as_deref() else {
            return Ok(());
        };
        let kept = format!(
            "section_id NOT IN (SELECT section_id FROM section_pins)
             AND section_id NOT IN (SELECT id FROM section_intents)
             AND section_id NOT IN (SELECT id FROM sections
                                    WHERE NOT ({DERIVED_SECTION_PREDICATE}))"
        );
        if let Some((lo, hi)) = ingest.superseded.history {
            conn.execute(
                &format!("DELETE FROM section_history WHERE id BETWEEN ?1 AND ?2 AND {kept}"),
                rusqlite::params![lo, hi],
            )?;
        }
        if let Some((lo, hi)) = ingest.superseded.geometry {
            conn.execute(
                &format!("DELETE FROM section_geometry WHERE rowid BETWEEN ?1 AND ?2 AND {kept}"),
                rusqlite::params![lo, hi],
            )?;
        }
        Ok(())
    }

    /// Name the ledger rows a provisional save wrote between the marks `from`
    /// and `to`, as [`ledger_marks`] read them.
    pub(super) fn record_superseded(&mut self, from: (i64, i64), to: (i64, i64)) {
        let Some(ingest) = self.ingest.as_deref_mut() else {
            return;
        };
        let range = |a: i64, b: i64| (b > a).then_some((a + 1, b));
        ingest.superseded = LedgerRows {
            history: range(from.0, to.0),
            geometry: range(from.1, to.1),
        };
    }

    /// Every real id the registry holds, visible or retired.
    fn real_ids(&self) -> impl Iterator<Item = &str> {
        self.rows
            .values()
            .map(|r| r.real_id.as_str())
            .chain(self.graves.values().map(|g| g.real_id.as_str()))
    }

    /// Carry the section under `from` on as `to`, visible or retired, here and
    /// in the registry the open ingest began on.
    fn rekey(&mut self, from: &str, to: &str) {
        for row in self.rows.values_mut().filter(|r| r.real_id == from) {
            row.real_id = to.to_string();
            Arc::make_mut(&mut row.section).id = to.to_string();
        }
        for grave in self.graves.values_mut().filter(|g| g.real_id == from) {
            grave.real_id = to.to_string();
        }
        if let Some(base) = self.ingest_base_mut() {
            base.rekey(from, to);
        }
    }
}

impl PersistentEngine {
    #[cfg(test)]
    pub(super) fn section_era_snapshot(
        &self,
        real_id: &str,
    ) -> serde_json::Map<String, serde_json::Value> {
        section_era_snapshot_on(&self.db, real_id)
    }

    /// Every id the database holds or has held: the live rows, the rows the
    /// view hides, and every id the ledger, the geometry versions or the pins
    /// name, the cutover's archived states among them. A content id retired by
    /// a merge or a delete never comes back for the same ground, or its history
    /// would read as one section. The ledger and the pins outlive the
    /// `sections` wipe, so a mint that skipped them could re-issue an id a dead
    /// pin still claims.
    fn stored_section_ids(&self) -> SqlResult<BTreeSet<String>> {
        let mut stmt = self.db.prepare(
            "SELECT id FROM sections
             UNION SELECT section_id FROM section_history
             UNION SELECT section_id FROM section_geometry
             UNION SELECT section_id FROM section_pins",
        )?;
        stmt.query_map([], |row| row.get::<_, String>(0))?.collect()
    }

    /// Read accessor for tests: every id a mint has to avoid.
    #[doc(hidden)]
    pub fn section_ids_a_mint_must_avoid(&self) -> SqlResult<BTreeSet<String>> {
        self.stored_section_ids()
    }

    /// Read accessor for tests/measurement: the number of visible registry rows.
    #[doc(hidden)]
    pub fn section_identity_visible_len(&self) -> usize {
        self.identity.rows.len()
    }

    /// The payload the registry holds for a real id, whichever pure id it sits under.
    #[cfg(test)]
    pub(crate) fn section_identity_payload(&self, real_id: &str) -> Option<&FrequentSection> {
        self.identity
            .rows
            .values()
            .find(|r| r.real_id == real_id)
            .map(|r| &*r.section)
    }

    /// The pure join id the registry holds a real id under, if it holds it.
    #[cfg(test)]
    pub(crate) fn section_identity_join_id(&self, real_id: &str) -> Option<&str> {
        self.identity
            .rows
            .iter()
            .find(|(_, r)| r.real_id == real_id)
            .map(|(pid, _)| pid.as_str())
    }

    /// The registry's pure hysteresis state, for comparing its entries.
    #[cfg(test)]
    pub(crate) fn section_identity_hysteresis(&self) -> &HysteresisState {
        &self.identity.hysteresis
    }

    /// The last RAW detection catalogue applied, before the identity/hysteresis
    /// remap. This is the convergence truth, order-free and tracking the
    /// batch every step, as opposed to the DAMPED `get_sections()` view, which
    /// can lag it by up to `k` steps while a dissolve debounces. The parity
    /// gates compare this so a legitimate hysteresis lag is not read as a
    /// detection desync.
    #[doc(hidden)]
    pub fn raw_detection_catalogue(&self) -> &[FrequentSection] {
        self.raw_sections.as_deref().unwrap_or(&[])
    }

    /// Test-only fingerprint of the full section registry state (visible ids,
    /// tombstones, debounce, seen, ordinal), for asserting a restart restores it
    /// exactly. Behind `synthetic` so it never reaches the shipped API.
    #[cfg(feature = "synthetic")]
    pub fn section_identity_fingerprint(&self) -> Vec<u8> {
        codec::serialize_gps_composite(&self.identity).unwrap_or_default()
    }

    /// Test-only view of the graves as (pure join id, real id) pairs. The seam
    /// tests assert these track the pure layer's tombstones exactly, which no
    /// public read exposes.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_grave_rows(&self) -> Vec<(String, String)> {
        self.identity
            .graves
            .iter()
            .map(|(pid, r)| (pid.clone(), r.real_id.clone()))
            .collect()
    }

    /// Test-only view of the pure layer's tombstoned join ids, sorted.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_tombstone_ids(&self) -> Vec<String> {
        self.identity.hysteresis.tombstone_ids()
    }

    /// Test-only override of the registry's tombstone horizon, for a replay
    /// that sweeps it.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_set_tombstone_horizon(&mut self, steps: u64) {
        self.identity.hysteresis.set_tombstone_horizon_steps(steps);
    }

    /// Test-only view of each tombstoned join id with the step that retired
    /// it, sorted by id, and the pure layer's step clock.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_tombstone_clock(&self) -> (Vec<(String, Option<u64>)>, u64) {
        let hysteresis = &self.identity.hysteresis;
        let stamps = hysteresis
            .tombstone_ids()
            .into_iter()
            .map(|pid| {
                let retired_at = hysteresis.tombstone_retired_at(&pid);
                (pid, retired_at)
            })
            .collect();
        (stamps, hysteresis.steps())
    }

    /// Test-only view of the pure layer's visible join ids, sorted.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_pure_visible_ids(&self) -> Vec<String> {
        self.identity.hysteresis.visible_ids()
    }

    /// Test-only count of pure-layer ids with an active debounce.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_pending_len(&self) -> usize {
        self.identity.hysteresis.pending_len()
    }

    /// Test-only mirror view, one tuple per visible registry row: the pure join
    /// id, the real DB id, the ground the pure layer holds under that join id
    /// (empty when it holds none, itself a seam breach), and the payload
    /// polyline persisted under the real id. The seam tests assert the two
    /// geometries are equal after every apply.
    #[cfg(feature = "synthetic")]
    #[doc(hidden)]
    pub fn section_identity_mirror_rows(
        &self,
    ) -> Vec<(String, String, Vec<GpsPoint>, Vec<GpsPoint>)> {
        self.identity
            .rows
            .iter()
            .map(|(pid, r)| {
                let pure_ground = self
                    .identity
                    .hysteresis
                    .ground_of(pid)
                    .map(<[GpsPoint]>::to_vec)
                    .unwrap_or_default();
                (
                    pid.clone(),
                    r.real_id.clone(),
                    pure_ground,
                    r.section.polyline.clone(),
                )
            })
            .collect()
    }

    /// The whole section registry as a version-tagged serde blob, or None if
    /// serialisation fails. Written INSIDE the `save_sections_with_events` transaction (via
    /// `write_identity_state`) so the registry and the catalogue it describes
    /// commit atomically, a crash cannot leave the blob ahead of the DB. The
    /// leading byte is [`SECTION_IDENTITY_BLOB_VERSION`]; a mismatch on restore
    /// reseeds rather than misparsing. rmp-encoded, not postcard: the payload
    /// carries GpsPoint composites (see the version-constant note).
    pub(crate) fn section_identity_blob(&self) -> Option<Vec<u8>> {
        identity_blob_for(&self.identity)
    }

    /// Restore the section registry from its persisted blob. Returns false, so
    /// the caller reseeds from the DB rows, when there is no blob (a fresh
    /// install), the version byte does not match, or it fails to decode.
    /// Treating an UNREADABLE blob exactly like a missing one is crash-consistency
    /// healing, not just the migration path: a torn or stale blob self-heals to a
    /// reseed, never a failed load. On a clean restore the exact debounce +
    /// tombstone state is back, so a pending dissolve resumes its streak and a
    /// tombstoned ground still re-emerges under its old id.
    pub(crate) fn section_identity_restore(&mut self) -> bool {
        self.section_identity_restore_key(SECTION_IDENTITY_KEY)
    }

    fn section_identity_restore_key(&mut self, key: &str) -> bool {
        let bytes: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT blob FROM identity_state WHERE key = ?",
                rusqlite::params![key],
                |row| row.get(0),
            )
            .ok();
        let Some(bytes) = bytes else {
            return false;
        };
        let Some(body) = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &bytes) else {
            log::warn!("veloqrs: [section_identity_restore] blob version mismatch, reseeding");
            return false;
        };
        match codec::deserialize_gps_composite::<SectionIdentity>(body) {
            Ok(state) => {
                self.identity = state;
                self.share_loaded_sections();
                // Stored ids seed `taken` before minting, so a stale blob cannot
                // mint a duplicate content id for a section saved after the blob.
                true
            }
            Err(e) => {
                log::error!("identity_state {key}: blob decode failed, reseeding: {e}");
                false
            }
        }
    }

    /// Write the registry blob on its own, outside the catalogue save.
    ///
    /// The registry also moves on events that write no catalogue: a relinquish,
    /// an activity purge, a reseed. Each of those follows a DB change that is
    /// already committed, so the blob has to follow it at once. Otherwise a kill
    /// before the next detect restores a registry describing rows the DB no
    /// longer holds, and the outcome of the next detect depends on when the
    /// process died. Best-effort: a failed write leaves the older blob, which the
    /// next apply's ground remap heals.
    pub(crate) fn section_identity_persist(&self) {
        #[cfg(test)]
        REGISTRY_WRITES.with(|n| n.set(n.get() + 1));
        let Some(blob) = self.section_identity_blob() else {
            log::warn!("veloqrs: [section_identity_persist] serialisation failed");
            return;
        };
        if let Err(e) = self.db.execute(
            "INSERT INTO identity_state (key, blob, updated_at)
             VALUES (?, ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at",
            rusqlite::params![SECTION_IDENTITY_KEY, blob],
        ) {
            log::warn!("veloqrs: [section_identity_persist] {e}");
        }
    }

    /// Whether the registry holds `id`, visible or retired.
    pub(crate) fn section_identity_holds(&self, id: &str) -> bool {
        self.identity.real_ids().any(|held| held == id)
    }

    /// Every id the registry holds, visible or retired.
    pub(crate) fn section_identity_real_ids(&self) -> Vec<String> {
        self.identity.real_ids().map(str::to_string).collect()
    }

    /// Carry the section under `from` on as `to` in the registry, and in the
    /// one kept for the drain's final re-cut, and write both. The caller
    /// moves the rows in the same transaction.
    pub(crate) fn section_identity_rekey(&mut self, from: &str, to: &str) -> Result<(), String> {
        self.identity.rekey(from, to);
        let blob = self
            .section_identity_blob()
            .ok_or("the section registry did not serialise")?;
        self.db
            .execute(
                "INSERT INTO identity_state (key, blob, updated_at)
                 VALUES (?, ?, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET blob = excluded.blob,
                     updated_at = excluded.updated_at",
                rusqlite::params![SECTION_IDENTITY_KEY, blob],
            )
            .map_err(|e| e.to_string())?;
        let kept: Option<Vec<u8>> = self
            .db
            .query_row(
                "SELECT blob FROM identity_state WHERE key = ?",
                rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(kept) = kept else {
            return Ok(());
        };
        let Some(mut state) = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &kept)
            .and_then(|body| codec::deserialize_gps_composite::<SectionIdentity>(body).ok())
        else {
            return Ok(());
        };
        state.rekey(from, to);
        let blob =
            identity_blob_for(&state).ok_or("the kept section registry did not serialise")?;
        self.db
            .execute(
                "UPDATE identity_state SET blob = ?2, updated_at = datetime('now') WHERE key = ?1",
                rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY, blob],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Keep the registry as it stands for the drain's final re-cut.
    pub(crate) fn section_identity_keep_for_final_cut(&self) {
        if let Err(e) = self.db.execute(
            "INSERT OR REPLACE INTO identity_state (key, blob, updated_at)
             SELECT ?1, blob, datetime('now') FROM identity_state WHERE key = ?2",
            rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY, SECTION_IDENTITY_KEY],
        ) {
            log::warn!("veloqrs: [section_identity_keep_for_final_cut] {e}");
        }
    }

    /// Forget the kept registry once the final catalogue is settled.
    pub(crate) fn section_identity_release_final_cut(&self) {
        if let Err(e) = self.db.execute(
            "DELETE FROM identity_state WHERE key = ?",
            rusqlite::params![SECTION_IDENTITY_CUTOVER_KEY],
        ) {
            log::warn!("veloqrs: [section_identity_release_final_cut] {e}");
        }
    }

    /// Put the kept registry back in force, so the final re-cut carries ids
    /// from the cutover's catalogue and not from whatever ordinary detects
    /// minted since. False when none is kept, and the live registry stands.
    ///
    /// What the live registry held beyond the kept one is not discarded: it
    /// becomes graves, so ground that re-emerges in the cut returns under the
    /// id it already had.
    pub(crate) fn section_identity_restore_for_final_cut(&mut self) -> bool {
        let live = self.identity.clone();
        if !self.section_identity_restore_key(SECTION_IDENTITY_CUTOVER_KEY) {
            self.identity = live;
            return false;
        }
        let kept = self
            .identity
            .hysteresis
            .retain_unheld_from(&live.hysteresis);
        for pid in kept {
            let grave = live
                .rows
                .get(&pid)
                .cloned()
                .map(GraveRow::from)
                .or_else(|| live.graves.get(&pid).cloned());
            if let Some(grave) = grave {
                self.identity.graves.insert(pid, grave);
            }
        }
        self.identity.mint_seq = self.identity.mint_seq.max(live.mint_seq);
        self.section_identity_persist();
        true
    }

    /// Ids of the sections the user has pinned. A pin is durable intent that the
    /// drawn line does not move, so the detector receives them as
    /// [`tracematch::SectionUpdatePolicy::pinned_ids`] and freezes them through
    /// the fold. Sorted, so the policy carries no read order.
    pub(crate) fn pinned_section_ids(&self) -> Vec<String> {
        super::pooled::pinned_section_ids(&self.db)
    }

    /// A loaded section with the traversals the athlete excluded put back. The
    /// loaded catalogue leaves them out, but the registry is what a detect
    /// writes the section from when it carries it unchanged, and a member the
    /// registry lacks is written with no row for the exclusion to sit on.
    ///
    /// A section with no exclusion is returned as the loaded allocation, so the
    /// registry and the visible catalogue share it.
    fn with_excluded_members(&self, section: &Arc<FrequentSection>) -> Arc<FrequentSection> {
        let Ok(mut stmt) = self.db.prepare_cached(
            "SELECT activity_id, direction, start_index, end_index, distance_meters
             FROM section_activities
             WHERE section_id = ? AND excluded = 1
             ORDER BY activity_id, start_index",
        ) else {
            return Arc::clone(section);
        };
        let rows = stmt.query_map(rusqlite::params![section.id], |row| {
            let direction: String = row.get(1)?;
            Ok(tracematch::SectionPortion {
                activity_id: row.get(0)?,
                start_index: row.get(2)?,
                end_index: row.get(3)?,
                distance_meters: row.get(4)?,
                direction: direction.parse().unwrap_or(tracematch::Direction::Same),
            })
        });
        let excluded: Vec<tracematch::SectionPortion> =
            rows.into_iter().flatten().flatten().collect();
        if excluded.is_empty() {
            return Arc::clone(section);
        }
        let mut whole = FrequentSection::clone(section);
        for portion in excluded {
            if !whole.activity_ids.contains(&portion.activity_id) {
                whole.activity_ids.push(portion.activity_id.clone());
            }
            whole.visit_count += 1;
            whole.activity_portions.push(portion);
        }
        Arc::new(whole)
    }

    /// The one write path for a visible section held in memory.
    ///
    /// `edit` runs on each listed visible section. An auto section that shares
    /// its identity row's payload is edited once and both keep holding the
    /// result. One whose row holds its own copy, the members the athlete
    /// excluded put back, has the edit applied to both. Any other section,
    /// custom or accepted, is edited where it is shown. So a rank, a name or a
    /// lift flag lands in the registry too and leaves the payload shared.
    pub(crate) fn edit_sections(
        &mut self,
        indices: impl IntoIterator<Item = usize>,
        mut edit: impl FnMut(usize, &mut FrequentSection),
    ) {
        let indices: Vec<usize> = indices.into_iter().collect();
        // The registry an open ingest began on takes the edit too, so the
        // ingest's next run replays onto the section as it now is.
        if let Some(base) = self.identity.ingest_base_mut() {
            let mut rows: HashMap<&str, &mut Arc<FrequentSection>> = base
                .rows
                .values_mut()
                .map(|row| (row.real_id.as_str(), &mut row.section))
                .collect();
            for &idx in &indices {
                if let Some(row) = rows.get_mut(self.sections[idx].id.as_str()) {
                    edit(idx, Arc::make_mut(row));
                }
            }
        }
        let mut rows: HashMap<&str, &mut Arc<FrequentSection>> = self
            .identity
            .rows
            .values_mut()
            .map(|row| {
                let IdentityRow { real_id, section } = row;
                let real_id: &String = real_id;
                (real_id.as_str(), section)
            })
            .collect();
        for idx in indices {
            let Some(row) = rows.get_mut(self.sections[idx].id.as_str()) else {
                edit(idx, Arc::make_mut(&mut self.sections[idx]));
                continue;
            };
            if Arc::ptr_eq(row, &self.sections[idx]) {
                edit_shared(&mut self.sections, idx, row, |section| edit(idx, section));
            } else {
                edit(idx, Arc::make_mut(row));
                edit(idx, Arc::make_mut(&mut self.sections[idx]));
            }
        }
    }

    /// [`edit_sections`](Self::edit_sections) for the visible section with
    /// `section_id`. False when no such section is held.
    pub(crate) fn edit_section(
        &mut self,
        section_id: &str,
        mut edit: impl FnMut(&mut FrequentSection),
    ) -> bool {
        let Some(idx) = self.sections.iter().position(|s| s.id == section_id) else {
            return false;
        };
        self.edit_sections([idx], |_, section| edit(section));
        true
    }

    /// Point each identity row at the visible section loaded for its real id,
    /// so the two hold one payload.
    ///
    /// The tables own the section's fields, so the loaded section is what both
    /// keep, with one exception: the members stay in the order the registry
    /// holds them. The load reads them sorted, the detect that wrote them did
    /// not, and the order is what a later fold appends to, so the registry
    /// restored from its blob stays exactly the registry that wrote it. A row
    /// whose members differ from the loaded ones keeps its own payload: that
    /// is a row holding the members the athlete excluded, which the view
    /// leaves out and the registry must not lose.
    pub(crate) fn share_loaded_sections(&mut self) {
        let loaded: HashMap<&str, usize> = self
            .sections
            .iter()
            .enumerate()
            .filter(|(_, s)| !s.is_user_defined)
            .map(|(idx, s)| (s.id.as_str(), idx))
            .collect();
        let mut adopt: Vec<(String, usize)> = Vec::new();
        for (pid, row) in &self.identity.rows {
            let Some(&idx) = loaded.get(row.real_id.as_str()) else {
                continue;
            };
            let visible = &self.sections[idx];
            if !Arc::ptr_eq(&row.section, visible) && same_members(&row.section, visible) {
                adopt.push((pid.clone(), idx));
            }
        }
        for (pid, idx) in adopt {
            let Some(row) = self.identity.rows.get_mut(&pid) else {
                continue;
            };
            let visible = &mut self.sections[idx];
            let shared = Arc::make_mut(visible);
            shared.activity_ids.clone_from(&row.section.activity_ids);
            shared
                .activity_portions
                .clone_from(&row.section.activity_portions);
            row.section = Arc::clone(visible);
        }
    }

    /// Seed the registry from the sections already loaded from the DB, adopting
    /// each existing id as a stable seed. Called once after `load_sections` so an
    /// existing install keeps its ids (positional, custom, or previously minted)
    /// and simply stops re-deriving them from that point, no migration, no id
    /// rewrite, user data intact.
    ///
    /// Only the wipe-managed auto sections (not user-defined) enter the registry;
    /// the durable-intent rows are owned by the DB directly and reach detection
    /// through suppression, never the registry. `seen` is primed with the whole
    /// current activity set so the first post-open detect folds nothing spuriously
    /// (the seeded sections already hold their DB members).
    ///
    /// In-memory only. The blob is derivable from the catalogue that seeded it,
    /// so the caller decides whether to persist it (see
    /// [`section_identity_reseed_decisive`](Self::section_identity_reseed_decisive)).
    pub(crate) fn section_identity_reseed(&mut self) {
        let managed: Vec<Arc<FrequentSection>> = self
            .sections
            .iter()
            .filter(|s| !s.is_user_defined)
            .map(|s| self.with_excluded_members(s))
            .collect();

        let mut identity = SectionIdentity::default();
        let candidates: Vec<CandidateSection> = managed
            .iter()
            .map(|s| CandidateSection::from_section(s))
            .collect();
        // A fresh state mints one pure id per seed; join the real DB id onto each.
        let (_out, resolutions) = identity.hysteresis.step_assign(&candidates);
        for (j, section) in managed.into_iter().enumerate() {
            let real_id = section.id.clone();
            identity
                .rows
                .insert(resolutions[j].id.clone(), IdentityRow { real_id, section });
        }
        identity.seen = self.activity_metadata.keys().cloned().collect();
        // A download still storing keeps its ingest, begun afresh on the
        // reseeded registry by its next run.
        if self.identity.ingest.as_ref().is_some_and(|i| i.downloading) {
            identity.ingest = Some(Box::new(OpenIngest {
                downloading: true,
                ..OpenIngest::default()
            }));
        }
        self.identity = identity;
    }

    /// Reseed for a config change: the ids carry, and the next fold applies its
    /// dissolves and re-cuts without a streak.
    ///
    /// The debounce absorbs detector noise, and a config change is not noise:
    /// the user asked for different ground and the first batch under the new
    /// params is the answer. Without the arm, ground the new config no longer
    /// finds stays visible for `k` detects, which on a weekly-syncing library is
    /// weeks. The arm rides the registry blob, so it survives a kill and is
    /// still spent by the first fold rather than the first fold after a restart.
    pub(crate) fn section_identity_reseed_decisive(&mut self) {
        self.section_identity_reseed();
        self.identity.hysteresis.arm_decisive();
        self.section_identity_persist();
    }

    /// A download has begun storing rides: the runs from here on are one
    /// ingest. An ingest a killed download left open carries on, so the rides
    /// it stored and the rides the resumed download stores are counted
    /// together, as one download of them all would have counted them.
    ///
    /// Held in memory until a run records where the ingest began, which the
    /// save makes durable.
    pub fn ingest_download_started(&mut self) {
        self.identity
            .ingest
            .get_or_insert_with(Default::default)
            .downloading = true;
    }

    /// The download has stored its last ride. The ingest closes once every
    /// stored ride has been detected, here if the runs already cover them, or
    /// after the run that does.
    ///
    /// A registry resumed from a backup held every ride the backup did not
    /// count while the download was open. When the runs already cover every
    /// stored ride, nothing else would ask for the run that counts those, so
    /// it is owed here.
    pub fn ingest_download_ended(&mut self) {
        let Some(ingest) = self.identity.ingest.as_deref_mut() else {
            return;
        };
        ingest.downloading = false;
        let owes = self.identity.resumed
            && self
                .activity_metadata
                .keys()
                .any(|id| !self.identity.seen.contains(id));
        if owes {
            self.identity.owes_apply = true;
        }
        if self.identity.ingest_base().is_none() {
            self.identity.ingest = None;
            if owes {
                self.section_identity_persist();
            }
            return;
        }
        if !self.settle_open_ingest() {
            // Durable, so a kill before the closing run does not leave the
            // ingest waiting on a download that already ended.
            self.section_identity_persist();
        }
    }

    /// Close the open ingest when its download has ended and every pooled
    /// ride has been detected: the last run replayed all of them, so its view
    /// is the ingest's and nothing supersedes it. True when it closed.
    pub(crate) fn settle_open_ingest(&mut self) -> bool {
        let Some(ingest) = self.identity.ingest.as_deref() else {
            return false;
        };
        if ingest.downloading
            || self
                .activity_metadata
                .keys()
                .any(|id| !self.processed_activity_ids.contains(id))
        {
            return false;
        }
        let recorded = ingest.base.is_some();
        self.identity.ingest = None;
        if recorded || self.identity.owes_apply {
            self.section_identity_persist();
        }
        true
    }

    /// Whether the saved catalogue does not yet show what the registry would,
    /// which owes a detect even with every ride detected.
    pub(crate) fn section_identity_owes_apply(&self) -> bool {
        self.identity.owes_apply
    }

    /// Whether the registry holds where an open ingest began.
    #[cfg(any(test, feature = "synthetic"))]
    #[doc(hidden)]
    pub fn section_identity_ingest_base_held(&self) -> bool {
        self.identity.ingest_base().is_some()
    }

    /// The ids the open ingest's earlier runs minted that nothing durable
    /// holds, which a mint of this run may take again.
    ///
    /// A run replays the ingest from where it began, so a section an earlier
    /// run minted is minted again from the same ground, and has to come out
    /// under the same id or one download would number its sections by how
    /// many runs it took. An id stays held when the registry held it before
    /// the ingest, when a ledger row the earlier runs did not write names it,
    /// or when the athlete has pinned, kept or hidden its section.
    fn superseded_section_ids(&self) -> BTreeSet<String> {
        let Some(ingest) = self.identity.ingest.as_deref() else {
            return BTreeSet::new();
        };
        let Some(base) = ingest.base.as_ref() else {
            return BTreeSet::new();
        };
        let held_before: BTreeSet<&str> = base.real_ids().collect();
        let LedgerRows { history, geometry } = ingest.superseded;
        let (history, geometry) = (history.unwrap_or((1, 0)), geometry.unwrap_or((1, 0)));
        let mut candidates: BTreeSet<String> = self
            .identity
            .real_ids()
            .chain(
                self.sections
                    .iter()
                    .filter(|s| !s.is_user_defined)
                    .map(|s| s.id.as_str()),
            )
            .filter(|id| !held_before.contains(id))
            .map(str::to_string)
            .collect();
        let named = |sql: &str, (lo, hi): (i64, i64)| -> Vec<String> {
            self.db
                .prepare(sql)
                .and_then(|mut stmt| {
                    stmt.query_map(rusqlite::params![lo, hi], |row| row.get::<_, String>(0))
                        .map(|rows| rows.filter_map(|r| r.ok()).collect())
                })
                .unwrap_or_default()
        };
        candidates.extend(
            named(
                "SELECT DISTINCT section_id FROM section_history WHERE id BETWEEN ?1 AND ?2",
                history,
            )
            .into_iter()
            .chain(named(
                "SELECT DISTINCT section_id FROM section_geometry WHERE rowid BETWEEN ?1 AND ?2",
                geometry,
            ))
            .filter(|id| !held_before.contains(id.as_str())),
        );
        let Ok(mut held) = self.db.prepare(&format!(
            "SELECT EXISTS (SELECT 1 FROM section_history
                            WHERE section_id = ?1 AND id NOT BETWEEN ?2 AND ?3)
                 OR EXISTS (SELECT 1 FROM section_geometry
                            WHERE section_id = ?1 AND rowid NOT BETWEEN ?4 AND ?5)
                 OR EXISTS (SELECT 1 FROM section_pins WHERE section_id = ?1)
                 OR EXISTS (SELECT 1 FROM section_intents WHERE id = ?1)
                 OR EXISTS (SELECT 1 FROM sections
                            WHERE id = ?1 AND NOT ({DERIVED_SECTION_PREDICATE}))"
        )) else {
            return BTreeSet::new();
        };
        candidates.retain(|id| {
            !held
                .query_row(
                    rusqlite::params![id, history.0, history.1, geometry.0, geometry.1],
                    |row| row.get::<_, bool>(0),
                )
                .unwrap_or(true)
        });
        candidates
    }

    /// Run a replay of detection catalogues through the identity + hysteresis
    /// layer, one hysteresis step per arrival, returning the VISIBLE catalogue
    /// to persist plus the lifecycle events the steps fired: stable ids carried
    /// onto surviving ground, fresh ids minted for new ground, dissolves and
    /// re-cuts debounced. The debounce counts arrivals, so a replay of `n`
    /// steps lands where `n` applies of one step each land, and a step of many
    /// arrivals credits each change with the arrivals dated from the first one
    /// that rode its ground. Operates on
    /// `identity` (a clone the caller commits only on a durable save) so a
    /// failed save never advances the registry past the DB; the events become
    /// durable in the same save transaction, so a rolled-back save also drops
    /// them. A replay with no step moves nothing and fires nothing.
    pub(crate) fn section_identity_apply_into<K: Ord>(
        &self,
        identity: &mut SectionIdentity,
        replay: SectionReplay<K>,
    ) -> SqlResult<ReplayApplied> {
        let context = ReplayContext::capture(self)?;
        let section_ids = self.sections.iter().map(|s| s.id.clone()).collect();
        Ok(ReplaySource::replay(
            identity,
            replay,
            ReplaySource {
                context: &context,
                metadata: &self.activity_metadata,
                boundary_records: &self.boundary_records,
                section_ids: &section_ids,
                conn: &self.db,
            },
        ))
    }
}

impl ReplayContext {
    fn capture(engine: &PersistentEngine) -> SqlResult<Self> {
        let config = engine.section_config.clone();
        let (intent_grounds, intent_ids) = engine.durable_intent_rows();
        let sports = config.pool_sports.then(|| {
            engine
                .activity_metadata
                .iter()
                .map(|(id, metadata)| (id.clone(), metadata.sport_type.clone()))
                .collect()
        });
        let superseded_ids = engine.superseded_section_ids();
        let mut stored_ids = engine.stored_section_ids()?;
        stored_ids.retain(|id| !superseded_ids.contains(id));
        // Every id a restore recorded stays out of an ordinary mint, even once
        // its ground has gone: a saved view or a link still names it.
        let kept = crate::persistence::kept_ids::kept_ids(&engine.db)?.sections;
        let kept_lines = engine
            .sections
            .iter()
            .filter(|s| !s.is_user_defined && kept.contains(&s.id))
            .map(|s| (s.id.clone(), s.polyline.clone()))
            .collect();
        stored_ids.extend(kept);
        Ok(Self {
            config,
            intent_grounds,
            intent_ids,
            accepted_bounds: engine.accepted_section_bounds(),
            stored_ids,
            superseded_ids,
            kept_lines,
            pool: engine.activity_metadata.keys().cloned().collect(),
            sports,
        })
    }
}

impl ReplaySource<'_> {
    fn replay<K: Ord>(
        identity: &mut SectionIdentity,
        replay: SectionReplay<K>,
        source: ReplaySource<'_>,
    ) -> ReplayApplied {
        let mut events: Vec<SectionLifecycleEvent> = Vec::new();
        // The apply this replay feeds writes the registry's view, so nothing
        // is owed once it commits.
        identity.owes_apply = false;
        if replay.steps.is_empty() {
            return ReplayApplied {
                visible: shown_sections(identity, &source.context.pool),
                events,
                raw: None,
            };
        }
        let mut blocks: BTreeMap<K, Vec<FrequentSection>> = BTreeMap::new();
        let mut stepped = false;
        for step in replay.steps {
            for (key, block) in step.changed {
                match block {
                    Some(sections) => {
                        blocks.insert(key, sections);
                    }
                    None => {
                        blocks.remove(&key);
                    }
                }
            }
            let raw: Vec<&FrequentSection> = blocks.values().flatten().collect();
            stepped |= Self::step(identity, &source, &raw, &step.arrival, &mut events);
        }
        // A registry seeded from a backup stays held through the whole replay,
        // so a ride it had counted that replays after a new one is not counted
        // again. Once a step has brought a ride of its own outside a download,
        // it is this library's registry.
        if stepped {
            identity.resumed = false;
        }

        ReplayApplied {
            visible: shown_sections(identity, &source.context.pool),
            events,
            raw: Some(blocks.into_values().flatten().collect()),
        }
    }

    /// One hysteresis step of a replay: the raw catalogue cut after `arrival`,
    /// its fired lifecycle events appended to `events`. False when the
    /// registry held instead of stepping.
    fn step(
        identity: &mut SectionIdentity,
        source: &ReplaySource<'_>,
        raw: &[&FrequentSection],
        arrival: &Arrival,
        events: &mut Vec<SectionLifecycleEvent>,
    ) -> bool {
        let ctx = source.context;
        if identity.resumed {
            // A registry seeded from a backup already counted every ride it
            // has seen, so a step that brings none of another is held: the
            // registry stays as the backup left it. So is one while a download
            // is still storing, which may yet bring back rides the backup
            // counted: letting go of those now would count each again when it
            // arrives. Once the download has ended, a step that brings a ride
            // of another lets go of what the restore never brought back, then
            // steps as any, with every ride held meanwhile arriving together.
            if arrivals_of(arrival, &ctx.pool, &identity.seen).is_empty()
                || identity.ingest.as_ref().is_some_and(|i| i.downloading)
            {
                return false;
            }
            purge_absent(identity, &ctx.pool);
        }
        let config = &ctx.config;
        let (intent_grounds, intent_ids) = (&ctx.intent_grounds, &ctx.intent_ids);

        // RELINQUISH: a row whose real id now belongs to a durable-intent DB row
        // has handed identity ownership to that row. Stop carrying it (and stop
        // debounce-dissolving it) so the registry and the spared DB row do not
        // both represent one ground.
        let relinquish: Vec<String> = identity
            .rows
            .iter()
            .filter(|(_, r)| intent_ids.contains(&r.real_id))
            .map(|(pid, _)| pid.clone())
            .collect();
        for pid in relinquish {
            identity.rows.remove(&pid);
            identity.graves.remove(&pid);
            identity.hysteresis.forget(&pid);
        }

        // A durable claim can also land on DEAD ground: the corridor
        // tombstoned, its payload moved to the graves, and the user then
        // claimed the ground with a custom or accepted row. Relinquish by
        // real id cannot reach it (the claim minted its own DB id), so sweep
        // by ground: any tombstone whose retained ground a durable-intent row
        // now owns is forgotten, grave included. Without this the grave pins
        // the dead id forever, and a later re-emergence would restore a
        // ground the DB row already represents, the same double-ownership
        // the live-row relinquish prevents.
        let claimed: Vec<String> = identity
            .hysteresis
            .tombstone_ids()
            .into_iter()
            .filter(|pid| {
                identity
                    .hysteresis
                    .tombstone_ground_of(pid)
                    .is_some_and(|g| ground_owned_by_intent(g, intent_grounds))
            })
            .collect();
        for pid in claimed {
            identity.graves.remove(&pid);
            identity.hysteresis.forget(&pid);
        }

        // SUPPRESS: drop any candidate whose ground a durable-intent row already
        // owns. The durable row represents that ground; a fresh auto section for
        // it is the collision. This is the custom-section rule generalised.
        let raw: Vec<&FrequentSection> = raw
            .iter()
            .copied()
            .filter(|s| {
                !s.is_user_defined
                    && !ground_owned_by_intent(&s.polyline, intent_grounds)
                    && !bbox_dominated(&s.polyline, &ctx.accepted_bounds)
            })
            .collect();

        // Step the pure hysteresis and learn which visible id each candidate
        // resolved to (carry/split/merge -> inherited id, new/restore -> fresh)
        // and whether the pure layer adopted the candidate's geometry.
        //
        // COMPETITION NOTE. A prior mid re-cut debounce competes in
        // `plan_identity` on the batch geometry it is re-cutting TO (its
        // pending target), not its frozen footprint: the FOLD-level fix the
        // [`MERGE_MUTUAL_FLOOR`] note points at. Two residual exposures, each
        // re-checked against the pure layer on 2026-08-31. CLOSED 2026-09-06:
        // the FIRST divergent step used to compete on the held footprint,
        // because a target is only written after the plan it would have fed.
        // The step now plans twice and competes a materially re-cutting prior
        // on the candidate the first pass matched it to. STILL OPEN: a
        // dissolve-pending prior with no re-cut behind it carries no target at
        // all, and seeding cannot reach it either, since it has no matched
        // candidate to seed from and its held footprint is the only geometry
        // it has, so it competes on its stale ground. ACCEPTED: a marginal
        // one-sided senior capture needs no debounce. [`MERGE_SIZE_RATIO`] at
        // 0.3 demotes a contained senior carrying under that share of the
        // candidate's metres out of the containment tier, so only a capture
        // above that share is still accepted; [`MERGE_MUTUAL_FLOOR`] stays at
        // 0.0 as the untargeted knob. The streaks are NOT an exposure. Since the two-streak ledger, a re-cut
        // debounce carries the dissolve streak through and a dissolve debounce
        // carries the re-cut streak through, so no capture erases the absence
        // evidence a rotation accumulated.
        let candidates: Vec<CandidateSection> = raw
            .iter()
            .map(|s| CandidateSection::from_section(s))
            .collect();
        // Whether a cut counted a ride: membership is the cut's verdict
        // wherever the cut looked, and the held line judges only what it never
        // saw.
        let judged = |cut: &FrequentSection, aid: &str| {
            cut_judged(source.metadata, config.pool_sports, cut, aid)
        };
        // The registry's half of the agreement floor. The pure layer adopts an
        // agreeing extent only while the passes hold; members are this side's
        // evidence, and a prior member the cut left out would leave the section
        // silently on adoption. Reporting the loss makes it a debounced re-cut
        // the ledger narrates instead.
        let rows = &identity.rows;
        let members_shed = |pid: &str, j: usize| -> (usize, usize) {
            let Some(row) = rows.get(pid) else {
                return (0, 0);
            };
            let cand = raw[j];
            let shed = row
                .section
                .activity_ids
                .iter()
                .filter(|aid| !cand.activity_ids.contains(aid) && judged(cand, aid))
                .count();
            (shed, row.section.activity_ids.len())
        };
        let loses_a_member = |pid: &str, j: usize| -> bool { members_shed(pid, j).0 > 0 };
        // The share of the held section's rides a longer cut leaves off, which
        // decides whether that cut is the section re-drawn or ground of its own.
        let shed_share = |pid: &str, j: usize| -> f64 {
            let (shed, held) = members_shed(pid, j);
            if held == 0 {
                0.0
            } else {
                shed as f64 / held as f64
            }
        };
        // What arrived this step. A change that fires now was around these
        // and around whatever arrived while it was pending.
        let arrivals = arrivals_of(arrival, &ctx.pool, &identity.seen);
        // The arrivals' tracks, for the credit below and the fold. Read up
        // front so the reconcile below borrows nothing from `self`.
        let new_tracks: BTreeMap<String, Vec<GpsPoint>> = arrivals
            .iter()
            .filter_map(|id| {
                super::super::activities::pooled::gps_track(source.conn, id)
                    .map(|track| (id.clone(), track))
            })
            .collect();
        // The step stands for its arrivals one after another in date order,
        // so a change counts every arrival from the first one that rode the
        // ground it moves: one sync per ride would have shown it after each
        // of them. A re-cut is ridden by the members its new cut counted. A
        // retirement is ridden by the members of the cut that took its
        // ground and by any arrival whose track passes the held line, since
        // ground the batch no longer cuts has no cut to count it. A change
        // no arrival rode counts the step alone.
        let ordered = arrival_order(source.conn, &arrivals);
        let rank: HashMap<&str, usize> =
            ordered.iter().enumerate().map(|(i, id)| (*id, i)).collect();
        let first_member = |cut: &FrequentSection| {
            cut.activity_ids
                .iter()
                .filter_map(|aid| rank.get(aid.as_str()).copied())
                .min()
        };
        let first_on_line = |line: &[GpsPoint]| {
            let line = tracematch::PreparedLine::new(line, config)?;
            ordered.iter().position(|aid| {
                new_tracks
                    .get(*aid)
                    .is_some_and(|track| !line.portions(aid, track).is_empty())
            })
        };
        let credit = |pid: &str, change: PendingChange<'_>| -> u32 {
            let first = match change {
                PendingChange::Recut(j) => first_member(raw[j]),
                PendingChange::Retire { survivor, .. } => {
                    let held = rows.get(pid).map(|r| r.section.polyline.as_slice());
                    let by_cut = raw
                        .iter()
                        .enumerate()
                        .filter(|(j, cut)| {
                            survivor == Some(*j)
                                || held.is_some_and(|g| shares_ground(g, &cut.polyline))
                        })
                        .filter_map(|(_, cut)| first_member(cut))
                        .min();
                    // No arrival comes before the first, so the tracks are
                    // matched only when the cut did not count it.
                    match by_cut {
                        Some(0) => Some(0),
                        _ => by_cut.into_iter().chain(held.and_then(first_on_line)).min(),
                    }
                }
            };
            first.map_or(1, |i| u32::try_from(ordered.len() - i).unwrap_or(u32::MAX))
        };
        // Tombstones age on arrivals, so a re-detect with none behind it
        // debounces without ageing them.
        let (out, resolutions) = if arrivals.is_empty() {
            identity
                .hysteresis
                .rerun_assign_shedding(&candidates, &loses_a_member, &shed_share)
        } else {
            identity.hysteresis.step_assign_shedding(
                &candidates,
                &loses_a_member,
                &shed_share,
                &credit,
            )
        };
        // The seen set after this step: what the pool still holds of the
        // seen set before it, and this step's arrivals.
        let now_seen: BTreeSet<String> = identity
            .seen
            .intersection(&ctx.pool)
            .chain(&arrivals)
            .cloned()
            .collect();
        let riders = |lines: &[&[GpsPoint]]| arrivals_on(lines, &new_tracks, config);
        // Each candidate's pure id with the detector's id for its cut, which
        // is what the boundary records name.
        let cut_ids: BTreeMap<String, String> = resolutions
            .iter()
            .zip(&raw)
            .map(|(res, cut)| (res.id.clone(), cut.id.clone()))
            .collect();
        let pid_of_cut: BTreeMap<&str, &str> = cut_ids
            .iter()
            .map(|(pid, cut_id)| (cut_id.as_str(), pid.as_str()))
            .collect();
        let cut_records_of = |pid: &str, rows: &BTreeMap<String, IdentityRow>| {
            let real_id_of = |cut_id: &str| {
                let row = rows.get(*pid_of_cut.get(cut_id)?)?;
                Some(row.real_id.clone())
            };
            cut_ids
                .get(pid)
                .map(|cut_id| cut_records(source.boundary_records, cut_id, &real_id_of))
                .unwrap_or_default()
        };

        // Reconcile the payload map to the pure layer's post-step visible set.
        let old_rows = std::mem::take(&mut identity.rows);
        let old_graves = std::mem::take(&mut identity.graves);
        // Pure id -> real id of every pre-step visible row, captured before
        // the reconcile consumes the map: the emitter translates fired
        // retirements and re-cuts (which name pre-step pure ids) through it.
        let old_sections: BTreeMap<String, Arc<FrequentSection>> = old_rows
            .iter()
            .map(|(pid, r)| (pid.clone(), r.section.clone()))
            .collect();
        let old_real: BTreeMap<String, String> = old_rows
            .iter()
            .map(|(pid, r)| (pid.clone(), r.real_id.clone()))
            .collect();
        // What each pre-step row was shown as, for a retirement whose catalogue
        // row is no longer there to read.
        let old_shown: BTreeMap<String, (Option<String>, f64)> = old_rows
            .iter()
            .map(|(pid, r)| {
                (
                    pid.clone(),
                    (r.section.name.clone(), r.section.distance_meters),
                )
            })
            .collect();
        let mut new_rows: BTreeMap<String, IdentityRow> = BTreeMap::new();

        // Candidates: the pure layer's per-candidate fate drives the branch, so
        // the registry mirrors what the pure layer decided rather than
        // re-deriving carry/restore/mint from its own map membership. A frozen
        // carry keeps the prior payload and folds new activities; an adopted
        // carry mirrors the pure layer's held ground by taking the batch payload
        // wholesale under the carried identity; a restore re-uses the grave's
        // real id; a mint takes a fresh one.
        //
        // The fate and the registry mirror must agree: a carry names a live row,
        // a restore names a grave (or, on a same-step dissolve-and-re-form
        // bounce, the still-live row), a mint names neither. The pure-side
        // `fate_membership_property` proves the fates are membership-honest, so a
        // disagreement here is a mirror desync (a dropped grave from a corrupt
        // identity blob is the known one). Loud in tests via
        // `debug_assert`, degraded to a safe mint in release so a corrupt blob
        // re-mints a fresh id rather than bricking the engine.
        for (j, section) in raw.into_iter().enumerate() {
            let pid = resolutions[j].id.clone();
            let membership_ok = match resolutions[j].fate {
                CandidateFate::CarriedFrozen | CandidateFate::CarriedAdopted => {
                    old_rows.contains_key(&pid)
                }
                // A restore normally names a grave. It names a still-live row
                // when the sustained dissolve fired and the ground re-formed
                // within the SAME step (the pure layer tombstones mid-step and
                // the mint pass matches that fresh tombstone) - the row
                // bounces without ever leaving the registry.
                CandidateFate::Restored => {
                    old_graves.contains_key(&pid) || old_rows.contains_key(&pid)
                }
                CandidateFate::Minted => {
                    !old_rows.contains_key(&pid) && !old_graves.contains_key(&pid)
                }
            };
            debug_assert!(
                membership_ok,
                "identity fate {:?} for {pid} disagrees with the registry mirror",
                resolutions[j].fate
            );

            let cut = section;
            // Moved into whichever branch consumes it (adopt, restore, or the
            // mint fallback); a divergence leaves it for the fallback.
            let mut payload = Some(section);
            let carried = match resolutions[j].fate {
                CandidateFate::CarriedFrozen => old_rows.get(&pid).cloned().map(|mut row| {
                    fold_new_activities(&mut row.section, Some(cut), &judged, &new_tracks, config);
                    row
                }),
                CandidateFate::CarriedAdopted => old_rows.get(&pid).cloned().map(|mut row| {
                    // The batch's polyline, portions, and consensus family are
                    // one coherent unit, so adoption is wholesale; identity
                    // fields carry, and prior members the non-monotone batch
                    // re-clustering dropped are grafted back against the NEW
                    // geometry so membership stays monotone across the adopt.
                    let prior = std::mem::replace(
                        &mut row.section,
                        Arc::new(payload.take().unwrap().clone()),
                    );
                    let adopted = Arc::make_mut(&mut row.section);
                    adopted.id = row.real_id.clone();
                    adopted.name = prior.name.clone();
                    adopted.created_at = prior.created_at.clone();
                    adopted.version = prior.version;
                    adopted.updated_at = prior.updated_at.clone();
                    // The sport is derived from the ground: pooled detection
                    // labels a cut by the traffic that runs it, so an adopted
                    // carry takes the cut's label and two libraries with the
                    // same ground agree whichever sport arrived first. A
                    // frozen carry keeps the prior payload, label included.
                    graft_prior_members(
                        source.conn,
                        Arc::make_mut(&mut row.section),
                        cut,
                        &prior,
                        &judged,
                        config,
                    );
                    // An adopted carry keeps learning new traffic exactly as a
                    // frozen one does: the batch candidate only carries its own
                    // sport's members, but a new activity of another sport on
                    // the same ground must still join the row this step, or the
                    // cross-sport merge's majority pick hands the corridor to a
                    // freshly minted id and identity breaks on a sport addition.
                    fold_new_activities(&mut row.section, Some(cut), &judged, &new_tracks, config);
                    row
                }),
                // The ground re-emerged; adopt the batch geometry and members
                // but keep the OLD real id and birth date (comes back as
                // itself). The prior is the grave, or the live row on a
                // same-step bounce.
                CandidateFate::Restored => old_graves
                    .get(&pid)
                    .cloned()
                    .or_else(|| old_rows.get(&pid).cloned().map(GraveRow::from))
                    .map(|grave| grave.restore(payload.take().unwrap().clone())),
                CandidateFate::Minted => None,
            };

            let row = carried.unwrap_or_else(|| {
                let mut section = payload.take().expect("payload consumed once").clone();
                // Every id the database holds or has held, the rows the
                // view hides (disabled, superseded, accepted) and the
                // retired included: a mint must never land on one of them.
                let mut taken: BTreeSet<String> = ctx.stored_ids.clone();
                taken.extend(
                    source
                        .section_ids
                        .iter()
                        .filter(|id| !ctx.superseded_ids.contains(*id))
                        .cloned(),
                );
                taken.extend(new_rows.values().map(|r| r.real_id.clone()));
                taken.extend(old_rows.values().map(|r| r.real_id.clone()));
                taken.extend(old_graves.values().map(|r| r.real_id.clone()));
                taken.extend(identity.graves.values().map(|r| r.real_id.clone()));
                let held: BTreeSet<&str> = new_rows
                    .values()
                    .chain(old_rows.values())
                    .map(|r| r.real_id.as_str())
                    .chain(old_graves.values().map(|g| g.real_id.as_str()))
                    .chain(identity.graves.values().map(|g| g.real_id.as_str()))
                    .chain(identity.rows.values().map(|r| r.real_id.as_str()))
                    .collect();
                let real_id =
                    kept_id_on(&section.polyline, &ctx.kept_lines, &held).unwrap_or_else(|| {
                        mint_content_id(&section.polyline, &taken, &mut identity.mint_seq)
                    });
                section.id = real_id.clone();
                // Birth is stamped on the payload at mint so it rides the
                // registry blob and the graves: created_at then survives
                // carries, dissolves, and restores instead of re-stamping at
                // every save.
                section.created_at = Some(super::stamp_now());
                IdentityRow {
                    real_id,
                    section: Arc::new(section),
                }
            });
            new_rows.insert(pid, row);
        }

        // Pending-frozen visible ids (a debounced dissolve or re-cut with no
        // candidate this step): keep the prior payload, still folding new
        // activities into it so a held section stays live. No cut drew this
        // ground, so its held line is the only judge there is.
        for pid in identity.hysteresis.visible_ids() {
            if new_rows.contains_key(&pid) {
                continue;
            }
            if let Some(mut row) = old_rows.get(&pid).cloned() {
                fold_new_activities(&mut row.section, None, &judged, &new_tracks, config);
                new_rows.insert(pid, row);
            }
        }

        let split_parent_ids: BTreeSet<&str> = resolutions
            .iter()
            .filter_map(|resolution| resolution.split_from.as_deref())
            .collect();
        let old_parent_lines: BTreeMap<String, Vec<GpsPoint>> = old_rows
            .iter()
            .filter(|(pid, _)| split_parent_ids.contains(pid.as_str()))
            .map(|(pid, row)| (pid.clone(), row.section.polyline.clone()))
            .collect();

        // The line a row held before the step and the cut it holds after,
        // which is the ground a change to it moved.
        let row_lines = |pid: Option<&str>| -> Vec<&[GpsPoint]> {
            let Some(pid) = pid else {
                return Vec::new();
            };
            old_sections
                .get(pid)
                .map(|s| s.polyline.as_slice())
                .into_iter()
                .chain(new_rows.get(pid).map(|r| r.section.polyline.as_slice()))
                .collect()
        };

        // Newly tombstoned ids (a sustained dissolve fired this step): move their
        // identity into the graves so a later re-emergence restores the real id.
        let retired = old_rows
            .into_iter()
            .map(|(pid, row)| (pid, GraveRow::from(row)));
        for (pid, grave) in retired.chain(old_graves) {
            if new_rows.contains_key(&pid) {
                continue;
            }
            if identity.hysteresis.is_tombstoned(&pid) {
                identity.graves.insert(pid, grave);
            }
        }

        // THE EMITTER: one place turns the step's fired changes into durable
        // lifecycle events, keyed by real id. Debounced-but-unfired changes
        // emit nothing (the view has not moved); agreement refinements emit
        // nothing (no visible change to narrate). Reasons and era snapshots
        // are taken at fire time: what was true when the change became
        // visible, not when its streak began.
        // Same-step bounces: restored pids that were still live rows (only a
        // pre-step row appears in old_real; a grave never does). The section
        // visibly never left, so neither the fired dissolve nor the restore
        // is narrated - like an adopted carry, there is no event.
        let bounced: BTreeSet<&String> = resolutions
            .iter()
            .filter(|r| r.fate == CandidateFate::Restored && old_real.contains_key(&r.id))
            .map(|r| &r.id)
            .collect();
        // Split lineage, aggregated parent-side so history reads "split into
        // X and Y": parent real id -> freshly minted sibling real ids.
        let mut split_children: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for res in &resolutions {
            let Some(row) = new_rows.get(&res.id) else {
                continue;
            };
            match res.fate {
                CandidateFate::Minted => {
                    // A split loser records its parent and a discriminator the
                    // read path renders in-locale: a cardinal when the two
                    // pieces separate cleanly, else its ordinal among the
                    // parent's siblings (the parent piece itself is 1).
                    let cut = cut_records_of(&res.id, &new_rows);
                    let split = res.split_from.as_ref().and_then(|ppid| {
                        let parent_real = old_real.get(ppid)?;
                        let siblings = split_children.entry(parent_real.clone()).or_default();
                        siblings.push(row.real_id.clone());
                        let discriminator = new_rows
                            .get(ppid)
                            .and_then(|p| {
                                tracematch::sections::split_direction(
                                    &p.section.polyline,
                                    &row.section.polyline,
                                )
                            })
                            .map(str::to_string)
                            .unwrap_or_else(|| (siblings.len() + 1).to_string());
                        let mut details = serde_json::Map::new();
                        details.insert("split_from".into(), serde_json::json!(parent_real));
                        details.insert("discriminator".into(), serde_json::json!(discriminator));
                        let mut lines: Vec<&[GpsPoint]> = vec![row.section.polyline.as_slice()];
                        lines.extend(old_sections.get(ppid).map(|s| s.polyline.as_slice()));
                        let around: Vec<String> = riders(&lines).into_iter().collect();
                        attribute(&mut details, &around, &cut);
                        Some(details)
                    });
                    let details = split
                        .or_else(|| {
                            let mut details = serde_json::Map::new();
                            explain(&mut details, &cut);
                            (!details.is_empty()).then_some(details)
                        })
                        .map(|details| serde_json::Value::Object(details).to_string());
                    events.push(SectionLifecycleEvent {
                        real_id: row.real_id.clone(),
                        kind: "formed",
                        details,
                        geometry: Some(row.section.polyline.clone()),
                        reference: reference_of(&row.section),
                    });
                }
                CandidateFate::Restored => {
                    if !bounced.contains(&res.id) {
                        events.push(SectionLifecycleEvent {
                            real_id: row.real_id.clone(),
                            kind: "restored",
                            details: None,
                            geometry: Some(row.section.polyline.clone()),
                            reference: reference_of(&row.section),
                        });
                    }
                }
                CandidateFate::CarriedAdopted | CandidateFate::CarriedFrozen => {}
            }
        }
        for (parent_real, siblings) in split_children {
            let parent_pid = old_real
                .iter()
                .find(|(_, real)| *real == &parent_real)
                .map(|(pid, _)| pid);
            let parent_line = parent_pid
                .and_then(|pid| old_parent_lines.get(pid))
                .map(Vec::as_slice);
            let mut pieces = siblings.clone();
            if parent_pid
                .and_then(|pid| new_rows.get(pid))
                .is_some_and(|row| row.real_id == parent_real)
            {
                pieces.push(parent_real.clone());
            }
            let progress = |id: &String| {
                parent_line.and_then(|line| {
                    new_rows
                        .values()
                        .find(|row| &row.real_id == id)
                        .and_then(|row| split_piece_progress(line, &row.section.polyline))
                })
            };
            pieces.sort_by(|a, b| match (progress(a), progress(b)) {
                (Some(x), Some(y)) => x.total_cmp(&y).then_with(|| a.cmp(b)),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => a.cmp(b),
            });
            for (index, child) in pieces.iter().enumerate() {
                if child == &parent_real {
                    continue;
                }
                if let Some(event) = events
                    .iter_mut()
                    .find(|event| event.kind == "formed" && &event.real_id == child)
                    && let Some(details) = event
                        .details
                        .as_deref()
                        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
                {
                    let mut details = details.as_object().cloned().unwrap_or_default();
                    details.insert("line_order".into(), serde_json::json!(index + 1));
                    event.details = Some(serde_json::Value::Object(details).to_string());
                }
            }
            let ordered_siblings: Vec<String> =
                pieces.into_iter().filter(|id| id != &parent_real).collect();
            let mut details = section_era_snapshot_on(source.conn, &parent_real);
            details.insert("siblings".into(), serde_json::json!(ordered_siblings));
            let parent = new_rows.iter().find(|(_, r)| r.real_id == parent_real);
            let cut = parent
                .map(|(pid, _)| cut_records_of(pid, &new_rows))
                .unwrap_or_default();
            let lines = row_lines(parent.map(|(pid, _)| pid.as_str()));
            let around: Vec<String> = riders(&lines).into_iter().collect();
            attribute(&mut details, &around, &cut);
            events.push(SectionLifecycleEvent {
                real_id: parent_real,
                kind: "split",
                details: Some(serde_json::Value::Object(details).to_string()),
                geometry: None,
                reference: None,
            });
        }
        for pid in &out.recut_ids {
            let (Some(real_id), Some(row)) = (old_real.get(pid), new_rows.get(pid)) else {
                continue;
            };
            let mut details = section_era_snapshot_on(source.conn, real_id);
            let mut around = identity.around.get(pid).cloned().unwrap_or_default();
            around.extend(riders(&row_lines(Some(pid))));
            let around: Vec<String> = around.into_iter().collect();
            attribute(&mut details, &around, &cut_records_of(pid, &new_rows));
            events.push(SectionLifecycleEvent {
                real_id: real_id.clone(),
                kind: "recut",
                details: Some(serde_json::Value::Object(details).to_string()),
                geometry: Some(row.section.polyline.clone()),
                reference: reference_of(&row.section),
            });
        }
        for retirement in &out.retired {
            if bounced.contains(&retirement.id) {
                continue;
            }
            let Some(real_id) = old_real.get(&retirement.id) else {
                continue;
            };
            let mut details = section_era_snapshot_on(source.conn, real_id);
            super::history::pooled::retirement_snapshot_on(source.conn, real_id, &mut details);
            if let Some((name, distance)) = old_shown.get(&retirement.id) {
                if let Some(name) = name {
                    details
                        .entry("name")
                        .or_insert_with(|| serde_json::json!(name));
                }
                if *distance > 0.0 {
                    details
                        .entry("distance_meters")
                        .or_insert_with(|| serde_json::json!(distance));
                }
            }
            let mut lines = row_lines(Some(&retirement.id));
            if let tracematch::RetireReason::MergedInto { id } = &retirement.reason {
                lines.extend(row_lines(Some(id)));
            }
            let mut around = identity
                .around
                .get(&retirement.id)
                .cloned()
                .unwrap_or_default();
            around.extend(riders(&lines));
            let around: Vec<String> = around.into_iter().collect();
            attribute(&mut details, &around, &CutRecords::default());
            let kind = match &retirement.reason {
                tracematch::RetireReason::Dissolved => "dissolved",
                tracematch::RetireReason::MergedInto { id } => {
                    if let Some(winner) = old_real.get(id) {
                        details.insert("into".into(), serde_json::json!(winner));
                    }
                    "merged"
                }
            };
            events.push(SectionLifecycleEvent {
                real_id: real_id.clone(),
                kind,
                details: Some(serde_json::Value::Object(details).to_string()),
                geometry: None,
                reference: None,
            });
        }

        // The ledger follows the debounce: every id still pending gains this
        // step's arrivals, every other id's accumulation is over.
        let pending = identity.hysteresis.pending_ids();
        identity.around.retain(|pid, _| pending.contains(pid));
        for pid in pending {
            let rode = riders(&row_lines(Some(&pid)));
            identity.around.entry(pid).or_default().extend(rode);
        }

        // Pooled detection labels a cut by the sport its members do. The
        // same rule runs over every carried row here, so the heading is a
        // function of the members and not of which sport arrived first.
        if let Some(sports) = &ctx.sports {
            relabel_by_member_sport(&mut new_rows, sports);
        }

        identity.rows = new_rows;
        identity.seen = now_seen;
        true
    }
}

/// The highest row ids of `section_history` and `section_geometry`, so the
/// rows a save writes are the ones above what it read first.
pub(super) fn ledger_marks(conn: &Connection) -> rusqlite::Result<(i64, i64)> {
    conn.query_row(
        "SELECT (SELECT COALESCE(MAX(id), 0) FROM section_history),
                (SELECT COALESCE(MAX(rowid), 0) FROM section_geometry)",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
}

/// A step's arrivals in the order the debounce counts them: by start date,
/// then by id, with an activity the store holds no date for after every
/// dated one.
fn arrival_order<'a>(conn: &Connection, arrivals: &'a BTreeSet<String>) -> Vec<&'a str> {
    if arrivals.len() < 2 {
        return arrivals.iter().map(String::as_str).collect();
    }
    let mut stmt = conn
        .prepare_cached("SELECT start_date FROM activities WHERE id = ?1")
        .ok();
    let mut dated: Vec<(Option<i64>, &str)> = arrivals
        .iter()
        .map(|id| {
            let date = stmt.as_mut().and_then(|stmt| {
                stmt.query_row([id], |row| row.get::<_, Option<i64>>(0))
                    .ok()
                    .flatten()
            });
            (date, id.as_str())
        })
        .collect();
    dated.sort_by_key(|&(date, id)| (date.is_none(), date, id));
    dated.into_iter().map(|(_, id)| id).collect()
}

/// The era snapshot before the replay's change rewrites the junction rows.
fn section_era_snapshot_on(
    conn: &Connection,
    real_id: &str,
) -> serde_json::Map<String, serde_json::Value> {
    let mut snap = serde_json::Map::new();
    let prs = super::history::current_prs_on(conn, real_id);
    snap.insert("prs".into(), super::history::prs_json(&prs));
    snap
}

impl PersistentEngine {
    /// The registry a backup carried, read from the part
    /// [`shown_sections_for_backup`] wrote, under ids minted here, ready for
    /// [`section_identity_install_seeded`](Self::section_identity_install_seeded).
    ///
    /// Each carried section takes a content id from its line, clear of every
    /// id this library holds or held and of every id in `recorded`, which the
    /// record names and keeps for the sections it carries, those that left the
    /// list among them, and each grave one
    /// from its retained ground. `None` when the part cannot be read: the
    /// restore then leaves the library's own registry, and its next detect cuts
    /// as before.
    pub(crate) fn section_registry_from_backup(
        &self,
        carried: &str,
        recorded: &BTreeSet<String>,
    ) -> Option<SeededRegistry> {
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(carried)
            .ok()?;
        let body = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &bytes)?;
        let mut identity = codec::deserialize_gps_composite::<SectionIdentity>(body).ok()?;
        let mut taken = self.stored_section_ids().ok()?;
        taken.extend(recorded.iter().cloned());
        taken.extend(self.sections.iter().map(|s| s.id.clone()));
        taken.extend(self.identity.real_ids().map(str::to_string));
        let mut seq = 0;
        for row in identity.rows.values_mut() {
            let real_id = mint_content_id(&row.section.polyline, &taken, &mut seq);
            taken.insert(real_id.clone());
            Arc::make_mut(&mut row.section).id.clone_from(&real_id);
            row.real_id = real_id;
        }
        for (pid, grave) in &mut identity.graves {
            let ground = identity.hysteresis.tombstone_ground_of(pid).unwrap_or(&[]);
            let real_id = mint_content_id(ground, &taken, &mut seq);
            taken.insert(real_id.clone());
            grave.real_id = real_id;
        }
        identity.mint_seq = seq;
        identity.ingest = None;
        identity.resumed = true;
        identity.owes_apply = true;
        Some(SeededRegistry(identity))
    }

    /// Put a registry read from a backup in place of this library's, and hold
    /// it until a ride it has not seen arrives outside a download.
    ///
    /// A registry this library already holds is replaced: it is derived from
    /// the rides the re-sync has stored so far, and the restore is the athlete
    /// asking for the library they backed up. The next detect is owed, so it
    /// applies the seeded registry even with every ride already detected. A
    /// download already open carries on, begun afresh on the seeded registry.
    pub(crate) fn section_identity_install_seeded(&mut self, seeded: SeededRegistry) {
        let SeededRegistry(mut identity) = seeded;
        identity.ingest = self
            .identity
            .ingest
            .as_ref()
            .filter(|i| i.downloading)
            .map(|_| {
                Box::new(OpenIngest {
                    downloading: true,
                    ..OpenIngest::default()
                })
            });
        self.identity = identity;
        self.section_identity_persist();
    }

    /// Relinquish a registry row whose ground has just passed to a durable intent
    /// row, so the next detect does not carry (or debounce-dissolve) a ground the
    /// DB row now owns. Called by the mutations (accept/trim/rename/set-ref/merge)
    /// after they promote a section to user-defined. Idempotent: a real id the
    /// registry does not manage is a no-op.
    pub(crate) fn section_identity_relinquish(&mut self, real_id: &str) {
        self.section_identity_relinquish_many(&[real_id.to_owned()]);
    }

    /// Relinquish each of the real ids in one pass, and write the registry once.
    pub(crate) fn section_identity_relinquish_many(&mut self, real_ids: &[String]) {
        let mut changed = false;
        for real_id in real_ids {
            if let Some(base) = self.identity.ingest_base_mut() {
                relinquish_in(base, real_id);
            }
            changed |= relinquish_in(&mut self.identity, real_id);
        }
        if changed {
            self.section_identity_persist();
        }
    }

    /// Re-admit an auto section to the registry under its real id, the one-row
    /// form of [`section_identity_reseed`](Self::section_identity_reseed).
    ///
    /// A reset or an enable hands a row back to the detection wipe after the
    /// registry let it go, so with no prior for its ground the next detect
    /// would mint it a new id and strand its exclusions on the old one. The
    /// section is seeded as one prior under a fresh pure id that the real id is
    /// joined to, without planning it against the rows already held: those
    /// keep their state exactly, and the cost is the one section rather than
    /// the registry, on a tap that blocks the JS thread. The next detect plans
    /// it with the rest. Only if the hysteresis refuses the seed, or the
    /// registry already holds the id it minted, does the whole registry
    /// reseed. Idempotent: a section already held, user-defined, disabled or
    /// absent from the catalogue is left alone.
    pub(crate) fn section_identity_admit(&mut self, real_id: &str) {
        self.section_identity_admit_many(&[real_id.to_owned()]);
    }

    /// Admit each of the real ids as [`section_identity_admit`](Self::section_identity_admit)
    /// does, and write the registry once for the set.
    pub(crate) fn section_identity_admit_many(&mut self, real_ids: &[String]) {
        let mut changed = false;
        for real_id in real_ids {
            changed |= self.admit_without_write(real_id);
        }
        if changed {
            self.section_identity_persist();
        }
    }

    /// Whether the registry took the section in or was rebuilt for it, so the
    /// caller owes a write.
    fn admit_without_write(&mut self, real_id: &str) -> bool {
        if self.identity.rows.values().any(|r| r.real_id == real_id) {
            return false;
        }
        let Some(section) = self
            .sections
            .iter()
            .find(|s| s.id == real_id && !s.is_user_defined)
            .map(|s| self.with_excluded_members(s))
        else {
            return false;
        };

        // The registry an open ingest began on is handed the row too, or the
        // ingest's next run would mint the ground a new id. A refused seed
        // there leaves it to that run.
        if let Some(base) = self.identity.ingest_base_mut()
            && !base.rows.values().any(|r| r.real_id == real_id)
        {
            admit_in(base, real_id, Arc::clone(&section));
        }
        // A reseed rebuilds the hysteresis too, so a seed the registry cannot
        // join needs no undoing.
        if !admit_in(&mut self.identity, real_id, section) {
            self.section_identity_reseed();
        }
        true
    }

    /// Drop a removed activity from every visible section the registry carries
    /// and from the in-memory catalogue, and forget it as seen so a later re-add
    /// folds it back in. A grave holds no members: a restore takes them from
    /// the batch, which no longer has the activity. The append-only fold otherwise
    /// keeps a removed contributor as a phantom member, which the activity_id
    /// foreign key now (correctly) refuses to persist, aborting the whole
    /// detection apply. Ground is untouched: only the gone activity leaves;
    /// the section's geometry and other members stay.
    pub(crate) fn section_identity_purge_activity(&mut self, activity_id: &str) {
        if self.section_identity_purge_activity_in_memory(activity_id) {
            self.section_identity_persist();
        }
    }

    /// Update the registry and section tier without writing rows.
    pub(crate) fn section_identity_purge_activity_in_memory(&mut self, activity_id: &str) -> bool {
        purge_activity_from_tiers(&mut self.identity, &mut self.sections, activity_id)
    }
}

#[cfg(test)]
thread_local! {
    static REGISTRY_WRITES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Times the registry has been serialised and written on this thread.
#[cfg(test)]
pub(crate) fn registry_writes() -> usize {
    REGISTRY_WRITES.with(std::cell::Cell::get)
}

/// Stop carrying `real_id` in `identity`. False when it held no such row.
fn relinquish_in(identity: &mut SectionIdentity, real_id: &str) -> bool {
    let pids: Vec<String> = identity
        .rows
        .iter()
        .filter(|(_, r)| r.real_id == real_id)
        .map(|(pid, _)| pid.clone())
        .collect();
    for pid in &pids {
        identity.rows.remove(pid);
        identity.graves.remove(pid);
        identity.hysteresis.forget(pid);
    }
    !pids.is_empty()
}

/// Seed `section` into `identity` as one prior joined to `real_id`. False
/// when the hysteresis refuses the seed or the registry already holds the id
/// it minted.
fn admit_in(identity: &mut SectionIdentity, real_id: &str, section: Arc<FrequentSection>) -> bool {
    let candidate = CandidateSection::from_section(&section);
    match identity.hysteresis.admit(&candidate) {
        Some(pid) if !identity.rows.contains_key(&pid) && !identity.graves.contains_key(&pid) => {
            identity.rows.insert(
                pid,
                IdentityRow {
                    real_id: real_id.to_string(),
                    section,
                },
            );
            true
        }
        _ => false,
    }
}

/// Apply `edit` to a payload visible entry `idx` shares with `row`, and leave
/// both holding the one result. The visible handle is let go first, so the
/// edit is made in place unless something else, a trial registry say, also
/// holds the payload, in which case only this section is copied.
fn edit_shared<R>(
    sections: &mut Vec<Arc<FrequentSection>>,
    idx: usize,
    row: &mut Arc<FrequentSection>,
    edit: impl FnOnce(&mut FrequentSection) -> R,
) -> R {
    drop(sections.swap_remove(idx));
    let out = edit(Arc::make_mut(row));
    sections.push(Arc::clone(row));
    let last = sections.len() - 1;
    sections.swap(idx, last);
    out
}

/// Whether two payloads of one section hold the same passes, in any order.
fn same_members(a: &FrequentSection, b: &FrequentSection) -> bool {
    fn passes(section: &FrequentSection) -> Vec<(&str, u32, u32, u64, &'static str)> {
        let mut passes: Vec<_> = section
            .activity_portions
            .iter()
            .map(|p| {
                (
                    p.activity_id.as_str(),
                    p.start_index,
                    p.end_index,
                    p.distance_meters.to_bits(),
                    p.direction.as_str(),
                )
            })
            .collect();
        passes.sort_unstable();
        passes
    }
    a.activity_ids.len() == b.activity_ids.len()
        && a.activity_portions.len() == b.activity_portions.len()
        && passes(a) == passes(b)
}

/// Encode a section registry for persistence.
pub(crate) fn identity_blob_for(identity: &SectionIdentity) -> Option<Vec<u8>> {
    codec::serialize_named(identity)
        .map(|body| codec::tag_blob(SECTION_IDENTITY_BLOB_VERSION, body))
        .ok()
}

/// The activities a step brings that the registry has not seen.
fn arrivals_of(
    arrival: &Arrival,
    pool: &BTreeSet<String>,
    seen: &BTreeSet<String>,
) -> BTreeSet<String> {
    match arrival {
        Arrival::Unseen => pool.difference(seen).cloned().collect(),
        Arrival::Activity(id) => (pool.contains(id) && !seen.contains(id))
            .then(|| id.clone())
            .into_iter()
            .collect(),
    }
}

/// Every activity the registry has seen or a row carries that `pool` does
/// not hold.
fn absent_from(identity: &SectionIdentity, pool: &BTreeSet<String>) -> BTreeSet<String> {
    identity
        .seen
        .iter()
        .chain(identity.rows.values().flat_map(|r| &r.section.activity_ids))
        .chain(
            identity
                .rows
                .values()
                .flat_map(|r| r.section.activity_portions.iter().map(|p| &p.activity_id)),
        )
        .filter(|id| !pool.contains(*id))
        .cloned()
        .collect()
}

/// Let go of every activity `pool` does not hold, as a removal would.
fn purge_absent(identity: &mut SectionIdentity, pool: &BTreeSet<String>) {
    for activity_id in absent_from(identity, pool) {
        purge_activity_from_tiers(identity, &mut Vec::new(), &activity_id);
    }
}

/// The sections the registry shows over `pool`. A registry held as a backup
/// left it can carry rides a restore has not stored yet: each section is
/// shown with the rides it holds of `pool`, and one holding none is not
/// shown, while the registry keeps them all for when they arrive.
fn shown_sections(
    identity: &SectionIdentity,
    pool: &BTreeSet<String>,
) -> Vec<Arc<FrequentSection>> {
    let absent = if identity.resumed {
        absent_from(identity, pool)
    } else {
        BTreeSet::new()
    };
    identity
        .rows
        .values()
        .filter_map(|row| {
            let mut section = Arc::clone(&row.section);
            for activity_id in &absent {
                if section.activity_ids.contains(activity_id)
                    || section
                        .activity_portions
                        .iter()
                        .any(|p| &p.activity_id == activity_id)
                {
                    drop_from(Arc::make_mut(&mut section), activity_id);
                }
            }
            (!section.activity_ids.is_empty()).then_some(section)
        })
        .collect()
}

/// The section registry as a backup carries it, base64 over the registry
/// blob: the sections the athlete was shown and the changes pending behind
/// them, keyed by ground and holding none of this library's ids.
///
/// Read from the stored registry, which commits with the catalogue it
/// describes. A row whose id a durable row holds travels as that row's own
/// record, so it is let go first, as the next detect would let it go. Every
/// real id is blanked, since a restore mints ids of its own, and every name,
/// since a name travels as its named corridor. The open ingest stays behind.
/// `None` when the library holds no registry with a section in it, or one
/// this build cannot read: the restore then cuts cold, as before.
pub(crate) fn shown_sections_for_backup(conn: &Connection) -> Option<String> {
    use base64::Engine as _;
    let bytes: Vec<u8> = conn
        .query_row(
            "SELECT blob FROM identity_state WHERE key = ?1",
            [SECTION_IDENTITY_KEY],
            |row| row.get(0),
        )
        .ok()?;
    let body = codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &bytes)?;
    let mut identity = codec::deserialize_gps_composite::<SectionIdentity>(body).ok()?;
    for real_id in durable_intent_rows_on(conn).1 {
        relinquish_in(&mut identity, &real_id);
    }
    if identity.rows.is_empty() {
        return None;
    }
    identity.ingest = None;
    identity.resumed = false;
    identity.mint_seq = 0;
    for row in identity.rows.values_mut() {
        row.real_id.clear();
        let section = Arc::make_mut(&mut row.section);
        section.id.clear();
        section.name = None;
    }
    for grave in identity.graves.values_mut() {
        grave.real_id.clear();
        grave.name = None;
    }
    let blob = identity_blob_for(&identity)?;
    Some(base64::engine::general_purpose::STANDARD.encode(blob))
}

/// Take an activity out of a section: whether the section carried it at
/// all, and how many passes left with it.
fn drop_from(section: &mut FrequentSection, activity_id: &str) -> (bool, u32) {
    let ids_before = section.activity_ids.len();
    section.activity_ids.retain(|a| a != activity_id);
    let before = section.activity_portions.len();
    section
        .activity_portions
        .retain(|p| p.activity_id != activity_id);
    let dropped = (before - section.activity_portions.len()) as u32;
    section.visit_count = section.visit_count.saturating_sub(dropped);
    (
        dropped > 0 || section.activity_ids.len() != ids_before,
        dropped,
    )
}

/// Remove an activity from candidate registry and section tiers.
pub(crate) fn purge_activity_from_tiers(
    identity: &mut SectionIdentity,
    sections: &mut Vec<Arc<FrequentSection>>,
    activity_id: &str,
) -> bool {
    /// Whether the section holds the activity at all. Only one that does is
    /// copied out of a shared payload.
    fn carries(section: &FrequentSection, activity_id: &str) -> bool {
        section.activity_ids.iter().any(|a| a == activity_id)
            || section
                .activity_portions
                .iter()
                .any(|p| p.activity_id == activity_id)
    }
    let mut moved = false;
    // The pure layer holds its own count per visible id, and reads a
    // batch that counts fewer passes on an unchanged line as a re-cut.
    // Telling it what left keeps a deletion from narrating one.
    let mut dropped_by_pid: Vec<(String, u32)> = Vec::new();
    for (pid, row) in identity.rows.iter_mut() {
        if !carries(&row.section, activity_id) {
            continue;
        }
        let (touched, dropped) = match sections.iter().position(|s| Arc::ptr_eq(s, &row.section)) {
            Some(idx) => edit_shared(sections, idx, &mut row.section, |section| {
                drop_from(section, activity_id)
            }),
            None => drop_from(Arc::make_mut(&mut row.section), activity_id),
        };
        moved |= touched;
        if dropped > 0 {
            dropped_by_pid.push((pid.clone(), dropped));
        }
    }
    for (pid, dropped) in dropped_by_pid {
        identity.hysteresis.drop_visits(&pid, dropped);
    }
    moved |= identity.seen.remove(activity_id);
    // The registry an open ingest began on loses it too, or the ingest's next
    // run would carry the gone activity back from there.
    if let Some(base) = identity.ingest_base_mut() {
        moved |= purge_activity_from_tiers(base, &mut Vec::new(), activity_id);
    }
    for section in sections.iter_mut() {
        if carries(section, activity_id) {
            drop_from(Arc::make_mut(section), activity_id);
        }
    }
    // The blob is the whole catalogue, and a bulk delete is one call per
    // activity, so an untouched registry writes nothing.
    moved
}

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
    fn accepted_section_bounds(&self) -> Vec<AcceptedBounds> {
        let Ok(mut stmt) = self.db.prepare(
            "SELECT id, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    polyline_blob, polyline_json, representative_activity_id,
                    rep_start_index, rep_end_index, rep_reversed
             FROM sections WHERE is_user_defined = 1 AND bounds_min_lat IS NOT NULL",
        ) else {
            return Vec::new();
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
            Err(_) => return Vec::new(),
        };
        drop(stmt);
        rows.into_iter()
            .filter_map(
                |(
                    [min_lat, max_lat, min_lng, max_lng],
                    blob,
                    json,
                    rep_id,
                    start,
                    end,
                    reversed,
                )| {
                    let reference = geometry::reference(rep_id.as_deref(), start, end, reversed);
                    let ground =
                        geometry::line(&self.db, blob.as_deref(), json.as_deref(), reference)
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
            .collect()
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
    fn durable_intent_rows(&self) -> (Vec<Vec<GpsPoint>>, BTreeSet<String>) {
        durable_intent_rows_on(&self.db)
    }
}

/// [`PersistentEngine::durable_intent_rows`] on a connection of its own.
fn durable_intent_rows_on(conn: &Connection) -> (Vec<Vec<GpsPoint>>, BTreeSet<String>) {
    let mut grounds = Vec::new();
    let mut ids = BTreeSet::new();
    {
        let mut stmt = match conn.prepare(concat!(
            "SELECT id, polyline_blob, polyline_json, representative_activity_id,
                    rep_start_index, rep_end_index, rep_reversed
             FROM sections
             WHERE section_type = 'custom'
                OR is_user_defined = 1
                OR ",
            super::has_original_line!()
        )) {
            Ok(s) => s,
            Err(_) => return (grounds, ids),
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
            Err(_) => return (grounds, ids),
        };
        drop(stmt);
        for (id, blob, json, rep_id, start, end, reversed) in rows {
            ids.insert(id);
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
    }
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
    (grounds, ids)
}

/// Bounding box of an accepted section, in degrees, with its ground.
struct AcceptedBounds {
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    ground: Vec<GpsPoint>,
}

/// How far a candidate may sit from an accepted section's line and still be
/// that section drawn coarsely.
const COARSE_REDRAW_TOL_M: f64 = 150.0;

/// Fraction of `samples` within `tol_m` of the polyline `line`, measured to its
/// segments so a sparsely drawn line is not read as a row of isolated points.
fn fraction_near_line(samples: &[GpsPoint], line: &[GpsPoint], tol_m: f64) -> f64 {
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
fn bbox_dominated(polyline: &[GpsPoint], accepted: &[AcceptedBounds]) -> bool {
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
fn ground_owned_by_intent(polyline: &[GpsPoint], intent_grounds: &[Vec<GpsPoint>]) -> bool {
    intent_grounds.iter().any(|g| shares_ground(polyline, g))
}

/// Whether the detector's cut counted `activity_id` against the line it drew.
///
/// The cut counts every track of its partition, the whole pool under
/// `pool_sports` and one sport otherwise, so a track of the partition it leaves
/// out is one it rejected. The line it counted against can be longer than the
/// line it ships, since a chain meet or a seam clip shortens the drawn line
/// after the count, so the shipped line cannot stand in for that verdict.
fn cut_judged(
    metadata: &HashMap<String, crate::persistence::ActivityMetadata>,
    pooled: bool,
    cut: &FrequentSection,
    activity_id: &str,
) -> bool {
    metadata
        .get(activity_id)
        .is_some_and(|m| pooled || m.sport_type == cut.sport_type)
}

/// One arrival's passes over a carried section: the cut's own passes when the
/// cut counted the ride, which are the rows a batch of the same rides writes,
/// and the held line's when the cut never saw it.
fn arrival_portions<'a>(
    aid: &str,
    track: &[GpsPoint],
    cut: Option<&FrequentSection>,
    judged: &dyn Fn(&FrequentSection, &str) -> bool,
    line: &mut Option<Option<tracematch::PreparedLine<'a>>>,
    polyline: &'a [GpsPoint],
    config: &SectionConfig,
) -> Vec<tracematch::SectionPortion> {
    match cut {
        Some(cut) if judged(cut, aid) => cut
            .activity_portions
            .iter()
            .filter(|p| p.activity_id == aid)
            .cloned()
            .collect(),
        _ => line
            .get_or_insert_with(|| tracematch::PreparedLine::new(polyline, config))
            .as_ref()
            .map(|l| l.portions(aid, track))
            .unwrap_or_default(),
    }
}

/// Append-only fold: add each new activity the cut counts on this ground, and
/// only those. Never removes a member and never adopts the batch's
/// re-clustered set, so a carried section is monotone across an add, the
/// property the strict single-add gates assert. New laps bump `visit_count` in
/// step with the junction rows `save_sections_with_events` will write. The payload is
/// copied only when an arrival joins it, so a carry that gains nothing stays
/// the allocation the visible catalogue shares.
fn fold_new_activities(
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
fn graft_prior_members(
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
        let Some(track) = super::super::activities::pooled::gps_track(conn, &aid) else {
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
    let heart = tracematch::section_heart(polyline)?;
    let (lat, lng) = tracematch::earth_cell(&heart);
    let base = format!("s_{lat}_{lng}");
    if !taken.contains(&base) {
        return Some(base);
    }
    (2u32..)
        .map(|n| format!("{base}_{n}"))
        .find(|id| !taken.contains(id))
}

/// The recorded id a mint on `polyline` takes back: the kept section whose
/// line the ground covers best, among those the registry does not hold.
fn kept_id_on(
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

fn mint_content_id(polyline: &[GpsPoint], taken: &BTreeSet<String>, seq: &mut u64) -> String {
    if let Some(id) = content_id_for(polyline, taken) {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::codec;
    use tempfile::TempDir;
    use tracematch::{
        CandidateSection as PureCandidate, Decision, IdentityParams, PriorSection, RetireReason,
        Retirement, plan_identity_tuned,
    };

    /// Scenario: two sections have their hearts in one cell, one of them
    /// ridden and the other run.
    /// Expected behaviour: the first takes the cell's id and the second its
    /// next ordinal, and neither id names a sport.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_minted_id_names_the_cell_and_no_sport() {
        let line = track();
        let first = content_id_for(&line, &BTreeSet::new()).expect("a line has a heart");
        let second =
            content_id_for(&line, &BTreeSet::from([first.clone()])).expect("a free ordinal");

        assert_eq!(second, format!("{first}_2"));
        for id in [&first, &second] {
            assert!(
                !["ride", "run", "all"]
                    .iter()
                    .any(|sport| id.contains(sport)),
                "{id}"
            );
        }
    }

    /// Scenario: detection hands the registry a cut labelled Ride whose
    /// members are all stored as runs.
    ///
    /// Expected behaviour: the row the registry carries out is labelled Run,
    /// the sport its members do, and not the label it arrived with.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_carried_row_takes_its_members_dominant_sport() {
        let dir = TempDir::new().expect("tempdir");
        let mut engine =
            PersistentEngine::new(dir.path().join("sport.db").to_str().unwrap()).expect("engine");
        for id in ["a1", "a2"] {
            engine
                .add_activity(id.into(), track(), "Run".into())
                .expect("add_activity");
        }
        assert!(engine.section_config.pool_sports);
        let cut = FrequentSection {
            polyline: track(),
            point_density: vec![2; track().len()],
            activity_ids: vec!["a1".to_string(), "a2".to_string()],
            visit_count: 2,
            sport_type: "Ride".to_string(),
            ..sample_registry_section()
        };

        let mut identity = SectionIdentity::default();
        let carried = engine
            .section_identity_apply_into(&mut identity, SectionReplay::whole(vec![cut]))
            .expect("replay")
            .visible;

        assert_eq!(carried.len(), 1, "the cut is carried");
        assert_eq!(carried[0].sport_type, "Run");
    }

    /// A row none of whose members has a known sport keeps its label, and a
    /// row already matching its members is unchanged.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn relabelling_leaves_rows_without_known_member_sports_alone() {
        let row = |id: &str, sport: &str, members: &[&str]| {
            let section = FrequentSection {
                id: id.to_string(),
                sport_type: sport.to_string(),
                activity_ids: members.iter().map(|m| m.to_string()).collect(),
                ..sample_registry_section()
            };
            (
                id.to_string(),
                IdentityRow {
                    real_id: id.to_string(),
                    section: Arc::new(section),
                },
            )
        };
        let mut rows: BTreeMap<String, IdentityRow> = [
            row("a", "Ride", &["r1", "r2", "b1"]),
            row("b", "Ride", &["unknown1"]),
            row("c", "Run", &["r1"]),
        ]
        .into_iter()
        .collect();
        let sports: HashMap<String, String> = [("r1", "Run"), ("r2", "Run"), ("b1", "Ride")]
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();

        relabel_by_member_sport(&mut rows, &sports);

        assert_eq!(rows["a"].section.sport_type, "Run");
        assert_eq!(rows["b"].section.sport_type, "Ride");
        assert_eq!(rows["c"].section.sport_type, "Run");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn split_piece_order_follows_the_parent_line_in_either_direction() {
        let parent: Vec<GpsPoint> = (0..5)
            .map(|i| GpsPoint::new(46.0, 7.0 + i as f64 * 0.001))
            .collect();
        let first = vec![GpsPoint::new(46.0, 7.0002), GpsPoint::new(46.0, 7.0012)];
        let last = vec![GpsPoint::new(46.0, 7.0028), GpsPoint::new(46.0, 7.0038)];
        let reverse: Vec<GpsPoint> = parent.iter().copied().rev().collect();

        assert!(
            split_piece_progress(&parent, &first).unwrap()
                < split_piece_progress(&parent, &last).unwrap()
        );
        assert!(
            split_piece_progress(&reverse, &first).unwrap()
                > split_piece_progress(&reverse, &last).unwrap()
        );
    }

    /// Scenario: a short senior prior sits inside a much longer candidate that
    /// a longer junior also covers. With the size ratio off the senior takes
    /// the candidate on age alone, so the catalogue's memory of a 1.3 km
    /// stretch, its name, birth date and PR era, lands on a 200 m one.
    ///
    /// Expected behaviour: the value this crate actually ships refuses that
    /// inherit, and 0.0 allows it. The pure layer covers the mechanism at
    /// hand-picked ratios; what is pinned here is that the number the engine
    /// hands it is one of the ones that works, since that constant is a single
    /// line nothing else guards.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_shipped_merge_size_ratio_refuses_the_small_senior_capture() {
        let long: Vec<GpsPoint> = (0..120)
            .map(|i| GpsPoint::new(46.0 + i as f64 * 0.0001, 7.0))
            .collect();
        let prior_of = |id: &str, points: &[GpsPoint], created: u64, visits: u32| PriorSection {
            id: id.to_string(),
            polyline: points.to_vec(),
            first_seen: created,
            visit_count: visits,
        };
        let priors = vec![
            prior_of("s_A", &long[..20], 1, 3),
            prior_of("s_B", &long[..90], 2, 9),
        ];
        let next = vec![PureCandidate {
            polyline: long.clone(),
            visit_count: 12,
        }];

        let shipped = plan_identity_tuned(
            &priors,
            &next,
            &IdentityParams {
                merge_mutual_floor: MERGE_MUTUAL_FLOOR,
                merge_size_ratio: MERGE_SIZE_RATIO,
            },
        );
        assert_eq!(
            shipped.decisions,
            vec![Decision::MergeInherit { id: "s_B".into() }],
            "the shipped ratio must hand the corridor to the prior that covers it"
        );
        assert_eq!(
            shipped.retired,
            vec![Retirement {
                id: "s_A".into(),
                reason: RetireReason::MergedInto { id: "s_B".into() },
            }],
            "and the dwarfed senior retires into it rather than being dissolved"
        );

        let off = plan_identity_tuned(
            &priors,
            &next,
            &IdentityParams {
                merge_mutual_floor: MERGE_MUTUAL_FLOOR,
                merge_size_ratio: 0.0,
            },
        );
        assert_eq!(
            off.decisions,
            vec![Decision::MergeInherit { id: "s_A".into() }],
            "at 0.0 the capture is allowed, which is what makes the assertion above a test"
        );
    }

    fn event(kind: &'static str) -> SectionLifecycleEvent {
        SectionLifecycleEvent {
            real_id: "s".into(),
            kind,
            details: None,
            geometry: None,
            reference: None,
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn lifecycle_events_count_as_added_changed_and_retired() {
        let events: Vec<_> = [
            "formed",
            "formed",
            "restored",
            "split",
            "recut",
            "merged",
            "dissolved",
            "dissolved",
        ]
        .into_iter()
        .map(event)
        .collect();
        assert_eq!(
            SectionChangeCounts::from_events(&events),
            SectionChangeCounts {
                added: 3,
                changed: 2,
                retired: 3
            }
        );
        assert_eq!(
            SectionChangeCounts::from_events(&[]),
            SectionChangeCounts::default()
        );
    }

    /// A section with no elevation, which is every section in a library that
    /// pre-dates the 0.4.0 elevation backfill.
    fn section_without_elevation() -> FrequentSection {
        FrequentSection {
            elevation_gain_m: None,
            avg_grade_percent: None,
            ..sample_registry_section()
        }
    }

    fn sample_registry_section() -> FrequentSection {
        FrequentSection {
            id: "s_1700000000000__ab12cd".to_string(),
            name: Some("The Wall".to_string()),
            sport_type: "Ride".to_string(),
            distance_meters: 1200.0,
            point_density: vec![2, 2],
            polyline: vec![
                GpsPoint::with_elevation(46.0, 7.0, 500.0),
                GpsPoint::with_elevation(46.001, 7.0, 510.0),
            ],
            representative_activity_id: "a1".to_string(),
            representative_range: Some((0, 12)),
            representative_reversed: false,
            activity_ids: vec!["a1".to_string()],
            activity_portions: vec![],
            visit_count: 3,
            activity_traces: HashMap::new(),
            confidence: 0.9,
            observation_count: 3,
            average_spread: 4.0,
            scale: None,
            is_user_defined: false,
            stability: 1.0,
            elevation_gain_m: Some(12.0),
            avg_grade_percent: Some(1.5),
            version: 7,
            updated_at: None,
            created_at: None,
            enrichment: Default::default(),
            rank: None,
        }
    }

    /// An engine whose in-memory registry holds one row, so the blob it writes
    /// is the one the launch restore reads.
    fn engine_holding(dir: &TempDir, section: FrequentSection) -> PersistentEngine {
        let path = dir.path().join("identity.db");
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine.identity.rows.insert(
            "s_1".to_string(),
            IdentityRow {
                real_id: section.id.clone(),
                section: Arc::new(section),
            },
        );
        engine
    }

    /// Write the registry the way a catalogue save does, then read it the way
    /// the next launch does.
    fn round_trip(engine: &mut PersistentEngine) -> bool {
        engine.section_identity_persist();
        engine.identity = SectionIdentity::default();
        engine.section_identity_restore()
    }

    /// Scenario: the persisted registry carries `FrequentSection`s, and that
    /// type skips `elevation_gain_m` and `avg_grade_percent` when they are
    /// None. Every section in a library that pre-dates the elevation backfill
    /// has both.
    /// Expected behaviour: the blob reads back. A positional encoding writes a
    /// short array for such a section and every field after it decodes as the
    /// wrong type, which is a registry that can never be restored. The launch
    /// reseeds and re-persists through the same encoder, so the failure repeats
    /// on every launch rather than costing one.
    #[test]
    fn a_registry_holding_a_section_without_elevation_reads_back() {
        let dir = TempDir::new().expect("tempdir");
        let mut engine = engine_holding(&dir, section_without_elevation());

        assert!(
            round_trip(&mut engine),
            "a registry has to survive its own encoding"
        );

        let row = engine.identity.rows.get("s_1").expect("the row");
        assert_eq!(row.section.elevation_gain_m, None);
        assert_eq!(row.section.version, 7);
        assert_eq!(row.section.name.as_deref(), Some("The Wall"));
    }

    #[test]
    fn a_registry_holding_an_elevated_section_reads_back() {
        let dir = TempDir::new().expect("tempdir");
        let mut engine = engine_holding(&dir, sample_registry_section());

        assert!(round_trip(&mut engine));

        let row = engine.identity.rows.get("s_1").expect("the row");
        assert_eq!(row.section.elevation_gain_m, Some(12.0));
        assert_eq!(row.section.version, 7);
    }

    fn entries_mut(value: &mut rmpv::Value) -> &mut Vec<(rmpv::Value, rmpv::Value)> {
        match value {
            rmpv::Value::Map(entries) => entries,
            other => panic!("expected a map, found {other}"),
        }
    }

    fn map_entry_mut<'a>(map: &'a mut rmpv::Value, key: &str) -> &'a mut rmpv::Value {
        entries_mut(map)
            .iter_mut()
            .find(|(k, _)| k.as_str() == Some(key))
            .map(|(_, v)| v)
            .unwrap_or_else(|| panic!("no key {key}"))
    }

    /// Scenario: a registry blob written before the section type dropped its
    /// incremental consensus field still carries that key on every section.
    /// Expected behaviour: it restores. The blob is named, so the unknown key
    /// is skipped and the registry keeps its graves and streaks rather than
    /// reseeding.
    #[test]
    fn a_blob_carrying_a_dropped_section_field_reads_back() {
        let dir = TempDir::new().expect("tempdir");
        let mut engine = engine_holding(&dir, sample_registry_section());

        let body = rmp_serde::to_vec_named(&engine.identity).expect("encode");
        let mut doc = rmpv::decode::read_value(&mut body.as_slice()).expect("generic decode");
        let extra = rmpv::Value::Map(vec![
            ("reference".into(), rmpv::Value::Array(vec![])),
            ("per_point".into(), rmpv::Value::Array(vec![])),
            ("trace_count".into(), 3.into()),
            (
                "absorbed_activity_ids".into(),
                rmpv::Value::Array(vec![rmpv::Value::Array(vec!["a1".into(), 0.into()])]),
            ),
        ]);
        let rows = map_entry_mut(&mut doc, "rows");
        let mut injected = 0;
        for (_, row) in entries_mut(rows) {
            entries_mut(map_entry_mut(row, "section"))
                .push(("consensus_state".into(), extra.clone()));
            injected += 1;
        }
        assert!(injected > 0, "the registry holds a row to inject into");
        let mut old = Vec::new();
        rmpv::encode::write_value(&mut old, &doc).expect("re-encode");
        let tagged = codec::tag_blob(SECTION_IDENTITY_BLOB_VERSION, old);
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO identity_state (key, blob) VALUES (?, ?)",
                rusqlite::params![SECTION_IDENTITY_KEY, tagged],
            )
            .expect("write blob");
        engine.identity = SectionIdentity::default();

        assert!(engine.section_identity_restore());
        let row = engine.identity.rows.get("s_1").expect("the row");
        assert_eq!(row.section.version, 7);
    }

    /// Scenario: a registry blob written before the churn-damping parameters
    /// dropped their dissolve-pressure threshold still carries that key.
    /// Expected behaviour: it restores with its rows and the other parameters
    /// intact, rather than reseeding.
    #[test]
    fn a_blob_carrying_a_dropped_damping_parameter_reads_back() {
        let dir = TempDir::new().expect("tempdir");
        let mut engine = engine_holding(&dir, sample_registry_section());

        let body = rmp_serde::to_vec_named(&engine.identity).expect("encode");
        let mut doc = rmpv::decode::read_value(&mut body.as_slice()).expect("generic decode");
        let params = map_entry_mut(map_entry_mut(&mut doc, "hysteresis"), "params");
        entries_mut(params).push(("dissolve_pressure_hi".into(), 0.7.into()));
        let mut old = Vec::new();
        rmpv::encode::write_value(&mut old, &doc).expect("re-encode");
        let tagged = codec::tag_blob(SECTION_IDENTITY_BLOB_VERSION, old);
        engine
            .db
            .execute(
                "INSERT OR REPLACE INTO identity_state (key, blob) VALUES (?, ?)",
                rusqlite::params![SECTION_IDENTITY_KEY, tagged],
            )
            .expect("write blob");
        engine.identity = SectionIdentity::default();

        assert!(engine.section_identity_restore());
        let row = engine.identity.rows.get("s_1").expect("the row");
        assert_eq!(row.section.version, 7);
    }

    /// The tag is the only thing standing between a blob written by an older
    /// build and a misparse, so a blob carrying any other version reseeds.
    #[test]
    fn a_blob_from_an_older_version_is_refused() {
        let dir = TempDir::new().expect("tempdir");
        let engine = engine_holding(&dir, sample_registry_section());
        let body = codec::serialize_named(&engine.identity).expect("encode");

        for stale in 0..SECTION_IDENTITY_BLOB_VERSION {
            let tagged = codec::tag_blob(stale, body.clone());
            assert!(
                codec::untag_blob(SECTION_IDENTITY_BLOB_VERSION, &tagged).is_none(),
                "version {stale} must not read as the current one"
            );
        }
    }

    /// Every installed device holds a registry written plain, before the
    /// named encoding was compressed. It has to restore rather than reseed.
    #[test]
    fn a_registry_written_plain_by_an_earlier_build_reads_back() {
        let dir = TempDir::new().expect("tempdir");
        let mut engine = engine_holding(&dir, sample_registry_section());
        let plain = codec::tag_blob(
            SECTION_IDENTITY_BLOB_VERSION,
            rmp_serde::to_vec_named(&engine.identity).expect("encode"),
        );
        engine
            .db
            .execute(
                "INSERT INTO identity_state (key, blob, updated_at) VALUES (?, ?, datetime('now'))",
                rusqlite::params![SECTION_IDENTITY_KEY, plain],
            )
            .expect("write the plain blob");
        engine.identity = SectionIdentity::default();

        assert!(engine.section_identity_restore());
        let row = engine.identity.rows.get("s_1").expect("the row");
        assert_eq!(row.section.elevation_gain_m, Some(12.0));
        assert_eq!(row.section.version, 7);

        let compressed = engine.section_identity_blob().expect("encode");
        assert!(compressed.len() < plain.len());
    }

    /// What the version byte is now standing in front of: the encoding this
    /// replaced could not read its own output for such a section.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_positional_encoding_could_not_read_its_own_output() {
        let dir = TempDir::new().expect("tempdir");
        let engine = engine_holding(&dir, section_without_elevation());
        let positional = codec::serialize_gps_composite(&engine.identity).expect("encode");

        assert!(codec::deserialize_gps_composite::<SectionIdentity>(&positional).is_err());
    }

    /// A tombstoned section as it reaches the graves after years of traffic:
    /// a long line, many members and the clock stamps a mint and a recalibration
    /// write.
    fn retired_section(real_id: &str) -> FrequentSection {
        let members: Vec<String> = (0..40).map(|i| format!("ride-{i:04}")).collect();
        FrequentSection {
            id: real_id.to_string(),
            name: Some("Larkspur Climb".to_string()),
            point_density: vec![2; 200],
            polyline: line_at(46.0, 200),
            activity_ids: members,
            visit_count: 40,
            created_at: Some("2021-03-04T05:06:07.123456789+00:00".to_string()),
            updated_at: Some("2024-11-12T13:14:15.123456789+00:00".to_string()),
            ..sample_registry_section()
        }
    }

    /// Scenario: years of turnover leave hundreds of tombstoned sections, and
    /// the registry blob is written on every apply and deep-cloned with it.
    /// Expected behaviour: a grave costs what a restore reads back (its name,
    /// birth date, version, recalibration stamp and sport), not the line and
    /// members of a section nobody can see.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_grave_costs_what_a_restore_reads_and_no_more() {
        const GRAVES: usize = 50;
        // The named body is what a restore decodes and a clone copies. The
        // stored row is deflated, which shrinks the ids below their own length.
        let named = |identity: &SectionIdentity| rmp_serde::to_vec_named(identity).expect("encode");
        let mut identity = SectionIdentity::default();
        let empty = named(&identity).len();
        let mut id_bytes = 0;
        for i in 0..GRAVES {
            let pid = format!("s_{i}");
            let real_id = format!("ride:u0m6q{i:03}");
            id_bytes += pid.len() + real_id.len();
            let section = retired_section(&real_id);
            identity.graves.insert(
                pid,
                IdentityRow {
                    real_id,
                    section: Arc::new(section),
                }
                .into(),
            );
        }
        let full = named(&identity).len();

        let per_grave = (full - empty - id_bytes) / GRAVES;
        assert!(
            per_grave <= 200,
            "a grave costs {per_grave} bytes beyond its ids"
        );
    }

    /// The registry as builds before the slim graves wrote it: every grave
    /// carried its section's whole payload.
    #[derive(Serialize)]
    struct RegistryWithWholeGraves<'a> {
        hysteresis: &'a HysteresisState,
        rows: &'a BTreeMap<String, IdentityRow>,
        graves: BTreeMap<String, IdentityRow>,
        seen: &'a BTreeSet<String>,
        mint_seq: u64,
        around: &'a BTreeMap<String, BTreeSet<String>>,
    }

    /// Scenario: a library updates from a build whose graves carried whole
    /// section payloads. The hill was named and dissolved under that build.
    /// Expected behaviour: the blob restores without a reseed, the grave keeps
    /// the hill's real id, and when the hill is ridden again it re-emerges under
    /// that id with its name and birth date.
    #[test]
    fn a_registry_written_with_whole_graves_restores_and_the_ground_comes_back() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, mut identity) = seeded(&dir);
        let hill_row = {
            let row = identity.rows.values_mut().next().expect("the hill row");
            let hill = Arc::make_mut(&mut row.section);
            hill.name = Some("Larkspur Climb".to_string());
            hill.created_at = Some("2021-03-04T05:06:07+00:00".to_string());
            hill.version = 4;
            row.clone()
        };
        let hill_pid = pure_id_of(&identity, &hill_row.real_id).expect("the hill pid");
        for (ride, catalogue) in VALLEY_RIDES[..3].iter().zip(valley_catalogues()) {
            add_valley_ride(&mut engine, ride);
            engine
                .section_identity_apply_into(&mut identity, SectionReplay::whole(catalogue))
                .expect("replay");
        }
        assert!(identity.hysteresis.is_tombstoned(&hill_pid));

        let older = RegistryWithWholeGraves {
            hysteresis: &identity.hysteresis,
            rows: &identity.rows,
            graves: [(hill_pid.clone(), hill_row.clone())].into_iter().collect(),
            seen: &identity.seen,
            mint_seq: identity.mint_seq,
            around: &identity.around,
        };
        let blob = codec::tag_blob(
            SECTION_IDENTITY_BLOB_VERSION,
            codec::serialize_named(&older).expect("encode"),
        );
        engine
            .db
            .execute(
                "INSERT INTO identity_state (key, blob, updated_at) VALUES (?, ?, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET blob = excluded.blob",
                rusqlite::params![SECTION_IDENTITY_KEY, blob],
            )
            .expect("write the older blob");
        engine.identity = SectionIdentity::default();

        assert!(engine.section_identity_restore(), "no reseed");
        let graves: Vec<(String, String)> = engine
            .identity
            .graves
            .iter()
            .map(|(pid, r)| (pid.clone(), r.real_id.clone()))
            .collect();
        assert_eq!(graves, [(hill_pid.clone(), hill_row.real_id.clone())]);
        let grave = &engine.identity.graves[&hill_pid];
        assert_eq!(grave.name.as_deref(), Some("Larkspur Climb"));
        assert_eq!(
            grave.created_at.as_deref(),
            Some("2021-03-04T05:06:07+00:00")
        );
        assert_eq!(grave.version, 4);
        assert_eq!(grave.sport_type, "Ride");

        engine
            .add_activity("hill-2".into(), hill(), "Ride".into())
            .expect("add_activity");
        let mut restored = engine.identity.clone();
        let applied = engine
            .section_identity_apply_into(
                &mut restored,
                SectionReplay::whole(vec![
                    raw_cut(valley_short(), &VALLEY_RIDES[..3]),
                    raw_cut(hill(), &["hill-1", "hill-2"]),
                ]),
            )
            .expect("replay");

        let hill = applied
            .visible
            .iter()
            .find(|s| s.id == hill_row.real_id)
            .expect("the hill re-emerges under its old id");
        assert_eq!(hill.name.as_deref(), Some("Larkspur Climb"));
        assert_eq!(
            hill.created_at.as_deref(),
            Some("2021-03-04T05:06:07+00:00")
        );
        assert_eq!(hill.version, 4);
        assert_eq!(
            hill.activity_ids,
            ["hill-1", "hill-2"],
            "members from the batch"
        );
        assert!(restored.graves.is_empty());
    }

    fn track() -> Vec<GpsPoint> {
        (0..40)
            .map(|i| GpsPoint {
                latitude: 46.0 + f64::from(i) * 0.000_1,
                longitude: 7.0,
                elevation: None,
            })
            .collect()
    }

    /// An engine holding one stored stream and one durable-intent row whose
    /// line is a real slice of it.
    fn engine_with_durable_row(dir: &TempDir) -> PersistentEngine {
        let path = dir.path().join("intent.db");
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine
            .add_activity("a1".into(), track(), "Ride".into())
            .expect("add_activity");
        let line = track()[0..12].to_vec();
        engine
            .db
            .execute(
                "INSERT INTO sections
                     (id, section_type, name, sport_type, polyline_json, polyline_blob,
                      distance_meters, representative_activity_id, rep_start_index,
                      rep_end_index, geometry_source, created_at, is_user_defined,
                      original_polyline_json)
                 VALUES ('s_trimmed', 'auto', 'Trimmed', 'Ride', NULL, ?, 1200.0,
                         'a1', 0, 12, 'exact', '2026-01-01T00:00:00Z', 0, '[]')",
                rusqlite::params![codec::serialize_track_points(&line)],
            )
            .expect("insert the durable row");
        engine
    }

    /// Scenario: a marginal senior and a dominant junior both merely contained
    /// in one corridor, driven through the registry's own default hysteresis.
    ///
    /// Expected behaviour: the short senior does not take the long corridor and
    /// the prior that described it is not tombstoned.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_shipped_merge_guards_deny_a_marginal_senior_the_corridor() {
        let long: Vec<GpsPoint> = (0..120)
            .map(|i| GpsPoint {
                latitude: 46.0 + f64::from(i) * 0.000_1,
                longitude: 7.0,
                elevation: None,
            })
            .collect();
        let short = long[..20].to_vec();
        let most = long[..90].to_vec();
        let candidate = |polyline: Vec<GpsPoint>, visit_count: u32| CandidateSection {
            polyline,
            visit_count,
        };
        let id_on = |state: &HysteresisState, ground: &[GpsPoint]| {
            state
                .visible_grounds()
                .into_iter()
                .find(|(_, g)| tracematch::mutual_overlap(g, ground) >= 0.85)
                .map(|(id, _)| id)
        };

        let mut state = SectionIdentity::default().hysteresis;
        state.step(&[candidate(short.clone(), 3), candidate(most.clone(), 9)]);
        let a = id_on(&state, &short).expect("the marginal senior is visible");
        let b = id_on(&state, &most).expect("the dominant junior is visible");
        assert_ne!(a, b, "they are two sections");

        for _ in 0..(HysteresisParams::default().k + 2) {
            state.step(&[candidate(long.clone(), 12)]);
        }

        assert!(
            !state
                .ground_of(&a)
                .is_some_and(|g| tracematch::mutual_overlap(g, &long) >= 0.85),
            "the marginal senior must not end up holding the long corridor"
        );
        assert!(
            !state.is_tombstoned(&b),
            "and the section that described that ground must not be tombstoned"
        );
    }

    /// Scenario: a trimmed section keeps its ground through a detect, and the
    /// registry learns which ground that is by reading the row. A cleared
    /// cache is what the read has to survive.
    ///
    /// Expected behaviour: the ground comes back rebuilt from the triple. An
    /// empty one would let the detector re-emit the corridor the user already
    /// shaped, under a second id.
    #[test]
    fn a_durable_intent_ground_rebuilds_after_the_cache_is_cleared() {
        let dir = TempDir::new().expect("tempdir");
        let engine = engine_with_durable_row(&dir);
        engine
            .db
            .execute(
                "UPDATE sections SET polyline_blob = NULL, polyline_json = NULL",
                [],
            )
            .expect("clear the cached geometry");

        let (grounds, ids) = engine.durable_intent_rows();

        assert!(ids.contains("s_trimmed"), "the id is read from the row");
        assert_eq!(
            grounds.iter().map(|g| g.len()).collect::<Vec<_>>(),
            vec![12],
            "the ground has to be rebuilt from the triple, not dropped"
        );
    }

    /// The cached blob is still the first answer, so the ordinary read costs
    /// no rebuild.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_durable_intent_ground_reads_the_cache_when_it_is_there() {
        let dir = TempDir::new().expect("tempdir");
        let engine = engine_with_durable_row(&dir);

        let (grounds, _) = engine.durable_intent_rows();

        assert_eq!(
            grounds.iter().map(|g| g.len()).collect::<Vec<_>>(),
            vec![12]
        );
    }

    /// A line of `n` points running north from `lat`, about 11 m apart.
    fn line_at(lat: f64, n: u32) -> Vec<GpsPoint> {
        (0..n)
            .map(|i| GpsPoint::new(lat + f64::from(i) * 0.000_1, 7.0))
            .collect()
    }

    /// A raw detection cut on `line` whose members are `members`.
    fn raw_cut(line: Vec<GpsPoint>, members: &[&str]) -> FrequentSection {
        FrequentSection {
            id: "raw".to_string(),
            name: None,
            point_density: vec![2; line.len()],
            polyline: line,
            representative_activity_id: members[0].to_string(),
            activity_ids: members.iter().map(|m| m.to_string()).collect(),
            visit_count: members.len() as u32,
            version: 0,
            ..sample_registry_section()
        }
    }

    /// The ground the seed holds, which every later catalogue drops.
    fn hill() -> Vec<GpsPoint> {
        line_at(47.0, 40)
    }

    /// Ground first cut long, then cut to its first half.
    fn valley_long() -> Vec<GpsPoint> {
        line_at(46.0, 40)
    }

    fn valley_short() -> Vec<GpsPoint> {
        line_at(46.0, 20)
    }

    /// An engine holding one hill ride, its registry seeded by one apply of a
    /// catalogue holding the hill.
    fn seeded(dir: &TempDir) -> (PersistentEngine, SectionIdentity) {
        let path = dir.path().join("replay.db");
        let mut engine = PersistentEngine::new(path.to_str().unwrap()).expect("engine");
        engine
            .add_activity("hill-1".into(), hill(), "Ride".into())
            .expect("add_activity");
        let mut identity = SectionIdentity::default();
        let seed = engine
            .section_identity_apply_into(
                &mut identity,
                SectionReplay::whole(vec![raw_cut(hill(), &["hill-1"])]),
            )
            .expect("replay");
        assert_eq!(seed.visible.len(), 1, "the seed holds the hill");
        (engine, identity)
    }

    fn add_valley_ride(engine: &mut PersistentEngine, id: &str) {
        engine
            .add_activity(id.into(), valley_long(), "Ride".into())
            .expect("add_activity");
    }

    const VALLEY_RIDES: [&str; 4] = ["valley-1", "valley-2", "valley-3", "valley-4"];

    /// The raw catalogue detection cut after each valley ride: the hill is gone
    /// from the first, the valley is cut long by the first and short after,
    /// and the fourth ride changes no cut.
    fn valley_catalogues() -> Vec<Vec<FrequentSection>> {
        vec![
            vec![raw_cut(valley_long(), &VALLEY_RIDES[..1])],
            vec![raw_cut(valley_short(), &VALLEY_RIDES[..2])],
            vec![raw_cut(valley_short(), &VALLEY_RIDES[..3])],
            vec![raw_cut(valley_short(), &VALLEY_RIDES[..3])],
        ]
    }

    /// The same catalogues as a replay of the blocks each ride changed.
    fn valley_replay() -> SectionReplay<&'static str> {
        let mut catalogues = valley_catalogues().into_iter();
        let mut next = || catalogues.next().expect("a catalogue per ride");
        let step = |ride: &str, changed| ReplayStep {
            arrival: Arrival::Activity(ride.to_string()),
            changed,
        };
        SectionReplay::new(vec![
            step(
                VALLEY_RIDES[0],
                vec![("hill", None), ("valley", Some(next()))],
            ),
            step(VALLEY_RIDES[1], vec![("valley", Some(next()))]),
            step(VALLEY_RIDES[2], vec![("valley", Some(next()))]),
            step(VALLEY_RIDES[3], Vec::new()),
        ])
    }

    /// The registry with the birth stamps cleared, which read the clock.
    fn registry_bytes(identity: &SectionIdentity) -> Vec<u8> {
        let mut identity = identity.clone();
        for row in identity.rows.values_mut() {
            Arc::make_mut(&mut row.section).created_at = None;
        }
        for grave in identity.graves.values_mut() {
            grave.created_at = None;
        }
        codec::serialize_named(&identity).expect("encode")
    }

    fn catalogue_json<S: std::borrow::Borrow<FrequentSection>>(
        sections: &[S],
    ) -> serde_json::Value {
        let cleared: Vec<FrequentSection> = sections
            .iter()
            .map(|s| s.borrow().clone())
            .map(|mut s| {
                s.created_at = None;
                s
            })
            .collect();
        serde_json::to_value(cleared).expect("encode")
    }

    type EventRow = (
        String,
        &'static str,
        Option<String>,
        Option<Vec<GpsPoint>>,
        Option<(String, u32, u32, bool)>,
    );

    fn event_rows(events: &[SectionLifecycleEvent]) -> Vec<EventRow> {
        events
            .iter()
            .map(|e| {
                (
                    e.real_id.clone(),
                    e.kind,
                    e.details.clone(),
                    e.geometry.clone(),
                    e.reference.clone(),
                )
            })
            .collect()
    }

    fn around_of(event: &EventRow) -> Vec<String> {
        event
            .2
            .as_deref()
            .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
            .and_then(|d| d.get("around").cloned())
            .map(|a| serde_json::from_value(a).expect("a list of ids"))
            .unwrap_or_default()
    }

    fn pure_id_of(identity: &SectionIdentity, real_id: &str) -> Option<String> {
        let row = identity.rows.iter().map(|(pid, r)| (pid, &r.real_id));
        let grave = identity.graves.iter().map(|(pid, g)| (pid, &g.real_id));
        row.chain(grave)
            .find(|(_, id)| *id == real_id)
            .map(|(pid, _)| pid.clone())
    }

    /// Scenario: four rides arrive after a seed that holds the hill, and the
    /// catalogue cut after each of them drops the hill and cuts the valley,
    /// long after the first and short after the rest. Once as one detect per
    /// ride, once as one detect for all four whose catalogues are replayed.
    /// Expected behaviour: both land on the same visible catalogue, ids,
    /// pending ledger, tombstones and events. The hill dissolves on the third
    /// arrival and its retirement names none of them, since none rode it; the
    /// valley minted at the first is re-cut at the fourth, a step whose
    /// catalogue is carried over unchanged.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_replay_of_arrivals_lands_where_one_apply_per_arrival_lands() {
        let one_by_one_dir = TempDir::new().expect("tempdir");
        let (mut one_by_one, mut one_by_one_identity) = seeded(&one_by_one_dir);
        let hill_id = one_by_one_identity
            .rows
            .values()
            .next()
            .expect("the hill row")
            .real_id
            .clone();
        let mut one_by_one_events = Vec::new();
        let mut one_by_one_visible = Vec::new();
        for (ride, catalogue) in VALLEY_RIDES.iter().zip(valley_catalogues()) {
            add_valley_ride(&mut one_by_one, ride);
            let applied = one_by_one
                .section_identity_apply_into(
                    &mut one_by_one_identity,
                    SectionReplay::whole(catalogue),
                )
                .expect("replay");
            let rows = event_rows(&applied.events);
            let kinds: Vec<&str> = rows.iter().map(|e| e.1).collect();
            match *ride {
                "valley-1" => assert_eq!(kinds, ["formed"], "the valley is minted"),
                "valley-3" => {
                    assert_eq!(
                        kinds,
                        ["dissolved"],
                        "the hill dissolves on the third arrival"
                    );
                    assert_eq!(rows[0].0, hill_id);
                    assert!(
                        around_of(&rows[0]).is_empty(),
                        "no arrival rode the hill, so none is around its dissolve"
                    );
                }
                "valley-4" => {
                    assert_eq!(kinds, ["recut"], "the short cut held for three arrivals");
                    assert_eq!(around_of(&rows[0]), VALLEY_RIDES[1..].to_vec());
                }
                _ => assert!(kinds.is_empty(), "{ride} fires nothing"),
            }
            one_by_one_events.extend(rows);
            one_by_one_visible = applied.visible;
        }

        let replay_dir = TempDir::new().expect("tempdir");
        let (mut replayed, mut replayed_identity) = seeded(&replay_dir);
        for ride in VALLEY_RIDES {
            add_valley_ride(&mut replayed, ride);
        }
        let applied = replayed
            .section_identity_apply_into(&mut replayed_identity, valley_replay())
            .expect("replay");

        assert_eq!(
            catalogue_json(&applied.visible),
            catalogue_json(&one_by_one_visible)
        );
        assert_eq!(event_rows(&applied.events), one_by_one_events);
        assert_eq!(
            registry_bytes(&replayed_identity),
            registry_bytes(&one_by_one_identity),
            "ids, pending ledger, tombstones and seen set agree"
        );
        let hill_pid = pure_id_of(&replayed_identity, &hill_id).expect("the hill's grave");
        assert!(replayed_identity.hysteresis.is_tombstoned(&hill_pid));
        assert_eq!(
            catalogue_json(&applied.raw.expect("the last step's catalogue")),
            catalogue_json(&valley_catalogues()[3]),
            "the raw catalogue is the last step's"
        );
    }

    /// A fork record naming `sections`, at `at`, whose branch collected
    /// `collected`.
    fn fork_record(
        at: &GpsPoint,
        sections: &[&str],
        collected: &[&str],
    ) -> tracematch::BoundaryRecord {
        tracematch::BoundaryRecord {
            latitude: at.latitude,
            longitude: at.longitude,
            section_ids: sections.iter().map(|s| s.to_string()).collect(),
            reason: tracematch::BoundaryReason::Fork {
                through: 3,
                needed: 2.0,
                branch_leavers: collected.len() as u32,
                branch_activity_ids: collected.iter().map(|s| s.to_string()).collect(),
            },
        }
    }

    /// Scenario: the valley is re-cut short on the fourth ride. Two forks sit
    /// on the end of the short line, one naming the valley's cut and one
    /// naming a neighbour's, and a third names the valley's cut from a cell
    /// away from either end, since the coordinate is taken on the evidence
    /// grid before the drawn ends move.
    /// Expected behaviour: the re-cut names the activities of the two forks
    /// that name its cut, and not the neighbour's, whatever the distances.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_change_names_the_forks_that_name_its_cut() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, mut identity) = seeded(&dir);
        let end = *valley_short().last().expect("a line");
        let away = GpsPoint::new(end.latitude + 0.003, end.longitude + 0.003);
        for (ride, catalogue) in VALLEY_RIDES.iter().zip(valley_catalogues()) {
            add_valley_ride(&mut engine, ride);
            let catalogue: Vec<FrequentSection> = catalogue
                .into_iter()
                .map(|mut cut| {
                    cut.id = "sec_ride_0".into();
                    cut
                })
                .collect();
            engine.boundary_records = vec![
                fork_record(&end, &["sec_ride_0", "sec_ride_1"], &["spur-1"]),
                fork_record(&end, &["sec_ride_1", "sec_ride_2"], &["other-1"]),
                fork_record(&away, &["sec_ride_0"], &["spur-2"]),
            ];
            let applied = engine
                .section_identity_apply_into(&mut identity, SectionReplay::whole(catalogue))
                .expect("replay");
            engine.boundary_records.clear();
            if *ride != "valley-4" {
                continue;
            }
            let rows = event_rows(&applied.events);
            let [recut] = rows.as_slice() else {
                panic!("one re-cut on the fourth ride, got {rows:?}");
            };
            assert_eq!(recut.1, "recut");
            let fork_around: Vec<String> = recut
                .2
                .as_deref()
                .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
                .and_then(|d| d.get("fork_around").cloned())
                .map(|a| serde_json::from_value(a).expect("a list of ids"))
                .unwrap_or_default();
            assert_eq!(fork_around, ["spur-1", "spur-2"]);
        }
    }

    /// A record at `at` naming `sections`, for `reason`.
    fn boundary_record(
        at: &GpsPoint,
        sections: &[&str],
        reason: tracematch::BoundaryReason,
    ) -> tracematch::BoundaryRecord {
        tracematch::BoundaryRecord {
            latitude: at.latitude,
            longitude: at.longitude,
            section_ids: sections.iter().map(|s| s.to_string()).collect(),
            reason,
        }
    }

    fn boundaries_of(event: &EventRow) -> Option<serde_json::Value> {
        event
            .2
            .as_deref()
            .and_then(|d| serde_json::from_str::<serde_json::Value>(d).ok())
            .and_then(|d| d.get("boundaries").cloned())
    }

    /// Scenario: every detect of the valley carries a fork and a seam clip
    /// naming the valley's cut, a traffic cliff naming only a neighbour, and
    /// a backoff naming no section. The valley is minted on the first ride
    /// and re-cut short on the fourth.
    /// Expected behaviour: the formed and the re-cut events each keep the
    /// reasons that name the valley's cut, in the detector's order, keyed by
    /// the reason's kind with its own numbers. The fork's activities stay
    /// under `fork_around` and are not written twice. The neighbour's cliff
    /// and the backoff are kept by neither. A step that fires no event keeps
    /// nothing.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_change_keeps_the_reasons_that_name_its_cut() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, mut identity) = seeded(&dir);
        let end = *valley_short().last().expect("a line");
        for (ride, catalogue) in VALLEY_RIDES.iter().zip(valley_catalogues()) {
            add_valley_ride(&mut engine, ride);
            let catalogue: Vec<FrequentSection> = catalogue
                .into_iter()
                .map(|mut cut| {
                    cut.id = "sec_ride_0".into();
                    cut
                })
                .collect();
            engine.boundary_records = vec![
                fork_record(&end, &["sec_ride_0", "sec_ride_1"], &["spur-1"]),
                boundary_record(
                    &end,
                    &["sec_ride_1"],
                    tracematch::BoundaryReason::TrafficCliff { thin: 1, thick: 6 },
                ),
                boundary_record(
                    &end,
                    &["sec_ride_0"],
                    tracematch::BoundaryReason::SeamClip {
                        clipped_metres: 40.0,
                        kept_metres: 160.0,
                    },
                ),
                boundary_record(
                    &end,
                    &[],
                    tracematch::BoundaryReason::Backoff {
                        represented: 5,
                        probed: 6,
                        score_metres: 12.5,
                    },
                ),
            ];
            let applied = engine
                .section_identity_apply_into(&mut identity, SectionReplay::whole(catalogue))
                .expect("replay");
            engine.boundary_records.clear();
            let rows = event_rows(&applied.events);
            let (latitude, longitude) = (end.latitude, end.longitude);
            let expected = serde_json::json!([
                {"kind": "fork", "through": 3, "needed": 2.0, "branch_leavers": 1,
                 "latitude": latitude, "longitude": longitude},
                {"kind": "seam_clip", "clipped_metres": 40.0, "kept_metres": 160.0,
                 "latitude": latitude, "longitude": longitude},
            ]);
            match *ride {
                "valley-1" => {
                    let [formed] = rows.as_slice() else {
                        panic!("the valley is minted, got {rows:?}");
                    };
                    assert_eq!(formed.1, "formed");
                    assert_eq!(boundaries_of(formed), Some(expected));
                }
                "valley-4" => {
                    let [recut] = rows.as_slice() else {
                        panic!("one re-cut on the fourth ride, got {rows:?}");
                    };
                    assert_eq!(recut.1, "recut");
                    assert_eq!(boundaries_of(recut), Some(expected));
                }
                _ => assert!(
                    rows.iter().all(|row| boundaries_of(row).is_none()),
                    "{ride} keeps no reason, got {rows:?}"
                ),
            }
        }
    }

    /// Scenario: a fork record names the valley's cut and a neighbour, and a
    /// traffic cliff names only the neighbour.
    /// Expected behaviour: the valley keeps the fork with the place it was
    /// taken at and the neighbour's persisted id, a neighbour that has no
    /// persisted row is left out, and the cliff is not the valley's.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_kept_reason_names_its_place_and_its_neighbour_by_persisted_id() {
        let at = GpsPoint::new(46.002, 7.001);
        let records = vec![
            fork_record(&at, &["cut_a", "cut_b"], &["spur-1"]),
            fork_record(&at, &["cut_a", "cut_gone"], &[]),
            boundary_record(
                &at,
                &["cut_b"],
                tracematch::BoundaryReason::TrafficCliff { thin: 1, thick: 6 },
            ),
        ];
        let real_id_of = |cut_id: &str| (cut_id == "cut_b").then(|| "real_b".to_string());
        let kept = cut_records(&records, "cut_a", &real_id_of);
        assert_eq!(kept.reasons.len(), 2);
        assert_eq!(kept.reasons[0]["neighbours"], serde_json::json!(["real_b"]));
        assert_eq!(kept.reasons[0]["latitude"], 46.002);
        assert_eq!(kept.reasons[0]["longitude"], 7.001);
        assert!(kept.reasons[1].get("neighbours").is_none());
    }

    /// Scenario: the valley is minted and re-cut with no boundary record
    /// naming its cut, which is a carried section or a detect that wrote
    /// none.
    /// Expected behaviour: neither event carries a `boundaries` key, so a
    /// reader renders an event with no reason, not an empty list of them.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_change_with_no_reason_writes_no_reason() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, mut identity) = seeded(&dir);
        let mut kinds = Vec::new();
        for (ride, catalogue) in VALLEY_RIDES.iter().zip(valley_catalogues()) {
            add_valley_ride(&mut engine, ride);
            let applied = engine
                .section_identity_apply_into(&mut identity, SectionReplay::whole(catalogue))
                .expect("replay");
            for row in event_rows(&applied.events) {
                assert!(boundaries_of(&row).is_none(), "{row:?}");
                kinds.push(row.1);
            }
        }
        assert!(
            kinds.contains(&"formed") && kinds.contains(&"recut"),
            "{kinds:?}"
        );
    }

    /// Scenario: the same four rides in one detect, with only the last
    /// catalogue applied, which is a detect that does not replay.
    /// Expected behaviour: the hill is still visible and pending after it.
    /// None of the rides passed the hill and no cut took its ground, so its
    /// absence is one step, however many rides the step covered.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn one_apply_for_many_arrivals_steps_the_debounce_once() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, mut identity) = seeded(&dir);
        let hill_id = identity
            .rows
            .values()
            .next()
            .expect("the hill")
            .real_id
            .clone();
        for ride in VALLEY_RIDES {
            add_valley_ride(&mut engine, ride);
        }

        let applied = engine
            .section_identity_apply_into(
                &mut identity,
                SectionReplay::whole(valley_catalogues().pop().expect("the last catalogue")),
            )
            .expect("replay");

        assert!(applied.visible.iter().any(|s| s.id == hill_id));
        let hill_pid = pure_id_of(&identity, &hill_id).expect("the hill row");
        assert!(identity.hysteresis.pending_ids().contains(&hill_pid));
        assert!(!applied.events.iter().any(|e| e.kind == "dissolved"));
    }

    /// Scenario: one ride arrives, applied once as a one-step replay naming
    /// it and once as the whole-batch form.
    /// Expected behaviour: the two are the same apply.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_one_step_replay_is_the_whole_batch_apply() {
        let catalogue = valley_catalogues().remove(0);
        let whole_dir = TempDir::new().expect("tempdir");
        let (mut whole, mut whole_identity) = seeded(&whole_dir);
        add_valley_ride(&mut whole, VALLEY_RIDES[0]);
        let whole_applied = whole
            .section_identity_apply_into(
                &mut whole_identity,
                SectionReplay::whole(catalogue.clone()),
            )
            .expect("replay");

        let step_dir = TempDir::new().expect("tempdir");
        let (mut step, mut step_identity) = seeded(&step_dir);
        add_valley_ride(&mut step, VALLEY_RIDES[0]);
        let step_applied = step
            .section_identity_apply_into(
                &mut step_identity,
                SectionReplay::new(vec![ReplayStep {
                    arrival: Arrival::Activity(VALLEY_RIDES[0].to_string()),
                    changed: vec![((), Some(catalogue))],
                }]),
            )
            .expect("replay");

        assert_eq!(
            catalogue_json(&step_applied.visible),
            catalogue_json(&whole_applied.visible)
        );
        assert_eq!(
            event_rows(&step_applied.events),
            event_rows(&whole_applied.events)
        );
        assert_eq!(
            registry_bytes(&step_identity),
            registry_bytes(&whole_identity)
        );
    }

    /// Scenario: a detect with a ride stored but no step to replay.
    /// Expected behaviour: the registry does not move, nothing fires, the
    /// visible catalogue is the one the registry held, and there is no raw
    /// catalogue to store.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_replay_steps_nothing() {
        let dir = TempDir::new().expect("tempdir");
        let (mut engine, mut identity) = seeded(&dir);
        add_valley_ride(&mut engine, VALLEY_RIDES[0]);
        let before = codec::serialize_named(&identity).expect("encode");
        let held: Vec<Arc<FrequentSection>> =
            identity.rows.values().map(|r| r.section.clone()).collect();

        let applied = engine
            .section_identity_apply_into(&mut identity, SectionReplay::<()>::new(Vec::new()))
            .expect("replay");

        assert_eq!(codec::serialize_named(&identity).expect("encode"), before);
        assert!(applied.events.is_empty());
        assert!(applied.raw.is_none());
        assert_eq!(catalogue_json(&applied.visible), catalogue_json(&held));
    }
}

#[cfg(test)]
#[path = "tests/registry_membership_judge.rs"]
mod registry_membership_judge;

#[cfg(test)]
#[path = "tests/bulk_ingest_credit.rs"]
mod bulk_ingest_credit;

#[cfg(test)]
#[path = "tests/idle_detect.rs"]
mod idle_detect;

#[cfg(test)]
#[path = "tests/open_ingest.rs"]
mod open_ingest;
