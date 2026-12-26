//! Named corridors: a section name as permanent user data keyed to ground.
//!
//! Naming an auto section writes a `section_intents` row (kind 'named')
//! holding the name and the footprint the user named, never the section row:
//! auto rows are wiped and re-cut by detection, so anything row-local is
//! cache-class. The name is resolved back onto the catalogue by covering
//! ground: the visible section covering the largest share of the footprint's
//! core carries the name, ties broken by smaller lateral offset, matching
//! extent on exact score ties, then older section and id. A contained sub-piece
//! of the named ground qualifies from a quarter of the core, so a corridor that
//! re-emerges shorter than what was
//! named keeps its name. A resolution is refused outright when the covered
//! core sits further from the section than half the ground tolerance on
//! average, so a name never migrates onto a parallel twin. An intent nothing
//! qualifies for is dormant: kept forever, resurfacing the moment its ground
//! re-emerges.
//!
//! Naming never suppresses and never promotes, but it freezes: naming an auto
//! section pins it at its current line (`set_section_name`), and a pinned
//! section keeps its polyline, id and name through detection while a fresh cut
//! over its ground is withheld. The intent itself still takes no part in
//! detection (the emitter's suppression read is kind-filtered, see
//! `durable_intent_rows`).
//!
//! Core trimming, coverage, qualification and the initial candidate selection
//! are in `tracematch::sections::naming`. This module owns intent storage, SQL,
//! exact extent ties and the lazy overlay cache.
//!
//! A name that resolves onto a split child moves up the ledger's lineage to the
//! row still carrying the original section's id, so the id and the name stay on
//! one section and its siblings read as its parts.
//!
//! The overlay is a pure function of DB state (intent rows + visible section
//! rows), refreshed lazily: it is recomputed whenever the connection's
//! `total_changes()` counter has moved since the last compute. Every write to
//! the inputs goes through this connection, so staleness is impossible by
//! construction and no mutation site needs to remember an invalidation call.
//! With no named intents the refresh check is one counter read.

use crate::poison::RecoverRw;
use std::collections::BTreeMap;
use std::sync::Arc;

use rusqlite::{OptionalExtension, params};
use tracematch::GpsPoint;
use tracematch::sections::{
    GROUND_TOL_M, NamedCandidate, score_named_candidate, select_candidate, trim_core,
};

use super::super::PersistentEngine;
use super::super::codec;
use super::geometry;

/// One named-corridor intent with its current resolution.
#[derive(Debug, Clone)]
pub struct NamedCorridor {
    pub intent_id: String,
    pub name: String,
    pub footprint: Vec<GpsPoint>,
    pub sport_type: Option<String>,
    pub created_at: String,
    /// Visible section currently carrying the name; None while dormant.
    pub section_id: Option<String>,
    /// Core coverage of the resolved section (0.0 while dormant).
    pub coverage: f64,
    /// Whether this intent's name is the one displayed on its section (two
    /// intents can resolve to one section after a merge; the better-covering
    /// one wins display, both persist).
    pub primary: bool,
}

/// What a write did to the section names: the section row's own name before
/// and after, and the named intents it added, took away and relabelled, so it
/// can be put back exactly.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NameChange {
    pub row_before: Option<String>,
    pub row_after: Option<String>,
    /// Each intent the write added, by id with its name.
    pub added: Vec<(String, String)>,
    /// Each intent the write took away, as it was stored.
    pub removed: Vec<NamedIntentRow>,
    /// Each intent the write relabelled, by id with its name before and after.
    pub relabelled: Vec<(String, String, String)>,
}

impl NameChange {
    /// The change between two readings of every named intent, with the
    /// section row's own name before and after.
    pub fn between(
        before: Vec<NamedIntentRow>,
        after: &[NamedIntentRow],
        row_before: Option<String>,
        row_after: Option<String>,
    ) -> Self {
        let after_by_id: BTreeMap<&str, &str> = after
            .iter()
            .map(|row| (row.intent_id.as_str(), row.name.as_str()))
            .collect();
        let before_ids: std::collections::BTreeSet<String> =
            before.iter().map(|row| row.intent_id.clone()).collect();
        let mut change = Self {
            row_before,
            row_after,
            added: after
                .iter()
                .filter(|row| !before_ids.contains(&row.intent_id))
                .map(|row| (row.intent_id.clone(), row.name.clone()))
                .collect(),
            ..Self::default()
        };
        for row in before {
            match after_by_id.get(row.intent_id.as_str()) {
                None => change.removed.push(row),
                Some(name) if *name != row.name => {
                    change
                        .relabelled
                        .push((row.intent_id, row.name, (*name).to_owned()));
                }
                Some(_) => {}
            }
        }
        change
    }
}

/// A named intent's row as it is stored, the footprint's bytes in base64, so
/// a removed name can be put back as it was.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedIntentRow {
    pub intent_id: String,
    pub name: String,
    pub created_at: String,
    pub sport_type: Option<String>,
    pub polyline_json: Option<String>,
    pub polyline_blob: Option<String>,
}

/// The resolved read-time state: display name per visible section id, plus
/// every intent row for the corridor listing.
#[derive(Debug, Default, Clone)]
pub struct NamedOverlay {
    pub by_section: BTreeMap<String, String>,
    pub corridors: Vec<NamedCorridor>,
}

/// Which section each typed name resolves onto in `overlay`, by intent id,
/// `None` for a name no visible section shows.
pub(crate) fn holders(overlay: &NamedOverlay) -> BTreeMap<String, Option<String>> {
    overlay
        .corridors
        .iter()
        .map(|c| (c.intent_id.clone(), c.section_id.clone()))
        .collect()
}

/// Whether a name is one of the engine's own handles: the section word in
/// any shipped language and a number, bare or behind a sport. Every other
/// stored name is the athlete's, whatever it ends in: "Col 2" and "Route 66"
/// are typed names.
pub(crate) fn is_section_handle(name: &str) -> bool {
    super::numbers::label_number(name, &super::super::get_section_word()).is_some()
}

fn bbox(points: &[GpsPoint]) -> (f64, f64, f64, f64) {
    tracematch::Bounds::from_points(points).map_or(
        (
            f64::INFINITY,
            f64::NEG_INFINITY,
            f64::INFINITY,
            f64::NEG_INFINITY,
        ),
        |b| (b.min_lat, b.max_lat, b.min_lng, b.max_lng),
    )
}

/// Whether two bboxes padded by the ground tolerance overlap. Cheap gate so
/// resolution never runs the coverage loop against far-away sections.
fn bboxes_touch(a: (f64, f64, f64, f64), b: (f64, f64, f64, f64), mid_lat: f64) -> bool {
    let pad_lat = GROUND_TOL_M / 111_320.0;
    let pad_lng = GROUND_TOL_M / (111_320.0 * mid_lat.to_radians().cos().max(0.01));
    a.0 - pad_lat <= b.1 && b.0 - pad_lat <= a.1 && a.2 - pad_lng <= b.3 && b.2 - pad_lng <= a.3
}

struct IntentRow {
    intent_id: String,
    name: String,
    footprint: Vec<GpsPoint>,
    sport_type: Option<String>,
    created_at: String,
}

struct VisibleRow {
    id: String,
    polyline_blob: Option<Vec<u8>>,
    polyline_json: Option<String>,
    representative_activity_id: Option<String>,
    rep_start_index: Option<u32>,
    rep_end_index: Option<u32>,
    rep_reversed: bool,
    created_at: String,
    bbox: (f64, f64, f64, f64),
}

impl VisibleRow {
    fn line(&self, conn: &rusqlite::Connection) -> Option<Vec<GpsPoint>> {
        let reference = geometry::reference(
            self.representative_activity_id.as_deref(),
            self.rep_start_index,
            self.rep_end_index,
            self.rep_reversed,
        );
        geometry::line(
            conn,
            self.polyline_blob.as_deref(),
            self.polyline_json.as_deref(),
            reference,
        )
        .ok()
        .filter(|line| !line.is_empty())
    }
}

/// Whether a section on `line` would carry a named intent over `footprint`:
/// the resolution predicate the overlay applies, so a dormant intent is only
/// treated as this ground's own when resolution would bind it here.
pub(crate) fn resolves_onto(line: &[GpsPoint], footprint: &[GpsPoint]) -> bool {
    !line.is_empty()
        && !footprint.is_empty()
        && score_named_candidate(&trim_core(footprint), footprint, line).is_some()
}

/// A resolved corridor name and the named intent it came from.
pub(crate) struct CorridorAdoption {
    pub(crate) intent_id: String,
    pub(crate) name: String,
}

impl PersistentEngine {
    /// Bring the overlay up to date with the DB. Returns whether a recompute
    /// ran, so `&mut` callers holding derived caches (the section LRU) know
    /// to drop them. The recompute itself only SELECTs, so it never moves the
    /// counter it is keyed on.
    ///
    /// Queries `self.db`, so it runs under the engine lock like every other
    /// method that reaches SQLite. A pooled reader resolves the overlay from
    /// the intent rows instead, through `pooled::overlay_names`.
    pub(crate) fn ensure_named_overlay(&self) -> bool {
        use std::sync::atomic::Ordering;
        let stamp: i64 = self
            .db
            .query_row("SELECT total_changes()", [], |row| row.get(0))
            .unwrap_or(-1);
        if stamp == self.named_overlay_stamp.load(Ordering::Acquire) {
            return false;
        }
        // The common library has no named intents at all; catch up the stamp
        // with one EXISTS probe instead of touching the sections table.
        let has_named: bool = self
            .db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM section_intents WHERE kind = 'named')",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);
        if !has_named {
            let mut overlay = self.named_overlay.write_recover();
            let was_empty = overlay.by_section.is_empty() && overlay.corridors.is_empty();
            *overlay = NamedOverlay::default();
            drop(overlay);
            self.named_overlay_stamp.store(stamp, Ordering::Release);
            return !was_empty;
        }
        let overlay = self.compute_named_overlay();
        *self.named_overlay.write_recover() = overlay;
        self.named_overlay_stamp.store(stamp, Ordering::Release);
        true
    }

    /// The name that shows over each section's row: its corridor name from
    /// the cached overlay, at most one write behind, or the numbered label of
    /// a section with no name of its own, read now.
    pub(crate) fn named_overlay_cached_names(&self) -> BTreeMap<String, String> {
        let mut names = super::numbers::unnamed_labels(&self.db);
        let overlay = self.named_overlay.read_recover();
        super::numbers::compose_split_labels(&self.db, &mut names, &overlay.by_section, || {
            Arc::new(super::numbers::split_lineage(&self.db))
        });
        names.extend(
            overlay
                .by_section
                .iter()
                .map(|(id, name)| (id.clone(), name.clone())),
        );
        names
    }

    /// The overlay as a pure function of DB state: named intents resolved
    /// onto the visible catalogue by core coverage. The computation itself is
    /// [`compute::compute_overlay`], shared with the pooled reader.
    fn compute_named_overlay(&self) -> NamedOverlay {
        compute::compute_overlay(&self.db)
    }

    /// Display precedence on a full section read: a user-defined or custom
    /// row keeps its own name; an auto row shows its resolved corridor name
    /// when one exists, its row's name otherwise. A section left with no name
    /// shows its numbered label.
    pub(crate) fn apply_named_overlay_to_section(&self, section: &mut crate::sections::Section) {
        if !section.is_user_defined && section.section_type == crate::sections::SectionType::Auto {
            self.ensure_named_overlay();
            let overlay = self.named_overlay.read_recover();
            if let Some(name) = overlay.by_section.get(&section.id) {
                section.name = Some(name.clone());
            }
        }
        if section.name.is_none() {
            self.ensure_named_overlay();
            let overlay = self.named_overlay.read_recover();
            section.name =
                super::numbers::unnamed_label(&self.db, &section.id, &overlay.by_section);
        }
    }

    /// Same precedence on a FrequentSection read (the section LRU path).
    /// Resolution candidates are auto rows only, so id presence in the map
    /// already implies an auto section.
    pub(crate) fn apply_named_overlay_to_frequent(
        &self,
        section: &mut tracematch::FrequentSection,
    ) {
        if !section.is_user_defined {
            self.ensure_named_overlay();
            let overlay = self.named_overlay.read_recover();
            if let Some(name) = overlay.by_section.get(&section.id) {
                section.name = Some(name.clone());
            }
        }
        if section.name.is_none() {
            self.ensure_named_overlay();
            let overlay = self.named_overlay.read_recover();
            section.name =
                super::numbers::unnamed_label(&self.db, &section.id, &overlay.by_section);
        }
    }

    /// The name that shows over an in-memory section's row, for the
    /// slice-backed name reads: its corridor name, or its numbered label when
    /// the row has no name.
    pub(crate) fn named_overlay_name(&self, section_id: &str) -> Option<String> {
        self.ensure_named_overlay();
        let overlay = self.named_overlay.read_recover();
        overlay
            .by_section
            .get(section_id)
            .cloned()
            .or_else(|| super::numbers::unnamed_label(&self.db, section_id, &overlay.by_section))
    }

    /// Every named corridor with its current resolution, dormant included.
    pub fn get_named_corridors(&self) -> Vec<NamedCorridor> {
        self.ensure_named_overlay();
        self.named_overlay.read_recover().corridors.clone()
    }

    /// Delete a named intent outright. The name is gone for good; the
    /// section it resolved to falls back to its generated name.
    pub fn remove_named_corridor(&mut self, intent_id: &str) -> rusqlite::Result<()> {
        let carrier = self
            .get_named_corridors()
            .into_iter()
            .find(|c| c.intent_id == intent_id)
            .and_then(|c| c.section_id);
        let delete = |engine: &mut Self| -> Result<(), String> {
            engine
                .db
                .execute(
                    "DELETE FROM section_intents WHERE id = ? AND kind = 'named'",
                    params![intent_id],
                )
                .map_err(|e| e.to_string())?;
            engine.ensure_named_overlay();
            Ok(())
        };
        match carrier {
            Some(section_id) => self.record_shown_name_change(&section_id, delete),
            None => delete(self),
        }
        .map_err(|e| rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(1), Some(e)))
    }

    /// Every named intent's row as it is stored, by id, so a write's change to
    /// the names can be told and put back.
    pub(crate) fn named_intent_rows(&self) -> rusqlite::Result<Vec<NamedIntentRow>> {
        use base64::Engine;
        self.db
            .prepare_cached(
                "SELECT id, name, created_at, sport_type, polyline_json, polyline_blob
                 FROM section_intents WHERE kind = 'named' ORDER BY id",
            )?
            .query_map([], |row| {
                Ok(NamedIntentRow {
                    intent_id: row.get(0)?,
                    name: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    created_at: row.get(2)?,
                    sport_type: row.get(3)?,
                    polyline_json: row.get(4)?,
                    polyline_blob: row
                        .get::<_, Option<Vec<u8>>>(5)?
                        .map(|blob| base64::engine::general_purpose::STANDARD.encode(blob)),
                })
            })?
            .collect()
    }

    /// The name a section's own row holds, which a user-owned section shows.
    pub(crate) fn section_row_name(&self, section_id: &str) -> rusqlite::Result<Option<String>> {
        self.db
            .query_row(
                "SELECT name FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .optional()
            .map(Option::flatten)
    }

    /// Put back a change to the names: the section row's own name when
    /// `section_id` names one, and every named intent as it stood. Answers
    /// false, changing nothing, when the section or an intent no longer stands
    /// as the change left it, or when a name it puts back is shown by another
    /// section, since two would then read alike. Each section whose shown name
    /// moves gets its ledger row.
    pub(crate) fn put_back_name_change(
        &mut self,
        section_id: Option<&str>,
        change: &NameChange,
    ) -> Result<bool, String> {
        if !self.name_change_stands(section_id, change)? {
            return Ok(false);
        }
        let shown_before = super::naming::pooled::all_section_names(&self.db);
        let touched: Vec<&str> = change
            .added
            .iter()
            .map(|(id, _)| id.as_str())
            .chain(change.removed.iter().map(|row| row.intent_id.as_str()))
            .chain(change.relabelled.iter().map(|(id, _, _)| id.as_str()))
            .collect();
        let carriers: Vec<String> = self
            .get_named_corridors()
            .into_iter()
            .filter(|c| touched.contains(&c.intent_id.as_str()))
            .filter_map(|c| c.section_id)
            .chain(section_id.map(str::to_owned))
            .collect();
        let restored = change
            .removed
            .iter()
            .map(|row| row.name.as_str())
            .chain(
                change
                    .relabelled
                    .iter()
                    .map(|(_, before, _)| before.as_str()),
            )
            .chain(change.row_before.as_deref());
        for name in restored {
            let elsewhere = shown_before
                .iter()
                .any(|(id, shown)| shown == name && !carriers.contains(id));
            let dormant = self.get_named_corridors().iter().any(|c| {
                c.name == name && c.section_id.is_none() && !touched.contains(&c.intent_id.as_str())
            });
            if elsewhere || dormant {
                return Ok(false);
            }
        }
        self.db
            .execute_batch("SAVEPOINT name_put_back")
            .map_err(|e| e.to_string())?;
        let written = self.write_name_change(section_id, change, &shown_before);
        let closed = match &written {
            Ok(()) => "RELEASE name_put_back",
            Err(_) => "ROLLBACK TO name_put_back; RELEASE name_put_back",
        };
        self.db.execute_batch(closed).map_err(|e| e.to_string())?;
        written.map(|()| true)
    }

    /// Whether the section and every intent still stand as `change` left them.
    fn name_change_stands(
        &self,
        section_id: Option<&str>,
        change: &NameChange,
    ) -> Result<bool, String> {
        if let Some(section_id) = section_id {
            let held: Option<Option<String>> = self
                .db
                .query_row(
                    "SELECT name FROM sections WHERE id = ?",
                    params![section_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if held != Some(change.row_after.clone()) {
                return Ok(false);
            }
        }
        let now: BTreeMap<String, String> = self
            .named_intent_rows()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|row| (row.intent_id, row.name))
            .collect();
        Ok(change
            .added
            .iter()
            .all(|(id, name)| now.get(id) == Some(name))
            && change
                .removed
                .iter()
                .all(|row| !now.contains_key(&row.intent_id))
            && change
                .relabelled
                .iter()
                .all(|(id, _, after)| now.get(id) == Some(after)))
    }

    fn write_name_change(
        &mut self,
        section_id: Option<&str>,
        change: &NameChange,
        shown_before: &std::collections::HashMap<String, String>,
    ) -> Result<(), String> {
        use base64::Engine;
        for (id, _) in &change.added {
            self.db
                .execute(
                    "DELETE FROM section_intents WHERE id = ? AND kind = 'named'",
                    params![id],
                )
                .map_err(|e| e.to_string())?;
        }
        for row in &change.removed {
            let blob = row
                .polyline_blob
                .as_deref()
                .map(|text| base64::engine::general_purpose::STANDARD.decode(text))
                .transpose()
                .map_err(|e| e.to_string())?;
            self.db
                .execute(
                    "INSERT INTO section_intents
                         (id, kind, polyline_json, created_at, name, sport_type, polyline_blob)
                     VALUES (?, 'named', ?, ?, ?, ?, ?)",
                    params![
                        row.intent_id,
                        row.polyline_json,
                        row.created_at,
                        row.name,
                        row.sport_type,
                        blob
                    ],
                )
                .map_err(|e| e.to_string())?;
        }
        for (id, before, _) in &change.relabelled {
            self.db
                .execute(
                    "UPDATE section_intents SET name = ? WHERE id = ? AND kind = 'named'",
                    params![before, id],
                )
                .map_err(|e| e.to_string())?;
        }
        if let Some(section_id) = section_id
            && change.row_before != change.row_after
        {
            self.db
                .execute(
                    "UPDATE sections SET name = ? WHERE id = ?",
                    params![change.row_before, section_id],
                )
                .map_err(|e| e.to_string())?;
            self.edit_section(section_id, |section| {
                section.name.clone_from(&change.row_before)
            });
        }
        self.ensure_named_overlay();
        let shown_after = super::naming::pooled::all_section_names(&self.db);
        for (id, after) in &shown_after {
            let before = shown_before.get(id);
            if before != Some(after) {
                self.record_edit_event(
                    id,
                    super::history::KIND_RENAMED,
                    serde_json::json!({ "from": before, "to": after }),
                    None,
                )?;
            }
        }
        Ok(())
    }

    /// Route a name write for an AUTO section into the intent table: relabel
    /// the intent already covering this section (by resolution, or by ground
    /// when the section is dormant or hidden), or record a new one capturing
    /// the section's current footprint. A handle stays row-local: it is the
    /// engine's own label, not user data, and a durable intent for one would
    /// freeze every "Section N" a backup restore replays through this path.
    ///
    /// A section whose line cannot be read is refused: the intent would carry
    /// no footprint, and an intent without one never resolves.
    pub(crate) fn upsert_named_intent_for(
        &mut self,
        section_id: &str,
        name: &str,
    ) -> Result<(), String> {
        if is_section_handle(name) {
            self.db
                .execute(
                    "UPDATE sections SET name = ? WHERE id = ?",
                    params![name, section_id],
                )
                .map_err(|e| e.to_string())?;
            self.edit_section(section_id, |section| section.name = Some(name.to_string()));
            return Ok(());
        }

        let sport_type: Option<Option<String>> = self
            .db
            .query_row(
                "SELECT sport_type FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(sport_type) = sport_type else {
            return Ok(());
        };
        // The intent carries its own footprint, the section's decoded line.
        let polyline: Vec<GpsPoint> = self
            .stored_section_polyline(section_id)
            .ok()
            .filter(|line| !line.is_empty())
            .ok_or_else(|| format!("Section {section_id} has no readable line to name"))?;

        self.ensure_named_overlay();
        let existing = {
            let overlay = self.named_overlay.read_recover();
            overlay
                .corridors
                .iter()
                .find(|c| c.primary && c.section_id.as_deref() == Some(section_id))
                .map(|c| (c.intent_id.clone(), c.name.clone()))
                .or_else(|| {
                    // No live resolution (dormant, disabled, superseded):
                    // fall back to the ground so repeated renames relabel one
                    // intent instead of stacking new ones.
                    overlay
                        .corridors
                        .iter()
                        .find(|c| c.section_id.is_none() && resolves_onto(&polyline, &c.footprint))
                        .map(|c| (c.intent_id.clone(), c.name.clone()))
                })
        };
        if let Some((intent_id, current)) = existing {
            if current != name {
                // The referent stays the originally named ground; only the
                // label changes.
                self.db
                    .execute(
                        "UPDATE section_intents SET name = ? WHERE id = ? AND kind = 'named'",
                        params![name, intent_id],
                    )
                    .map_err(|e| e.to_string())?;
            }
            return Ok(());
        }

        let intent_id = format!(
            "ni_{}_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0),
            section_id,
        );
        self.db
            .execute(
                "INSERT INTO section_intents (id, kind, polyline_blob, created_at, name, sport_type)
                 VALUES (?, 'named', ?, datetime('now'), ?, ?)",
                params![
                    intent_id,
                    codec::serialize_track_points(&polyline),
                    name,
                    sport_type
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Promotion handoff: when a named auto section becomes user-owned
    /// (accept, set-reference, merge, trim, expand), the resolved corridor
    /// name moves onto the row, the permanent home for user-owned rows, and
    /// the intent retires so it cannot re-resolve onto neighbouring auto
    /// ground.
    pub(crate) fn adopt_corridor_name(&mut self, section_id: &str) {
        let Some(adoption) = self.resolved_corridor_adoption(section_id) else {
            return;
        };
        if let Err(error) = self.in_write_txn(|e| {
            e.write_corridor_adoption(section_id, &adoption)
                .map_err(|error| error.to_string())
        }) {
            log::warn!("veloqrs: [adopt_corridor_name] {section_id}: {error}");
            return;
        }
        self.edit_section(section_id, |section| {
            section.name = Some(adoption.name.clone());
        });
        self.invalidate_section_cache(section_id);
    }

    /// The corridor name currently resolving to a section, with the intent
    /// that carries it.
    pub(crate) fn resolved_corridor_adoption(
        &mut self,
        section_id: &str,
    ) -> Option<CorridorAdoption> {
        self.ensure_named_overlay();
        self.named_overlay
            .read_recover()
            .corridors
            .iter()
            .find(|c| c.primary && c.section_id.as_deref() == Some(section_id))
            .map(|c| CorridorAdoption {
                intent_id: c.intent_id.clone(),
                name: c.name.clone(),
            })
    }

    /// The database half of an adoption: the name onto the row and the
    /// intent's retirement, for a caller that holds the transaction so both
    /// roll back together.
    pub(crate) fn write_corridor_adoption(
        &self,
        section_id: &str,
        adoption: &CorridorAdoption,
    ) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE sections SET name = ? WHERE id = ?",
            params![adoption.name, section_id],
        )?;
        self.db.execute(
            "DELETE FROM section_intents WHERE id = ? AND kind = 'named'",
            params![adoption.intent_id],
        )?;
        Ok(())
    }

    /// Unname an auto section: delete the intent currently resolving to it,
    /// if any.
    pub(crate) fn delete_named_intent_for(&mut self, section_id: &str) -> rusqlite::Result<()> {
        self.ensure_named_overlay();
        let existing: Vec<String> = self
            .named_overlay
            .read_recover()
            .corridors
            .iter()
            .filter(|c| c.primary && c.section_id.as_deref() == Some(section_id))
            .map(|c| c.intent_id.clone())
            .collect();
        for intent_id in existing {
            self.db.execute(
                "DELETE FROM section_intents WHERE id = ? AND kind = 'named'",
                params![intent_id],
            )?;
        }
        Ok(())
    }
}

/// The overlay a pooled reader sees: the same computation, behind the read
/// cache's `data_version` stamp, because resolving it walks every visible
/// section and the answer only changes when something commits.
pub(crate) mod pooled {
    use std::collections::BTreeMap;
    use std::sync::Arc;

    use rusqlite::Connection;

    /// Where a read looks up the name a section shows. A map holds names
    /// already resolved; `NamesOnDemand` resolves the one id asked for, so a
    /// read that shows a few sections does not name the whole catalogue.
    pub(crate) trait SectionNames {
        fn name_of(&self, id: &str) -> Option<String>;
    }

    impl SectionNames for BTreeMap<String, String> {
        fn name_of(&self, id: &str) -> Option<String> {
            self.get(id).cloned()
        }
    }

    pub(crate) struct NamesOnDemand<'a>(pub(crate) &'a Connection);

    impl SectionNames for NamesOnDemand<'_> {
        fn name_of(&self, id: &str) -> Option<String> {
            overlay_names_for(self.0, &[id]).remove(id)
        }
    }

    /// The name that shows over each section's row: its corridor name, or
    /// the numbered label of a section with no name of its own. The labels
    /// are read on every call, since they follow the language and the cache
    /// is keyed on the data alone.
    pub(crate) fn overlay_names(conn: &Connection) -> Arc<BTreeMap<String, String>> {
        let overlay = resolved_overlay(conn);
        let mut names = crate::persistence::sections::numbers::unnamed_labels(conn);
        if names.is_empty() {
            return Arc::new(overlay.by_section.clone());
        }
        crate::persistence::sections::numbers::compose_split_labels(
            conn,
            &mut names,
            &overlay.by_section,
            || {
                crate::persistence::read_cache::split_lineage(conn, || {
                    crate::persistence::sections::numbers::split_lineage(conn)
                })
            },
        );
        names.extend(
            overlay
                .by_section
                .iter()
                .map(|(id, name)| (id.clone(), name.clone())),
        );
        Arc::new(names)
    }

    /// The names that show over `ids` alone, on the precedence `overlay_names`
    /// gives them, so a page of the list does not build a label for every
    /// unnamed section in the catalogue.
    pub(crate) fn overlay_names_for(conn: &Connection, ids: &[&str]) -> BTreeMap<String, String> {
        let overlay = resolved_overlay(conn);
        let mut names = crate::persistence::sections::numbers::unnamed_labels_for(conn, ids);
        crate::persistence::sections::numbers::compose_split_labels(
            conn,
            &mut names,
            &overlay.by_section,
            || {
                crate::persistence::read_cache::split_lineage(conn, || {
                    crate::persistence::sections::numbers::split_lineage(conn)
                })
            },
        );
        names.extend(ids.iter().filter_map(|id| {
            overlay
                .by_section
                .get(*id)
                .map(|n| (id.to_string(), n.clone()))
        }));
        names
    }

    /// The whole overlay, or an empty one for a library nobody has named. The
    /// `EXISTS` probe is the engine's own short-circuit: without a named
    /// intent there is nothing to resolve and the catalogue is not read.
    pub(crate) fn resolved_overlay(conn: &Connection) -> Arc<super::NamedOverlay> {
        crate::persistence::read_cache::named_overlay(conn, || {
            let has_named: bool = conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM section_intents WHERE kind = 'named')",
                    [],
                    |row| row.get(0),
                )
                .unwrap_or(false);
            if !has_named {
                return super::NamedOverlay::default();
            }
            super::compute::compute_overlay(conn)
        })
    }

    /// Every named corridor with the section it resolves to, from the same
    /// overlay `overlay_names` reads.
    pub(crate) fn named_corridors(conn: &Connection) -> Vec<super::NamedCorridor> {
        resolved_overlay(conn).corridors.clone()
    }
}

/// The overlay, computed from the database and nothing else.
///
/// Free functions over a connection rather than methods, so the pooled reader
/// can answer "what is this section called" without the engine lock. The
/// engine's own `compute_named_overlay` is one call into here, so the two
/// cannot drift.
pub(crate) mod compute {
    use std::collections::BTreeMap;

    use rusqlite::Connection;
    use tracematch::GpsPoint;

    use super::{
        IntentRow, NamedCandidate, NamedCorridor, NamedOverlay, VisibleRow, bbox, bboxes_touch,
        score_named_candidate, select_candidate, trim_core,
    };

    /// Exact ground ties prefer the section whose extent matches the named line.
    fn select_extent_tie(
        scored: &[NamedCandidate<'_>],
        lengths: &[f64],
        footprint_length: f64,
    ) -> Option<(usize, f64)> {
        let (winner, _) = select_candidate(scored)?;
        let score = scored[winner].score;
        let mut best = winner;
        let mut best_gap = (lengths[winner] - footprint_length).abs();
        for (index, candidate) in scored.iter().enumerate() {
            if candidate.score != score {
                continue;
            }
            let gap = (lengths[index] - footprint_length).abs();
            if gap < best_gap {
                best = index;
                best_gap = gap;
            }
        }
        Some((best, scored[best].score.coverage))
    }

    /// When each split child was born, from the ledger's newest split birth
    /// row, as `YYYY-MM-DD HH:MM:SS` so it compares with an intent's
    /// `created_at` whichever of the two ISO spellings either was written in.
    fn split_birth_times(conn: &Connection) -> std::collections::HashMap<String, String> {
        let mut times = std::collections::HashMap::new();
        let Ok(mut stmt) = conn.prepare(
            "SELECT section_id, at FROM section_history
             WHERE kind = 'formed' AND details LIKE '%split_from%' ORDER BY id",
        ) else {
            return times;
        };
        let Ok(rows) = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }) else {
            return times;
        };
        for (section_id, at) in rows.flatten() {
            times.insert(section_id, comparable_time(&at));
        }
        times
    }

    fn comparable_time(at: &str) -> String {
        at.chars()
            .take(19)
            .map(|c| if c == 'T' { ' ' } else { c })
            .collect()
    }

    /// The visible row a name resolved onto, moved up the ledger's split
    /// lineage to the row that carries the original section's id while that
    /// row is still visible. A name follows the id through a split, so the
    /// siblings read as parts of it whichever piece covers the most ground.
    /// A name written after a child was born belongs to that child, so the
    /// walk stops at the first child born before the name was written.
    fn split_heir(
        mut index: usize,
        created_at: &str,
        visible: &[VisibleRow],
        lineage: &crate::persistence::sections::numbers::SplitLineage,
        births: &std::collections::HashMap<String, String>,
    ) -> usize {
        let written = comparable_time(created_at);
        let mut seen = std::collections::HashSet::new();
        while seen.insert(index) {
            let child = visible[index].id.as_str();
            let Some((parent, _)) = lineage.get(child) else {
                break;
            };
            if births.get(child).is_some_and(|born| *born < written) {
                break;
            }
            let Some(parent_index) = visible.iter().position(|row| &row.id == parent) else {
                break;
            };
            index = parent_index;
        }
        index
    }

    #[cfg(test)]
    pub(crate) static OVERLAY_COMPUTES: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);

    pub(crate) fn compute_overlay(conn: &Connection) -> NamedOverlay {
        #[cfg(test)]
        OVERLAY_COMPUTES.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let intents = named_intent_rows(conn);
        if intents.is_empty() {
            return NamedOverlay::default();
        }
        let visible = visible_rows_for_resolution(conn);
        let lineage = crate::persistence::sections::numbers::split_lineage(conn);
        let births = split_birth_times(conn);

        // Polylines parse lazily, only for rows that pass an intent's bbox
        // gate, the recompute runs after any write on the connection, so it
        // must not deserialise the whole catalogue each time.
        let mut parsed: std::collections::HashMap<usize, Option<Vec<GpsPoint>>> =
            std::collections::HashMap::new();

        // (section_id, intent index, coverage, section created_at) per
        // resolved intent, then per-section dedup for display.
        let mut resolved: Vec<(Option<usize>, f64)> = Vec::with_capacity(intents.len());
        for intent in &intents {
            let core = trim_core(&intent.footprint);
            let core_bbox = bbox(&core);
            let mid_lat = (core_bbox.0 + core_bbox.1) / 2.0;
            let mut candidates: Vec<(usize, tracematch::sections::NamedScore, f64)> = Vec::new();
            for (vi, row) in visible.iter().enumerate() {
                if !bboxes_touch(core_bbox, row.bbox, mid_lat) {
                    continue;
                }
                let polyline = parsed.entry(vi).or_insert_with(|| row.line(conn));
                let Some(polyline) = polyline else { continue };
                let Some(score) = score_named_candidate(&core, &intent.footprint, polyline) else {
                    continue;
                };
                candidates.push((
                    vi,
                    score,
                    tracematch::matching::calculate_route_distance(&*polyline),
                ));
            }
            let scored: Vec<NamedCandidate> = candidates
                .iter()
                .map(|&(vi, score, _)| NamedCandidate {
                    score,
                    created_at: &visible[vi].created_at,
                    id: &visible[vi].id,
                })
                .collect();
            let lengths: Vec<f64> = candidates.iter().map(|candidate| candidate.2).collect();
            let footprint_length =
                tracematch::matching::calculate_route_distance(&intent.footprint);
            resolved.push(
                match select_extent_tie(&scored, &lengths, footprint_length) {
                    Some((i, cov)) => (
                        Some(split_heir(
                            candidates[i].0,
                            &intent.created_at,
                            &visible,
                            &lineage,
                            &births,
                        )),
                        cov,
                    ),
                    None => (None, 0.0),
                },
            );
        }

        // Fallback pass: an intent with no visible cover resolves against
        // the hidden catalogue so the restore list shows the user's name on
        // a disabled or superseded row. The corridor entry itself stays
        // dormant, no visible section carries the name.
        let mut hidden_pairs: Vec<(String, String)> = Vec::new();
        if resolved.iter().any(|(vi, _)| vi.is_none()) {
            let hidden = hidden_rows_for_resolution(conn);
            let mut parsed_hidden: std::collections::HashMap<usize, Option<Vec<GpsPoint>>> =
                std::collections::HashMap::new();
            // hidden row index -> (intent index, coverage)
            let mut hidden_winner: BTreeMap<usize, (usize, f64)> = BTreeMap::new();
            for (ii, intent) in intents.iter().enumerate() {
                if resolved[ii].0.is_some() || hidden.is_empty() {
                    continue;
                }
                let core = trim_core(&intent.footprint);
                let core_bbox = bbox(&core);
                let mid_lat = (core_bbox.0 + core_bbox.1) / 2.0;
                let mut candidates: Vec<(usize, tracematch::sections::NamedScore, f64)> =
                    Vec::new();
                for (hi, row) in hidden.iter().enumerate() {
                    if !bboxes_touch(core_bbox, row.bbox, mid_lat) {
                        continue;
                    }
                    let polyline = parsed_hidden.entry(hi).or_insert_with(|| row.line(conn));
                    let Some(polyline) = polyline else { continue };
                    let Some(score) = score_named_candidate(&core, &intent.footprint, polyline)
                    else {
                        continue;
                    };
                    candidates.push((
                        hi,
                        score,
                        tracematch::matching::calculate_route_distance(&*polyline),
                    ));
                }
                let scored: Vec<NamedCandidate> = candidates
                    .iter()
                    .map(|&(hi, score, _)| NamedCandidate {
                        score,
                        created_at: &hidden[hi].created_at,
                        id: &hidden[hi].id,
                    })
                    .collect();
                let lengths: Vec<f64> = candidates.iter().map(|candidate| candidate.2).collect();
                let footprint_length =
                    tracematch::matching::calculate_route_distance(&intent.footprint);
                if let Some((i, cov)) = select_extent_tie(&scored, &lengths, footprint_length) {
                    let hi = candidates[i].0;
                    let replace = match hidden_winner.get(&hi) {
                        None => true,
                        Some(&(best_ii, best_cov)) => {
                            cov > best_cov
                                || (cov == best_cov
                                    && intent.created_at < intents[best_ii].created_at)
                        }
                    };
                    if replace {
                        hidden_winner.insert(hi, (ii, cov));
                    }
                }
            }
            for (hi, (ii, _)) in hidden_winner {
                hidden_pairs.push((hidden[hi].id.clone(), intents[ii].name.clone()));
            }
        }

        // Two intents on one section: the better-covering one displays, ties
        // to the older intent. Both stay listed.
        let mut winner_per_section: BTreeMap<usize, usize> = BTreeMap::new();
        for (ii, (vi, cov)) in resolved.iter().enumerate() {
            let Some(vi) = vi else { continue };
            let replace = match winner_per_section.get(vi) {
                None => true,
                Some(&best) => {
                    *cov > resolved[best].1
                        || (*cov == resolved[best].1
                            && intents[ii].created_at < intents[best].created_at)
                }
            };
            if replace {
                winner_per_section.insert(*vi, ii);
            }
        }

        let mut overlay = NamedOverlay::default();
        for (sid, name) in hidden_pairs {
            overlay.by_section.insert(sid, name);
        }
        for (ii, intent) in intents.into_iter().enumerate() {
            let (vi, cov) = resolved[ii];
            let primary = vi.is_some_and(|vi| winner_per_section.get(&vi) == Some(&ii));
            if primary {
                let vi = vi.expect("primary implies resolved");
                overlay
                    .by_section
                    .insert(visible[vi].id.clone(), intent.name.clone());
            }
            overlay.corridors.push(NamedCorridor {
                section_id: vi.map(|vi| visible[vi].id.clone()),
                coverage: cov,
                primary,
                intent_id: intent.intent_id,
                name: intent.name,
                footprint: intent.footprint,
                sport_type: intent.sport_type,
                created_at: intent.created_at,
            });
        }
        overlay
    }

    fn named_intent_rows(conn: &Connection) -> Vec<IntentRow> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, name, polyline_blob, polyline_json, sport_type, created_at
             FROM section_intents WHERE kind = 'named' AND name IS NOT NULL",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<Vec<u8>>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, String>(5)?,
            ))
        });
        let Ok(iter) = rows else { return Vec::new() };
        iter.flatten()
            .filter_map(|(intent_id, name, blob, json, sport_type, created_at)| {
                let footprint = crate::persistence::codec::decode_polyline_row(
                    blob.as_deref(),
                    json.as_deref(),
                )
                .ok()?;
                if footprint.is_empty() {
                    return None;
                }
                Some(IntentRow {
                    intent_id,
                    name,
                    footprint,
                    sport_type,
                    created_at,
                })
            })
            .collect()
    }

    /// Resolution candidates: AUTO rows only. User-defined and custom rows
    /// carry their own permanent row names and every display path prefers
    /// those, so letting one win a resolution would sink the corridor name
    /// invisibly. Bboxes come from the cached bounds columns; a legacy row
    /// without them parses its polyline for the bbox only.
    fn visible_rows_for_resolution(conn: &Connection) -> Vec<VisibleRow> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, polyline_json, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    polyline_blob, representative_activity_id,
                    rep_start_index, rep_end_index, rep_reversed
             FROM sections
             WHERE disabled = 0 AND superseded_by IS NULL
               AND is_user_defined = 0 AND section_type = 'auto'",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<f64>>(3)?,
                row.get::<_, Option<f64>>(4)?,
                row.get::<_, Option<f64>>(5)?,
                row.get::<_, Option<f64>>(6)?,
                row.get::<_, Option<Vec<u8>>>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, Option<u32>>(9)?,
                row.get::<_, Option<u32>>(10)?,
                row.get::<_, bool>(11)?,
            ))
        });
        let Ok(iter) = rows else { return Vec::new() };
        iter.flatten()
            .filter_map(
                |(
                    id,
                    polyline_json,
                    created_at,
                    lat0,
                    lat1,
                    lng0,
                    lng1,
                    polyline_blob,
                    representative_activity_id,
                    rep_start_index,
                    rep_end_index,
                    rep_reversed,
                )| {
                    let bb = match (lat0, lat1, lng0, lng1) {
                        (Some(a), Some(b), Some(c), Some(d)) => (a, b, c, d),
                        _ => {
                            let reference = super::geometry::reference(
                                representative_activity_id.as_deref(),
                                rep_start_index,
                                rep_end_index,
                                rep_reversed,
                            );
                            let line = super::geometry::line(
                                conn,
                                polyline_blob.as_deref(),
                                polyline_json.as_deref(),
                                reference,
                            )
                            .ok()?;
                            if line.is_empty() {
                                return None;
                            }
                            bbox(&line)
                        }
                    };
                    Some(VisibleRow {
                        id,
                        polyline_blob,
                        polyline_json,
                        representative_activity_id,
                        rep_start_index,
                        rep_end_index,
                        rep_reversed,
                        created_at,
                        bbox: bb,
                    })
                },
            )
            .collect()
    }

    /// Hidden counterparts of `visible_rows_for_resolution`: disabled or
    /// superseded auto rows. The restore list is made of exactly these, so
    /// an intent with no visible cover falls back to them, a named then
    /// disabled corridor must not read "Section N" on the one list whose
    /// job is showing it.
    fn hidden_rows_for_resolution(conn: &Connection) -> Vec<VisibleRow> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, polyline_json, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    polyline_blob, representative_activity_id,
                    rep_start_index, rep_end_index, rep_reversed
             FROM sections
             WHERE (disabled = 1 OR superseded_by IS NOT NULL)
               AND is_user_defined = 0 AND section_type = 'auto'",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<f64>>(3)?,
                row.get::<_, Option<f64>>(4)?,
                row.get::<_, Option<f64>>(5)?,
                row.get::<_, Option<f64>>(6)?,
                row.get::<_, Option<Vec<u8>>>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, Option<u32>>(9)?,
                row.get::<_, Option<u32>>(10)?,
                row.get::<_, bool>(11)?,
            ))
        });
        let Ok(iter) = rows else { return Vec::new() };
        iter.flatten()
            .filter_map(
                |(
                    id,
                    polyline_json,
                    created_at,
                    lat0,
                    lat1,
                    lng0,
                    lng1,
                    polyline_blob,
                    representative_activity_id,
                    rep_start_index,
                    rep_end_index,
                    rep_reversed,
                )| {
                    let bb = match (lat0, lat1, lng0, lng1) {
                        (Some(a), Some(b), Some(c), Some(d)) => (a, b, c, d),
                        _ => {
                            let reference = super::geometry::reference(
                                representative_activity_id.as_deref(),
                                rep_start_index,
                                rep_end_index,
                                rep_reversed,
                            );
                            let line = super::geometry::line(
                                conn,
                                polyline_blob.as_deref(),
                                polyline_json.as_deref(),
                                reference,
                            )
                            .ok()?;
                            if line.is_empty() {
                                return None;
                            }
                            bbox(&line)
                        }
                    };
                    Some(VisibleRow {
                        id,
                        polyline_blob,
                        polyline_json,
                        representative_activity_id,
                        rep_start_index,
                        rep_end_index,
                        rep_reversed,
                        created_at,
                        bbox: bb,
                    })
                },
            )
            .collect()
    }
}
