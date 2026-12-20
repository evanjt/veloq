//! Read-only section queries.
//!
//! Fetching sections by type or activity, summaries, counts, bounds checks,
//! and the reference-activity extension track. All functions here are pure
//! reads - they never mutate section state.

use super::geometry;
use crate::persistence::PersistentEngine;
use crate::sections::{Section, SectionSummary, SectionType};
use tracematch::GpsPoint;

/// Result of matching an activity's GPS track against existing sections.
#[derive(Debug, Clone)]
pub struct SectionMatch {
    pub section_id: String,
    pub section_name: Option<String>,
    /// Stream index of the pass's first point.
    pub start_index: u32,
    pub end_index: u32,
    pub match_quality: f64,
    pub same_direction: bool,
    pub distance_meters: f64,
    /// Distance ridden from the activity's first point to the pass's first
    /// point, in metres, so the athlete can place the pass along the ride.
    pub start_distance_meters: f64,
}

impl PersistentEngine {
    /// Visibility filter: exclude disabled and superseded sections.
    pub(crate) const VISIBLE_FILTER: &'static str = pooled::VISIBLE_FILTER;

    /// Get sections with optional type filter (excludes disabled/superseded).
    pub fn get_sections_by_type(&self, section_type: Option<SectionType>) -> Vec<Section> {
        pooled::sections_by_type(&self.db, section_type, &self.named_overlay_cached_names())
    }

    /// [`get_sections_by_type`] that fails when any row, line, count or member
    /// set cannot be read, rather than answering a shorter catalogue.
    #[doc(hidden)]
    pub fn try_get_sections_by_type(
        &self,
        section_type: Option<SectionType>,
    ) -> Result<Vec<Section>, String> {
        pooled::try_sections_by_type(&self.db, section_type, &self.named_overlay_cached_names())
            .map_err(|error| error.to_string())
    }

    /// Get all visible sections that contain a specific activity.
    /// Uses section_activities junction table for O(1) lookup (was O(N)
    /// with full table scan). 25-50x speedup: 250-570ms → 10-20ms.
    /// Excludes disabled and superseded sections.
    ///
    /// Results are pre-deduplicated and pre-sorted by visit
    /// count (descending) so TS callers don't need to walk the array
    /// twice. The SELECT DISTINCT handles section_id dedup; the
    /// post-load sort orders by `Section.visit_count`.
    pub fn get_sections_for_activity(&self, activity_id: &str) -> Vec<Section> {
        pooled::sections_for_activity(&self.db, activity_id, &self.named_overlay_cached_names())
    }

    /// Match an activity's GPS track against every existing section, the scan
    /// the activity screen offers when detection has not attached it yet. It
    /// cuts with the force-match's own cut, so each pass offered is a row the
    /// attach would write.
    pub fn match_activity_to_sections(&self, activity_id: &str) -> Vec<SectionMatch> {
        pooled::activity_section_matches(&self.db, activity_id, &self.get_section_config())
    }

    /// Get activity IDs for a section from the junction table (deduplicated).
    pub(super) fn get_section_activity_ids(&self, section_id: &str) -> Vec<String> {
        pooled::section_activity_ids(&self.db, section_id)
    }

    /// Auto sections a custom section covers, so the caller can hide them.
    ///
    /// The measure is the fraction of the *auto* section lying within
    /// `threshold_meters` of the custom one, strictly above
    /// `overlap_threshold`. One read: the R-tree over the custom line is built
    /// once and an auto section whose bounds cannot reach it never has its
    /// polyline decoded at all.
    pub fn find_superseded_auto_sections(
        &self,
        custom_section_id: &str,
        threshold_meters: f64,
        overlap_threshold: f64,
    ) -> Vec<String> {
        pooled::superseded_auto_sections(
            &self.db,
            custom_section_id,
            threshold_meters,
            overlap_threshold,
        )
    }

    pub(crate) fn try_find_measured_superseded_auto_sections(
        &self,
        custom_section_id: &str,
        threshold_meters: f64,
        overlap_threshold: f64,
    ) -> Result<Vec<(String, f64)>, String> {
        pooled::try_measured_superseded_auto_sections(
            &self.db,
            custom_section_id,
            threshold_meters,
            overlap_threshold,
        )
    }

    /// Get visible section summaries by type (lightweight, no polylines).
    /// Excludes disabled and superseded sections.
    pub fn get_section_summaries_by_type(
        &self,
        section_type: Option<SectionType>,
    ) -> Vec<SectionSummary> {
        self.get_section_summaries_filtered(section_type, true)
    }

    /// Get ALL section summaries including disabled/superseded (for restore UI).
    pub fn get_all_section_summaries(
        &self,
        section_type: Option<SectionType>,
    ) -> Vec<SectionSummary> {
        self.get_section_summaries_filtered(section_type, false)
    }

    /// Internal: get section summaries with optional visibility filter.
    fn get_section_summaries_filtered(
        &self,
        section_type: Option<SectionType>,
        visible_only: bool,
    ) -> Vec<SectionSummary> {
        self.ensure_named_overlay();
        let names = self.named_overlay_cached_names();
        pooled::section_summaries_filtered(&self.db, section_type, visible_only, &names)
    }

    /// Activity IDs fully excluded from a section: no included row remains.
    /// An activity with only some laps excluded is per-lap state, served by
    /// `get_excluded_section_laps`.
    pub fn get_excluded_activity_ids(&self, section_id: &str) -> Vec<String> {
        pooled::excluded_activity_ids(&self.db, section_id)
    }

    /// Every excluded junction row as an (activity, start_index) pair, the
    /// per-lap state the lap rows render.
    pub fn get_excluded_section_laps(&self, section_id: &str) -> Vec<(String, u32)> {
        pooled::excluded_section_laps(&self.db, section_id)
    }

    /// Get a single section by ID with the corridor-name overlay applied
    /// (includes disabled/superseded - needed for detail/restore).
    pub fn get_section(&self, section_id: &str) -> Option<Section> {
        let mut section = self.get_section_raw(section_id)?;
        self.apply_named_overlay_to_section(&mut section);
        Some(section)
    }

    /// The raw DB row without the overlay, what caches must store, so a
    /// later overlay change never serves a baked stale name.
    pub(crate) fn get_section_raw(&self, section_id: &str) -> Option<Section> {
        pooled::section_raw(&self.db, section_id)
    }

    /// Load a section's stored polyline (blob authoritative, JSON fallback for
    /// legacy rows). Shared by the geometry-editing and intent-capture paths.
    pub(crate) fn stored_section_polyline(
        &self,
        section_id: &str,
    ) -> Result<Vec<GpsPoint>, String> {
        geometry::stored_line(&self.db, section_id)
    }

    /// Check if a section has original (pre-trim) bounds that can be restored.
    pub fn has_original_bounds(&self, section_id: &str) -> bool {
        pooled::has_original_bounds(&self.db, section_id)
    }
}

/// Catalogue reads that need no engine, only its database.
///
/// The engine methods above are these same reads on the write connection, so a
/// pooled reader and a lock holder cannot answer differently. The corridor name
/// an athlete gave a section is not derivable from the row, so every read that
/// returns a named section takes the overlay as an argument: the engine passes
/// its cached map, a pooled reader passes `named::pooled::overlay_names`.
pub(crate) mod pooled {
    use std::collections::{BTreeMap, HashSet};

    use rusqlite::{Connection, Row, params};
    use tracematch::GpsPoint;
    use tracematch::sections::{build_rtree, find_all_track_portions};

    use super::super::{decode_point_density, geometry};
    use crate::persistence::PersistentEngine;
    use crate::sections::{Section, SectionSummary, SectionType};

    /// Sections meeting the same outing floor and sport rule as the catalogue read.
    pub(crate) fn supported_section_ids(
        conn: &Connection,
        sport_type: Option<&str>,
        min_visits: u32,
    ) -> HashSet<String> {
        let sport = crate::persistence::records::activity_sport_sql();
        let query = format!(
            "SELECT s.id,
                    EXISTS(SELECT 1 FROM section_activities sa
                           JOIN activities a ON a.id = sa.activity_id
                           LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                           WHERE sa.section_id = s.id AND sa.excluded = 0
                             AND {sport} = ?1),
                    CASE WHEN ?2 = 0 THEN 0 WHEN ?1 IS NULL THEN s.activity_count
                         ELSE (SELECT COUNT(DISTINCT sa.activity_id)
                               FROM section_activities sa
                               JOIN activities a ON a.id = sa.activity_id
                               LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
                               WHERE sa.section_id = s.id AND sa.excluded = 0
                                 AND {sport} = ?1) END,
                    CASE WHEN ?2 = 0 THEN 0 ELSE EXISTS(
                         SELECT 1 FROM section_pins p WHERE p.section_id = s.id) END
             FROM sections s WHERE s.{VISIBLE_FILTER}"
        );
        let Ok(mut stmt) = conn.prepare(&query) else {
            return HashSet::new();
        };
        let Ok(rows) = stmt.query_map(params![sport_type, min_visits], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)? != 0,
                row.get::<_, u32>(2)?,
                row.get::<_, i64>(3)? != 0,
            ))
        }) else {
            return HashSet::new();
        };
        rows.flatten()
            .filter(|(_, crossed, outings, pinned)| {
                (sport_type.is_none() || *crossed)
                    && PersistentEngine::meets_section_floor(*outings, *pinned, min_visits)
            })
            .map(|(id, _, _, _)| id)
            .collect()
    }

    /// Column list for full section queries.
    pub(crate) const SECTION_COLUMNS: &str =
        "id, section_type, name, sport_type, polyline_json, distance_meters,
         representative_activity_id, confidence, observation_count, average_spread,
         point_density_json, scale, version, is_user_defined, stability,
         source_activity_id, start_index, end_index, created_at, updated_at,
         disabled, superseded_by, polyline_blob, point_density_blob,
         elevation_gain_m, avg_grade_percent,
         elevation_loss_m, max_grade_percent, straightness, klass, is_lift, rank_score, sport_rank_score,
         rep_start_index, rep_end_index, sport_types, rep_reversed";

    /// Visibility filter: exclude disabled and superseded sections.
    pub(crate) const VISIBLE_FILTER: &str = "disabled = 0 AND superseded_by IS NULL";

    /// Whether a section is removed, disabled or superseded, as the list's
    /// order indexes are built on it. A query reads one of them only when it
    /// orders by this exact expression.
    pub(crate) const SECTION_REMOVED: &str = "(disabled != 0 OR superseded_by IS NOT NULL)";

    /// Whether the athlete accepted or drew a section, as the stored counts
    /// key it.
    pub(crate) const SECTION_USER_DEFINED: &str = "(COALESCE(is_user_defined, 0) != 0)";

    /// What the sections list tells sections apart by: the kinds its filters
    /// hide and its counters count, and the key of the stored counts.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) struct SectionKind {
        pub custom: bool,
        pub user_defined: bool,
        pub removed: bool,
    }

    impl SectionKind {
        /// Every kind there is, which a filter set narrows to the kinds shown.
        pub(crate) const ALL: [SectionKind; 8] = {
            let mut all = [SectionKind {
                custom: false,
                user_defined: false,
                removed: false,
            }; 8];
            let mut i = 0;
            while i < 8 {
                all[i] = SectionKind {
                    custom: i & 1 != 0,
                    user_defined: i & 2 != 0,
                    removed: i & 4 != 0,
                };
                i += 1;
            }
            all
        };

        pub(crate) fn of(summary: &SectionSummary) -> Self {
            Self {
                custom: summary.section_type == "custom",
                user_defined: summary.is_user_defined,
                removed: summary.disabled || summary.superseded_by.is_some(),
            }
        }

        /// A shown auto section, which is what the two review counters count.
        pub(crate) fn is_visible_auto(self) -> bool {
            !self.custom && !self.removed
        }

        /// Whether the list hides this kind. A removed custom section follows
        /// the Removed filter as well as the Custom filter.
        pub(crate) fn hidden_by(self, filters: &crate::FfiSectionFilters) -> bool {
            (self.custom && filters.hide_custom)
                || (self.is_visible_auto() && filters.hide_auto)
                || (self.removed && filters.hide_disabled)
                || (self.is_visible_auto() && !self.user_defined && filters.hide_unaccepted)
                || (filters.only_unaccepted && !(self.is_visible_auto() && !self.user_defined))
        }
    }

    /// How many sections of each kind the catalogue holds, from the stored
    /// counts the section triggers keep.
    pub(crate) fn section_kind_counts(conn: &Connection) -> Vec<(SectionKind, u32)> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT section_type = 'custom', user_defined, removed, n
             FROM section_list_counts WHERE n > 0",
        ) else {
            return Vec::new();
        };
        stmt.query_map([], |row| {
            Ok((
                SectionKind {
                    custom: row.get(0)?,
                    user_defined: row.get(1)?,
                    removed: row.get(2)?,
                },
                row.get(3)?,
            ))
        })
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
    }

    /// An order of the sections list that a stored column answers, each read
    /// through the index laid out in it.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum StoredSectionOrder {
        /// Most visited first.
        Visits,
        /// Longest first.
        Distance,
        /// Highest pooled rank first, an unranked section last.
        Signature,
    }

    impl StoredSectionOrder {
        fn key(self) -> &'static str {
            match self {
                Self::Visits => "visit_count DESC",
                Self::Distance => "distance_meters DESC",
                Self::Signature => "COALESCE(rank_score, -1.0) DESC",
            }
        }
    }

    /// The ids of one page of the sections of the `shown` kinds, removed ones
    /// after every shown one and ties by id, read through the order's index so
    /// the read stops at the page.
    pub(crate) fn section_list_page_ids(
        conn: &Connection,
        order: StoredSectionOrder,
        shown: &[SectionKind],
        offset: u32,
        limit: u32,
    ) -> Vec<String> {
        if shown.is_empty() || limit == 0 {
            return Vec::new();
        }
        let kinds = shown
            .iter()
            .map(|k| {
                let section_type = if k.custom { "custom" } else { "auto" };
                format!(
                    "('{section_type}', {}, {})",
                    u8::from(k.user_defined),
                    u8::from(k.removed)
                )
            })
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT id FROM sections
             WHERE (+section_type, {SECTION_USER_DEFINED}, {SECTION_REMOVED}) IN (VALUES {kinds})
             ORDER BY {SECTION_REMOVED}, {}, id
             LIMIT ?1 OFFSET ?2",
            order.key()
        );
        let Ok(mut stmt) = conn.prepare(&sql) else {
            return Vec::new();
        };
        stmt.query_map(params![limit, offset], |row| row.get(0))
            .map(|rows| rows.flatten().collect())
            .unwrap_or_default()
    }

    /// One row of [`SECTION_COLUMNS`] as a catalogue record, with its activity
    /// ids. `visit_count` and `route_ids` are left for the caller, which reads
    /// them per section or in bulk depending on how many it asked for.
    fn section_from_row(conn: &Connection, row: &Row<'_>) -> rusqlite::Result<Section> {
        let id: String = row.get(0)?;
        let section_type_str: String = row.get(1)?;
        let polyline_json: Option<String> = row.get(4)?;
        let point_density_json: Option<String> = row.get(10)?;
        let polyline_blob: Option<Vec<u8>> = row.get(22)?;
        let point_density_blob: Option<Vec<u8>> = row.get(23)?;
        let representative_activity_id: Option<String> = row.get(6)?;
        let rep_start: Option<u32> = row.get(33)?;
        let rep_end: Option<u32> = row.get(34)?;
        let rep_reversed: bool = row.get(36)?;

        let activity_ids = try_section_activity_ids(conn, &id)?;
        let point_density = decode_point_density(
            point_density_blob.as_deref(),
            point_density_json.as_deref(),
            &id,
            10,
            23,
        )?;

        // An absent line or a vanished stream reads empty; a stored line that
        // does not decode is an error, so no read answers a shorter section
        // than the file holds.
        let polyline = geometry::line(
            conn,
            polyline_blob.as_deref(),
            polyline_json.as_deref(),
            geometry::reference(
                representative_activity_id.as_deref(),
                rep_start,
                rep_end,
                rep_reversed,
            ),
        )
        .or_else(|error| {
            let stored = polyline_blob.is_some()
                || polyline_json
                    .as_deref()
                    .is_some_and(|j| !j.trim().is_empty());
            if !stored {
                return Ok(Vec::new());
            }
            log::error!("veloqrs: sections line decode failed for id {id}: {error}");
            Err(rusqlite::Error::FromSqlConversionFailure(
                4,
                rusqlite::types::Type::Blob,
                error.into(),
            ))
        })?;

        Ok(Section {
            id,
            section_type: SectionType::parse(&section_type_str).unwrap_or(SectionType::Auto),
            name: row.get(2)?,
            sport_type: row.get(3)?,
            polyline,
            distance_meters: row.get(5)?,
            representative_activity_id,
            representative_range: rep_start.zip(rep_end),
            representative_reversed: rep_reversed,
            activity_ids,
            visit_count: 0,
            confidence: row.get(7)?,
            observation_count: row.get(8)?,
            average_spread: row.get(9)?,
            point_density,
            scale: row.get(11)?,
            is_user_defined: row.get::<_, Option<i32>>(13)?.unwrap_or(0) != 0,
            stability: row.get(14)?,
            elevation_gain_m: row.get(24)?,
            avg_grade_percent: row.get(25)?,
            elevation_loss_m: row.get(26)?,
            max_grade_percent: row.get(27)?,
            straightness: row.get(28)?,
            klass: row.get(29)?,
            is_lift: row.get::<_, Option<i32>>(30)?.unwrap_or(0) != 0,
            rank_score: row.get(31)?,
            sport_rank_score: row.get(32)?,
            version: row.get(12)?,
            updated_at: row.get(19)?,
            source_activity_id: row.get(15)?,
            start_index: row.get(16)?,
            end_index: row.get(17)?,
            created_at: row.get::<_, Option<String>>(18)?.unwrap_or_default(),
            route_ids: None,
            disabled: row.get::<_, Option<i32>>(20)?.unwrap_or(0) != 0,
            superseded_by: row.get(21)?,
            sport_types: sport_set(row.get(35)?),
        })
    }

    /// The sports that have taken a section, from the comma-joined column the
    /// junction triggers keep, sorted. A section has no sport of its own: this
    /// set is what every reader shows and filters by.
    pub(crate) fn sport_set(stored: Option<String>) -> Vec<String> {
        let mut sports: Vec<String> = stored
            .unwrap_or_default()
            .split(',')
            .filter(|sport| !sport.is_empty())
            .map(str::to_string)
            .collect();
        sports.sort();
        sports.dedup();
        sports
    }

    /// The corridor name displaces the row's on an auto section, and never on
    /// a section the athlete defined or cut themselves. A section with no name
    /// takes its numbered label.
    pub(crate) fn apply_overlay(section: &mut Section, names: &BTreeMap<String, String>) {
        let own = section.is_user_defined || section.section_type != SectionType::Auto;
        section.name = shown_name(&section.id, own, section.name.take(), names);
    }

    /// The name a section shows under: one the athlete gave a section of
    /// their own stands, and otherwise the overlay's name for it comes first.
    pub(crate) fn shown_name(
        section_id: &str,
        own: bool,
        name: Option<String>,
        names: &BTreeMap<String, String>,
    ) -> Option<String> {
        if own && name.is_some() {
            return name;
        }
        names.get(section_id).cloned().or(name)
    }

    /// One section's shown name and its length, off its row alone, for a read
    /// that needs no more of it than that. Assembling the section reads its
    /// activities and its routes, which grow with the library.
    pub(crate) fn section_name_and_length(
        conn: &Connection,
        section_id: &str,
        names: &BTreeMap<String, String>,
    ) -> Option<(Option<String>, f64)> {
        let (name, length, user_defined, section_type) = conn
            .query_row(
                "SELECT name, distance_meters, is_user_defined, section_type
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| {
                    Ok((
                        row.get::<_, Option<String>>(0)?,
                        row.get::<_, f64>(1)?,
                        row.get::<_, Option<i32>>(2)?.unwrap_or(0) != 0,
                        row.get::<_, String>(3)?,
                    ))
                },
            )
            .ok()?;
        let own = user_defined
            || SectionType::parse(&section_type).unwrap_or(SectionType::Auto) != SectionType::Auto;
        Some((shown_name(section_id, own, name, names), length))
    }

    /// Fill in what `section_from_row` left: the traversal count and the
    /// routes, the latter in one query for the whole batch. A section whose
    /// count can be neither read nor recounted is taken out and its failure
    /// returned.
    fn finish(
        conn: &Connection,
        sections: &mut Vec<Section>,
        names: &BTreeMap<String, String>,
    ) -> Vec<rusqlite::Error> {
        let mut failures = Vec::new();
        sections.retain_mut(|section| match visit_count_or_recount(conn, &section.id) {
            Ok(count) => {
                section.visit_count = count;
                apply_overlay(section, names);
                true
            }
            Err(error) => {
                log::error!("section {} left out, count unreadable: {error}", section.id);
                failures.push(error);
                false
            }
        });
        let ids: Vec<String> = sections.iter().map(|s| s.id.clone()).collect();
        let mut routes = super::super::super::routes::pooled::route_ids_for_sections(conn, &ids);
        for section in sections.iter_mut() {
            section.route_ids = Some(routes.remove(&section.id).unwrap_or_default());
        }
        failures
    }

    /// Every visible section, optionally narrowed to one type. A section that
    /// cannot be read whole is logged and left out, so one bad row never
    /// empties a screen. Callers that must tell a short read from a whole one
    /// use [`try_sections_by_type`].
    pub(crate) fn sections_by_type(
        conn: &Connection,
        section_type: Option<SectionType>,
        names: &BTreeMap<String, String>,
    ) -> Vec<Section> {
        match read_sections(conn, section_type, names) {
            Ok((sections, _failures)) => sections,
            Err(error) => {
                log::error!("sections list query failed: {error}");
                Vec::new()
            }
        }
    }

    /// [`sections_by_type`] with any row that cannot be decoded, any failed
    /// nested read and a failed query as an error, never a shorter list.
    pub(crate) fn try_sections_by_type(
        conn: &Connection,
        section_type: Option<SectionType>,
        names: &BTreeMap<String, String>,
    ) -> rusqlite::Result<Vec<Section>> {
        let (sections, mut failures) = read_sections(conn, section_type, names)?;
        if failures.is_empty() {
            Ok(sections)
        } else {
            Err(failures.swap_remove(0))
        }
    }

    /// The readable sections and one error for each that was not.
    fn read_sections(
        conn: &Connection,
        section_type: Option<SectionType>,
        names: &BTreeMap<String, String>,
    ) -> rusqlite::Result<(Vec<Section>, Vec<rusqlite::Error>)> {
        let query = match section_type {
            Some(st) => format!(
                "SELECT {} FROM sections WHERE section_type = '{}' AND {}",
                SECTION_COLUMNS,
                st.as_str(),
                VISIBLE_FILTER
            ),
            None => format!(
                "SELECT {} FROM sections WHERE {}",
                SECTION_COLUMNS, VISIBLE_FILTER
            ),
        };
        let mut stmt = conn.prepare(&query)?;
        let mut sections = Vec::new();
        let mut failures = Vec::new();
        for row in stmt.query_map([], |row| section_from_row(conn, row))? {
            match row {
                Ok(section) => sections.push(section),
                Err(error) => {
                    log::error!("sections row decode failed: {error}");
                    failures.push(error);
                }
            }
        }
        failures.extend(finish(conn, &mut sections, names));
        Ok((sections, failures))
    }

    /// Every visible section a given activity traverses, most-traversed first
    /// and ties broken by id, which is the order the screens draw them in.
    pub(crate) fn sections_for_activity(
        conn: &Connection,
        activity_id: &str,
        names: &BTreeMap<String, String>,
    ) -> Vec<Section> {
        let query = format!(
            "SELECT DISTINCT sa.section_id FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             WHERE sa.activity_id = ? AND sa.excluded = 0 AND s.{}",
            VISIBLE_FILTER
        );
        let section_ids: Vec<String> = match conn.prepare(&query) {
            Ok(mut stmt) => stmt
                .query_map([activity_id], |row| row.get(0))
                .ok()
                .map(|iter| iter.flatten().collect())
                .unwrap_or_default(),
            Err(_) => return Vec::new(),
        };

        let mut sections = sections_with_overlay(conn, &section_ids, names);
        sections.sort_by(|a, b| {
            b.visit_count
                .cmp(&a.visit_count)
                .then_with(|| a.id.cmp(&b.id))
        });
        sections
    }

    /// The visible custom sections that name an activity, as their source or
    /// through a counted traversal, newest first by creation. Only those rows
    /// are loaded, so the cost follows the activity rather than the catalogue.
    pub(crate) fn custom_sections_naming_activity(
        conn: &Connection,
        activity_id: &str,
        names: &BTreeMap<String, String>,
    ) -> Vec<Section> {
        let query = format!(
            "SELECT s.id FROM sections s
             WHERE s.section_type = 'custom' AND s.{VISIBLE_FILTER}
               AND (s.source_activity_id = ?1
                    OR EXISTS(SELECT 1 FROM section_activities sa
                              WHERE sa.section_id = s.id AND sa.activity_id = ?1
                                AND sa.excluded = 0))
             ORDER BY s.created_at DESC, s.rowid"
        );
        let ids: Vec<String> = match conn.prepare(&query) {
            Ok(mut stmt) => stmt
                .query_map([activity_id], |row| row.get(0))
                .ok()
                .map(|iter| iter.flatten().collect())
                .unwrap_or_default(),
            Err(_) => return Vec::new(),
        };
        sections_with_overlay(conn, &ids, names)
    }

    /// One section with the corridor overlay applied.
    pub(crate) fn section(
        conn: &Connection,
        section_id: &str,
        names: &BTreeMap<String, String>,
    ) -> Option<Section> {
        let mut section = section_raw(conn, section_id)?;
        apply_overlay(&mut section, names);
        Some(section)
    }

    /// Every visible section this activity has a pass on, with whether the
    /// athlete excluded it from each: no included row remains, the rule
    /// `excluded_activity_ids` applies from the section's side. Excluded
    /// sections are listed here and left out of `sections_for_activity`.
    pub(crate) fn activity_section_memberships(
        conn: &Connection,
        activity_id: &str,
        names: &BTreeMap<String, String>,
    ) -> Vec<crate::FfiActivityMembership> {
        let query = format!(
            "SELECT sa.section_id, SUM(sa.excluded = 0) = 0 FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             WHERE sa.activity_id = ? AND s.{VISIBLE_FILTER}
             GROUP BY sa.section_id ORDER BY sa.section_id"
        );
        let rows: Vec<(String, bool)> = match conn.prepare(&query) {
            Ok(mut stmt) => stmt
                .query_map([activity_id], |row| Ok((row.get(0)?, row.get(1)?)))
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default(),
            Err(_) => return Vec::new(),
        };
        rows.into_iter()
            .map(|(id, excluded)| crate::FfiActivityMembership {
                kind: "section".to_string(),
                name: section_name_and_length(conn, &id, names).and_then(|(name, _)| name),
                id,
                excluded,
            })
            .collect()
    }

    /// Every activity whose every junction row for this section is excluded.
    pub(crate) fn excluded_activity_ids(conn: &Connection, section_id: &str) -> Vec<String> {
        let mut stmt = match conn.prepare(
            "SELECT activity_id FROM section_activities WHERE section_id = ?
             GROUP BY activity_id HAVING SUM(excluded = 0) = 0",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(params![section_id], |row| row.get(0))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default()
    }

    /// Every excluded junction row as an (activity, start_index) pair, the
    /// per-lap state the lap rows render.
    pub(crate) fn excluded_section_laps(conn: &Connection, section_id: &str) -> Vec<(String, u32)> {
        let mut stmt = match conn.prepare(
            "SELECT activity_id, start_index FROM section_activities
             WHERE section_id = ? AND excluded = 1
             ORDER BY activity_id, start_index",
        ) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(params![section_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default()
    }

    /// Whether the section kept the bounds it was detected with, which is what
    /// a reset has to restore.
    pub(crate) fn has_original_bounds(conn: &Connection, section_id: &str) -> bool {
        conn.query_row(
            concat!(
                "SELECT ",
                crate::persistence::sections::has_original_line!(),
                " FROM sections WHERE id = ?"
            ),
            params![section_id],
            |row| row.get(0),
        )
        .unwrap_or(false)
    }

    const SUMMARY_COLUMNS: &str = "id, section_type, name, distance_meters,
                         representative_activity_id, created_at, confidence, scale,
                         bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                         is_user_defined, disabled, superseded_by, visit_count,
                         elevation_gain_m, avg_grade_percent,
                         elevation_loss_m, max_grade_percent, straightness, klass, is_lift, rank_score, sport_rank_score,
                         activity_count, sport_types";

    /// Every section as a list row, with the corridor names handed in.
    pub(crate) fn section_summaries_filtered(
        conn: &Connection,
        section_type: Option<SectionType>,
        visible_only: bool,
        names: &BTreeMap<String, String>,
    ) -> Vec<SectionSummary> {
        let base_cols = SUMMARY_COLUMNS;
        let query = match (section_type, visible_only) {
            (Some(st), true) => format!(
                "SELECT {} FROM sections WHERE section_type = '{}' AND {}",
                base_cols,
                st.as_str(),
                PersistentEngine::VISIBLE_FILTER
            ),
            (Some(st), false) => format!(
                "SELECT {} FROM sections WHERE section_type = '{}'",
                base_cols,
                st.as_str()
            ),
            (None, true) => format!(
                "SELECT {} FROM sections WHERE {}",
                base_cols,
                PersistentEngine::VISIBLE_FILTER
            ),
            (None, false) => format!("SELECT {} FROM sections", base_cols),
        };

        summaries_for_query(conn, &query, &[], names)
    }

    /// The visible sections with a counted outing on or after `since`, in the
    /// order the full read gives them, so a caller that only needs recent
    /// ground does not read the whole catalogue.
    ///
    /// The recent activities are found by date first and their junction rows by
    /// activity, because the planner otherwise walks every junction row.
    pub(crate) fn section_summaries_visited_since(
        conn: &Connection,
        since: i64,
        names: &BTreeMap<String, String>,
    ) -> Vec<SectionSummary> {
        let query = format!(
            "SELECT {SUMMARY_COLUMNS} FROM sections
             WHERE {}
               AND id IN (SELECT sa.section_id FROM activity_metrics am
                          CROSS JOIN section_activities sa ON sa.activity_id = am.activity_id
                          WHERE sa.excluded = 0 AND am.date >= ?1)
             ORDER BY rowid",
            PersistentEngine::VISIBLE_FILTER
        );
        summaries_for_query(conn, &query, &[&since], names)
    }

    /// Every section with only the stored columns the list's filters, search,
    /// order and counters read, so the catalogue is not decoded in full to
    /// show one page of it. The other fields keep their defaults and the page
    /// is filled in by `section_summaries_by_ids`.
    ///
    /// The shown name is applied only when `names` is given, so a read that
    /// does not search or order by name builds none for the catalogue.
    pub(crate) fn section_list_keys(
        conn: &Connection,
        names: Option<&BTreeMap<String, String>>,
    ) -> Vec<SectionSummary> {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, section_type, name, is_user_defined, disabled, superseded_by,
                    visit_count, distance_meters, rank_score, sport_rank_score,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng,
                    sport_types, elevation_gain_m, elevation_loss_m, avg_grade_percent, klass
             FROM sections",
        ) else {
            return Vec::new();
        };
        let rows = stmt.query_map([], |row| {
            let bounds = match (
                row.get::<_, Option<f64>>(10)?,
                row.get::<_, Option<f64>>(11)?,
                row.get::<_, Option<f64>>(12)?,
                row.get::<_, Option<f64>>(13)?,
            ) {
                (Some(min_lat), Some(max_lat), Some(min_lng), Some(max_lng)) => {
                    Some(crate::Bounds {
                        min_lat,
                        max_lat,
                        min_lng,
                        max_lng,
                    })
                }
                _ => None,
            };
            Ok(SectionSummary {
                id: row.get(0)?,
                section_type: row
                    .get::<_, Option<String>>(1)?
                    .unwrap_or_else(|| "auto".to_string()),
                name: row.get(2)?,
                is_user_defined: row.get::<_, Option<i32>>(3)?.unwrap_or(0) != 0,
                disabled: row.get::<_, Option<i32>>(4)?.unwrap_or(0) != 0,
                superseded_by: row.get(5)?,
                visit_count: row.get::<_, Option<u32>>(6)?.unwrap_or(0),
                distance_meters: row.get(7)?,
                rank_score: row.get(8)?,
                sport_rank_score: row.get(9)?,
                sport_types: sport_set(row.get(14)?),
                elevation_gain_m: row.get(15)?,
                elevation_loss_m: row.get(16)?,
                avg_grade_percent: row.get(17)?,
                klass: row.get(18)?,
                bounds,
                ..Default::default()
            })
        });
        let mut results: Vec<SectionSummary> = match rows {
            Ok(iter) => iter.filter_map(|r| r.ok()).collect(),
            Err(_) => Vec::new(),
        };
        if let Some(names) = names {
            for summary in &mut results {
                apply_overlay_to_summary(summary, names);
            }
        }
        results
    }

    /// The full list rows for these sections, in the order the ids are given.
    pub(crate) fn section_summaries_by_ids(
        conn: &Connection,
        ids: &[&str],
        names: &BTreeMap<String, String>,
    ) -> Vec<SectionSummary> {
        let mut found: std::collections::HashMap<String, SectionSummary> =
            std::collections::HashMap::with_capacity(ids.len());
        for chunk in ids.chunks(500) {
            let marks = crate::persistence::sql::question_marks(chunk.len());
            let query = format!("SELECT {SUMMARY_COLUMNS} FROM sections WHERE id IN ({marks})");
            let bound: Vec<&dyn rusqlite::ToSql> =
                chunk.iter().map(|id| id as &dyn rusqlite::ToSql).collect();
            for summary in summaries_for_query(conn, &query, &bound, names) {
                found.insert(summary.id.clone(), summary);
            }
        }
        ids.iter().filter_map(|id| found.remove(*id)).collect()
    }

    fn summaries_for_query(
        conn: &Connection,
        query: &str,
        bound: &[&dyn rusqlite::ToSql],
        names: &BTreeMap<String, String>,
    ) -> Vec<SectionSummary> {
        let mut stmt = match conn.prepare(query) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };

        let rows = stmt.query_map(bound, |row| {
            let id: String = row.get(0)?;

            // Traversals and outings use the trigger-maintained columns.
            let visit_count: u32 = row.get::<_, Option<u32>>(15)?.unwrap_or(0);
            let activity_count: u32 = row.get::<_, Option<u32>>(25)?.unwrap_or(0);

            let bounds = match (
                row.get::<_, Option<f64>>(8)?,
                row.get::<_, Option<f64>>(9)?,
                row.get::<_, Option<f64>>(10)?,
                row.get::<_, Option<f64>>(11)?,
            ) {
                (Some(min_lat), Some(max_lat), Some(min_lng), Some(max_lng)) => {
                    Some(crate::Bounds {
                        min_lat,
                        max_lat,
                        min_lng,
                        max_lng,
                    })
                }
                _ => None,
            };

            let sport_types = sport_set(row.get(26)?);
            Ok(SectionSummary {
                id,
                section_type: row
                    .get::<_, Option<String>>(1)?
                    .unwrap_or_else(|| "auto".to_string()),
                name: row.get(2)?,
                distance_meters: row.get(3)?,
                visit_count,
                activity_count,
                representative_activity_id: row.get(4)?,
                confidence: row.get::<_, Option<f64>>(6)?.unwrap_or(0.0),
                scale: row.get(7)?,
                bounds,
                elevation_gain_m: row.get(16)?,
                avg_grade_percent: row.get(17)?,
                elevation_loss_m: row.get(18)?,
                max_grade_percent: row.get(19)?,
                klass: row.get(21)?,
                is_lift: row.get::<_, Option<i32>>(22)?.unwrap_or(0) != 0,
                rank_score: row.get(23)?,
                sport_rank_score: row.get(24)?,
                created_at: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
                sport_types,
                is_user_defined: row.get::<_, Option<i32>>(12)?.unwrap_or(0) != 0,
                disabled: row.get::<_, Option<i32>>(13)?.unwrap_or(0) != 0,
                superseded_by: row.get(14)?,
            })
        });

        let mut results: Vec<SectionSummary> = match rows {
            Ok(iter) => iter.filter_map(|r| r.ok()).collect(),
            Err(_) => Vec::new(),
        };
        for summary in &mut results {
            apply_overlay_to_summary(summary, names);
        }
        results
    }

    /// The corridor name on a list row, on the same precedence the engine uses:
    /// a user-defined section keeps its own name, an auto one takes the
    /// corridor's when there is one.
    pub(crate) fn apply_overlay_to_summary(
        summary: &mut SectionSummary,
        names: &BTreeMap<String, String>,
    ) {
        let own = summary.is_user_defined || summary.section_type != "auto";
        summary.name = shown_name(&summary.id, own, summary.name.take(), names);
    }

    /// One section as the row has it, with no overlay. What a cache stores, so
    /// a later overlay change never serves a baked stale name.
    pub(crate) fn section_raw(conn: &Connection, section_id: &str) -> Option<Section> {
        let mut section = section_row(conn, section_id)?;
        section.visit_count = section_visit_count(conn, section_id);
        section.route_ids = Some(
            super::super::super::routes::pooled::route_ids_for_sections(
                conn,
                std::slice::from_ref(&section.id),
            )
            .remove(&section.id)
            .unwrap_or_default(),
        );
        Some(section)
    }

    /// One section's stored row alone, before `finish` or `section_raw` adds
    /// the traversal count and the routes.
    fn section_row(conn: &Connection, section_id: &str) -> Option<Section> {
        let query = format!("SELECT {} FROM sections WHERE id = ?", SECTION_COLUMNS);
        let mut stmt = conn.prepare(&query).ok()?;
        stmt.query_row(params![section_id], |row| section_from_row(conn, row))
            .ok()
    }

    /// These sections with the corridor overlay applied, their routes read in
    /// one query for the batch rather than one per section.
    fn sections_with_overlay(
        conn: &Connection,
        section_ids: &[String],
        names: &BTreeMap<String, String>,
    ) -> Vec<Section> {
        let mut sections: Vec<Section> = section_ids
            .iter()
            .filter_map(|id| section_row(conn, id))
            .collect();
        finish(conn, &mut sections, names);
        sections
    }

    /// The activities a section has been traversed in, excluded laps aside. A
    /// failed read is logged and answers none.
    pub(crate) fn section_activity_ids(conn: &Connection, section_id: &str) -> Vec<String> {
        try_section_activity_ids(conn, section_id).unwrap_or_else(|error| {
            log::error!("section activity ids read failed for {section_id}: {error}");
            Vec::new()
        })
    }

    /// [`section_activity_ids`] with a failed read as an error.
    pub(crate) fn try_section_activity_ids(
        conn: &Connection,
        section_id: &str,
    ) -> rusqlite::Result<Vec<String>> {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT activity_id FROM section_activities WHERE section_id = ?1 AND excluded = 0",
        )?;
        stmt.query_map(params![section_id], |row| row.get(0))?
            .collect()
    }

    /// The stored count, or the one the section's members give when the column
    /// does not read. The recount is the query that fills the column.
    fn visit_count_or_recount(conn: &Connection, section_id: &str) -> rusqlite::Result<u32> {
        try_section_visit_count(conn, section_id).or_else(|error| {
            log::warn!("section {section_id} count unreadable, recounting: {error}");
            conn.query_row(
                &crate::persistence::schema::visit_count_sql("?1"),
                params![section_id],
                |row| row.get(0),
            )
        })
    }

    /// Traversals, not activities: the trigger-maintained column, never a
    /// recount of its own. A failed read is logged and answers zero.
    pub(crate) fn section_visit_count(conn: &Connection, section_id: &str) -> u32 {
        try_section_visit_count(conn, section_id).unwrap_or_else(|error| {
            log::error!("section visit count read failed for {section_id}: {error}");
            0
        })
    }

    /// [`section_visit_count`] with a failed read as an error.
    pub(crate) fn try_section_visit_count(
        conn: &Connection,
        section_id: &str,
    ) -> rusqlite::Result<u32> {
        conn.query_row(
            "SELECT visit_count FROM sections WHERE id = ?",
            params![section_id],
            |row| row.get(0),
        )
    }

    /// Auto sections a custom section covers: the fraction of the auto line
    /// within `threshold_meters` of the custom one, strictly above
    /// `overlap_threshold`. A failed read of the custom line or the candidate
    /// query is logged and reads as none; an unreadable auto row is skipped.
    pub(crate) fn superseded_auto_sections(
        conn: &Connection,
        custom_section_id: &str,
        threshold_meters: f64,
        overlap_threshold: f64,
    ) -> Vec<String> {
        try_superseded_auto_sections(conn, custom_section_id, threshold_meters, overlap_threshold)
            .unwrap_or_else(|error| {
                log::error!("veloqrs: find_superseded_auto_sections failed: {error}");
                Vec::new()
            })
    }

    /// [`superseded_auto_sections`], with a failed read of the custom line or
    /// the candidate query as an error rather than an empty answer. An auto
    /// row whose stored line cannot be read is logged and skipped: it is never
    /// superseded unread.
    pub(crate) fn try_superseded_auto_sections(
        conn: &Connection,
        custom_section_id: &str,
        threshold_meters: f64,
        overlap_threshold: f64,
    ) -> Result<Vec<String>, String> {
        Ok(try_measured_superseded_auto_sections(
            conn,
            custom_section_id,
            threshold_meters,
            overlap_threshold,
        )?
        .into_iter()
        .map(|(id, _)| id)
        .collect())
    }

    /// [`try_superseded_auto_sections`], each id with the fraction of its line
    /// that lay within the threshold, the figure the ledger records.
    pub(crate) fn try_measured_superseded_auto_sections(
        conn: &Connection,
        custom_section_id: &str,
        threshold_meters: f64,
        overlap_threshold: f64,
    ) -> Result<Vec<(String, f64)>, String> {
        let custom = geometry::stored_line(conn, custom_section_id)?;
        let custom: Vec<f64> = custom
            .iter()
            .flat_map(|point| [point.latitude, point.longitude])
            .collect();
        let index = match crate::persistence::OverlapIndex::new(&custom) {
            Some(i) => i,
            None => return Ok(Vec::new()),
        };

        let query = format!(
            "SELECT id, bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng
             FROM sections WHERE section_type = '{}' AND disabled = 0
               AND (superseded_by IS NULL OR superseded_by = ?2) AND id != ?1",
            SectionType::Auto.as_str(),
        );
        let mut stmt = conn.prepare(&query).map_err(|error| error.to_string())?;

        type Bounds = (String, Option<f64>, Option<f64>, Option<f64>, Option<f64>);
        let rows: Vec<Bounds> = stmt
            .query_map(params![custom_section_id, custom_section_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<f64>>(1)?,
                    row.get::<_, Option<f64>>(2)?,
                    row.get::<_, Option<f64>>(3)?,
                    row.get::<_, Option<f64>>(4)?,
                ))
            })
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<_>>()
            .map_err(|error| error.to_string())?;

        let mut superseded = Vec::new();
        for (id, min_lat, max_lat, min_lng, max_lng) in rows {
            // Bounds are optional on the row, and a section without them is
            // measured rather than skipped.
            if let (Some(min_lat), Some(max_lat), Some(min_lng), Some(max_lng)) =
                (min_lat, max_lat, min_lng, max_lng)
                && !index.bbox_can_reach(min_lat, max_lat, min_lng, max_lng, threshold_meters)
            {
                continue;
            }

            let auto = match geometry::stored_line(conn, &id) {
                Ok(line) => line,
                Err(error) => {
                    log::warn!(
                        "veloqrs: [sections] skipping unreadable auto section {id}: {error}"
                    );
                    continue;
                }
            };
            let auto: Vec<f64> = auto
                .iter()
                .flat_map(|point| [point.latitude, point.longitude])
                .collect();
            let fraction = index.fraction_within(&auto, threshold_meters);
            if fraction > overlap_threshold {
                superseded.push((id, fraction));
            }
        }

        Ok(superseded)
    }

    /// How many sections the catalogue shows, from the count the section
    /// triggers keep.
    pub(crate) fn section_count(conn: &Connection) -> u32 {
        conn.query_row(
            "SELECT COALESCE(SUM(n), 0) FROM section_list_counts WHERE removed = 0",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0)
    }

    /// Match an activity's track against the visible catalogue, cutting each
    /// pass with the force-match's own cut under `config`. A section whose box
    /// sits further than the relaxed bar from the track's box has no pass, so
    /// it is not cut. Matches come in the order the passes start; a section
    /// the athlete named reads by that name.
    pub(crate) fn activity_section_matches(
        conn: &Connection,
        activity_id: &str,
        config: &tracematch::SectionConfig,
    ) -> Vec<super::SectionMatch> {
        let track = match crate::persistence::activities::pooled::gps_track(conn, activity_id) {
            Some(t) if t.len() >= 3 => t,
            _ => return vec![],
        };

        let sections = crate::persistence::sections::pooled::catalogue_sections(conn, None, None);
        if sections.is_empty() {
            return vec![];
        }

        let reach =
            config.proximity_threshold * crate::persistence::sections::FORCED_PROXIMITY_FACTOR;
        let ride = tracematch::geo_utils::compute_bounds(&track);
        let lat_reach = reach / 111_320.0;
        let widest = ride.min_lat.abs().max(ride.max_lat.abs()) + lat_reach;
        let lng_reach = reach / (111_320.0 * widest.min(89.0).to_radians().cos());
        let near = |line: &[GpsPoint]| -> bool {
            let section = tracematch::geo_utils::compute_bounds(line);
            section.min_lat <= ride.max_lat + lat_reach
                && section.max_lat >= ride.min_lat - lat_reach
                && section.min_lng <= ride.max_lng + lng_reach
                && section.max_lng >= ride.min_lng - lng_reach
        };
        let mut matches: Vec<(&tracematch::FrequentSection, tracematch::SectionPortion)> = sections
            .iter()
            .filter(|section| section.polyline.len() >= 2 && near(&section.polyline))
            .flat_map(|section| {
                crate::persistence::sections::forced_portions(
                    activity_id,
                    &track,
                    &section.polyline,
                    config,
                )
                .into_iter()
                .map(move |portion| (section, portion))
            })
            .collect();
        matches.sort_by_key(|(_, portion)| portion.start_index);
        let names = crate::persistence::sections::named::pooled::overlay_names(conn);
        // Distance ridden to each point, so a pass is placed along the ride in
        // metres rather than as a share of points, which recording density skews.
        let ridden = tracematch::matching::cumulative_distances(&track);

        matches
            .into_iter()
            .map(|(section, portion)| {
                let section_name = names
                    .get(&section.id)
                    .cloned()
                    .or_else(|| section.name.clone());
                // The share of the section's length the pass covers.
                let match_quality = if section.distance_meters > 0.0 {
                    (portion.distance_meters / section.distance_meters).min(1.0)
                } else {
                    1.0
                };
                super::SectionMatch {
                    section_id: section.id.clone(),
                    section_name,
                    start_index: portion.start_index,
                    end_index: portion.end_index,
                    match_quality,
                    same_direction: portion.direction != tracematch::Direction::Reverse,
                    distance_meters: portion.distance_meters,
                    start_distance_meters: ridden
                        .get(portion.start_index as usize)
                        .copied()
                        .unwrap_or(0.0),
                }
            })
            .collect()
    }

    /// The representative activity's full GPS track and the indices where the
    /// section's current line starts and ends within it, for the UI to let the
    /// athlete extend the section's bounds beyond the line.
    pub(crate) fn section_extension_track(
        conn: &Connection,
        section_id: &str,
        config: &tracematch::SectionConfig,
    ) -> Result<(Vec<GpsPoint>, u32, u32), String> {
        let rep_id: Option<String> = conn
            .query_row(
                "SELECT representative_activity_id FROM sections WHERE id = ?",
                params![section_id],
                |row| row.get(0),
            )
            .map_err(|_| format!("Section not found: {}", section_id))?;

        let rep_id = rep_id.ok_or_else(|| "Section has no representative activity".to_string())?;

        let track = crate::persistence::activities::pooled::gps_track(conn, &rep_id)
            .ok_or_else(|| format!("GPS track not found for activity: {}", rep_id))?;

        if track.len() < 3 {
            return Err("Representative activity track too short".to_string());
        }

        let polyline: Vec<GpsPoint> = geometry::stored_line(conn, section_id)?;

        if polyline.len() < 2 {
            return Err("Section polyline too short".to_string());
        }

        // The row records the range of the representative the line was cut from.
        // It is exact, where a proximity match opens a portion up to the
        // threshold before the line starts and keeps it open past the end, so
        // an index taken from that match does not address the stored line.
        let reference: (Option<String>, Option<u32>, Option<u32>) = conn
            .query_row(
                "SELECT representative_activity_id, rep_start_index, rep_end_index
                 FROM sections WHERE id = ?",
                params![section_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(|_| format!("Section not found: {}", section_id))?;
        if let Some((_, start, end, _)) =
            geometry::reference(reference.0.as_deref(), reference.1, reference.2, false).filter(
                |&(_, start, end, _)| {
                    end > start
                        && (end - start) as usize == polyline.len()
                        && end as usize <= track.len()
                },
            )
        {
            // The stored end is exclusive, the UI trims with an inclusive last index.
            return Ok((track, start, end - 1));
        }

        // Find where the section starts/ends in the representative activity's
        // track. Generous bar, half the proximity anchor (100 m at the
        // default 200 m), derived so it co-varies with the slider like every
        // other matching window.
        let portions = find_all_track_portions(&track, &polyline, config.proximity_threshold * 0.5);

        if portions.is_empty() {
            // Fallback: use nearest-point matching for start and end
            let ref_tree = build_rtree(&track);
            let start_query = [polyline[0].latitude, polyline[0].longitude];
            let end_query = [
                polyline[polyline.len() - 1].latitude,
                polyline[polyline.len() - 1].longitude,
            ];

            let start_idx = ref_tree
                .nearest(&start_query)
                .map(|(index, _)| index as u32)
                .unwrap_or(0);
            let end_idx = ref_tree
                .nearest(&end_query)
                .map(|(index, _)| index as u32)
                .unwrap_or(track.len() as u32 - 1);

            let (s, e) = if start_idx <= end_idx {
                (start_idx, end_idx)
            } else {
                (end_idx, start_idx)
            };
            return Ok((track, s, e));
        }

        // Use the first (longest) matching portion
        let best = portions.iter().max_by_key(|(s, e, _)| e - s).unwrap();
        // The UI trims with an inclusive last index, a portion end is exclusive.
        Ok((track, best.0 as u32, best.1.saturating_sub(1) as u32))
    }
}

#[cfg(test)]
mod tests {
    use rusqlite::params;
    use tempfile::TempDir;

    use super::*;
    use crate::persistence::PersistentEngine;
    use crate::test_globals::serial_global_state;

    /// A catalogue with one auto section an activity traverses, which is what
    /// every screen that lists a section reads.
    ///
    /// File-backed rather than in-memory, and every caller serial, because a
    /// pooled read resolves its overlay through `read_cache`, whose
    /// invalidation stamp is one process-wide `PRAGMA data_version` against a
    /// path. An in-memory engine contributes no path, so it is measured against
    /// whatever database another test stamped: a rename made here never moves
    /// that `data_version`, the slot is never cleared, and the pooled reader
    /// answers with the other library's overlay. Held that way, the parity
    /// tests below passed on thread order rather than by construction.
    ///
    /// The bind is the half that makes the file-backed engine mean anything:
    /// only `persistent_engine_init` binds in the app, so a test that opens its
    /// own database leaves the stamp on whatever ran last. It clears the cache
    /// too, which is what a run following another test's fill needs.
    fn engine_with_a_section(tmp: &TempDir) -> PersistentEngine {
        let db = tmp.path().join("section_queries.db");
        let db_path = db.to_str().unwrap();
        crate::persistence::read_pool::bind(db_path);
        let mut engine = PersistentEngine::new(db_path).unwrap();
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint {
                latitude: 46.2 + f64::from(i) * 0.001,
                longitude: 7.3,
                elevation: None,
            })
            .collect();
        engine
            .add_activity("a1".to_string(), coords.clone(), "Ride".to_string())
            .unwrap();
        let polyline = serde_json::to_string(
            &coords
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect::<Vec<[f64; 2]>>(),
        )
        .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s0', 'auto', 'Climb 1', 'Ride', ?, 400.0, 0, 1,
                    '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                params![polyline],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES ('s0', 'a1', 'same', 1, 5, 400.0)",
                [],
            )
            .unwrap();
        engine
    }

    fn same(pooled: &[Section], locked: &[Section]) {
        let key = |sections: &[Section]| {
            sections
                .iter()
                .map(|s| {
                    (
                        s.id.clone(),
                        s.name.clone(),
                        s.sport_type.clone(),
                        s.visit_count,
                        s.activity_ids.clone(),
                        s.polyline.len(),
                        s.route_ids.clone(),
                        s.is_user_defined,
                        s.disabled,
                    )
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(key(pooled), key(locked));
    }

    /// Scenario: the activity detail screen lists the sections a ride passes
    /// through, and the read is behind the engine write lock.
    ///
    /// Expected behaviour: a pooled reader, given the overlay, answers what the
    /// lock holder answers, row for row.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn pooled_sections_match_the_ones_a_lock_holder_gets() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section(&tmp);
        let names = engine.named_overlay_cached_names();

        same(
            &pooled::sections_for_activity(&engine.db, "a1", &names),
            &engine.get_sections_for_activity("a1"),
        );
        same(
            &pooled::sections_by_type(&engine.db, None, &names),
            &engine.get_sections_by_type(None),
        );
        assert_eq!(
            pooled::section_count(&engine.db),
            engine.get_section_count()
        );
        assert_eq!(
            engine.get_sections_for_activity("a1").len(),
            1,
            "the ride traverses the section, so there is something to compare"
        );
    }

    /// The fixture's own guard: another database holding the overlay slot must
    /// not shadow a rename made here. Without the bind above this fails with
    /// the generated name, which is what the parity tests were passing on.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn another_databases_overlay_does_not_shadow_a_rename_made_here() {
        let _serial = serial_global_state();
        let other_dir = TempDir::new().unwrap();
        let other = other_dir.path().join("other.db");
        let kept = PersistentEngine::new(other.to_str().unwrap()).unwrap();
        crate::persistence::read_cache::bind(other.to_str().unwrap());
        let _ = super::super::named::pooled::overlay_names(&kept.db);

        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section(&tmp);
        engine
            .set_section_name("s0", Some("Col de la Forclaz"))
            .unwrap();

        let names = super::super::named::pooled::overlay_names(&engine.db);
        let through_the_pool = pooled::sections_for_activity(&engine.db, "a1", &names);

        assert_eq!(
            through_the_pool[0].name.as_deref(),
            Some("Col de la Forclaz"),
            "the pooled read answered from the other database's overlay"
        );
    }

    /// The corridor name an athlete gave an auto section is what the screens
    /// show, and it is not on the row: it is resolved from the intent. A reader
    /// that skipped the overlay would quietly show the generated name back.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_pooled_read_shows_the_name_the_athlete_gave_the_corridor() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section(&tmp);
        engine
            .set_section_name("s0", Some("Col de la Forclaz"))
            .unwrap();

        let through_the_lock = engine.get_sections_for_activity("a1");
        let names = super::super::named::pooled::overlay_names(&engine.db);
        let through_the_pool = pooled::sections_for_activity(&engine.db, "a1", &names);

        assert_eq!(
            through_the_lock[0].name.as_deref(),
            Some("Col de la Forclaz")
        );
        same(&through_the_pool, &through_the_lock);
    }

    /// A section nobody has ridden and an id that is not there answer the same
    /// nothing on both paths.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn pooled_reads_are_empty_for_what_is_not_there() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section(&tmp);
        let names = engine.named_overlay_cached_names();

        assert!(pooled::sections_for_activity(&engine.db, "missing", &names).is_empty());
        assert!(pooled::section(&engine.db, "missing", &names).is_none());
        assert!(engine.get_sections_for_activity("missing").is_empty());
    }

    /// Scenario: a stored line that cannot be decoded, with no stream to
    /// rebuild it from.
    ///
    /// Expected behaviour: the checked list read names the failure instead of
    /// answering a section with an empty line. A line that is merely absent
    /// still reads, empty.
    #[test]
    fn a_line_that_cannot_decode_is_an_error_not_an_empty_line() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section(&tmp);
        let names = engine.named_overlay_cached_names();
        assert_eq!(
            pooled::try_sections_by_type(&engine.db, None, &names)
                .unwrap()
                .len(),
            1
        );

        engine
            .db
            .execute(
                "UPDATE sections SET polyline_json = 'not a line' WHERE id = 's0'",
                [],
            )
            .unwrap();
        assert!(pooled::try_sections_by_type(&engine.db, None, &names).is_err());

        engine
            .db
            .execute(
                "UPDATE sections SET polyline_json = NULL WHERE id = 's0'",
                [],
            )
            .unwrap();
        let sections = pooled::try_sections_by_type(&engine.db, None, &names).unwrap();
        assert!(sections[0].polyline.is_empty());
    }

    /// Scenario: a section's stored line cannot be decoded and its source
    /// stream is stored.
    ///
    /// Expected behaviour: it lists with the line rebuilt from the stream.
    #[test]
    fn a_corrupt_line_with_a_stored_stream_lists_rebuilt() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section(&tmp);
        let names = engine.named_overlay_cached_names();
        engine
            .db
            .execute(
                "UPDATE sections SET polyline_json = 'not a line',
                    representative_activity_id = 'a1',
                    rep_start_index = 1, rep_end_index = 5
                 WHERE id = 's0'",
                [],
            )
            .unwrap();
        let sections = pooled::try_sections_by_type(&engine.db, None, &names).unwrap();
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].polyline.len(), 4);
    }

    /// Scenario: a section's stored visit count cannot be read.
    ///
    /// Expected behaviour: it lists with the count recounted from its members.
    #[test]
    fn an_unreadable_visit_count_is_recounted_from_the_members() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section(&tmp);
        let names = engine.named_overlay_cached_names();
        let expected: u32 = engine
            .db
            .query_row(
                &crate::persistence::schema::visit_count_sql("'s0'"),
                [],
                |row| row.get(0),
            )
            .unwrap();
        engine
            .db
            .execute(
                "UPDATE sections SET visit_count = 'many' WHERE id = 's0'",
                [],
            )
            .unwrap();
        let sections = pooled::try_sections_by_type(&engine.db, None, &names).unwrap();
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].visit_count, expected);
    }

    /// Scenario: a section taken on two dates, one pass excluded.
    ///
    /// Expected behaviour: the last date is the newest included pass, and a
    /// section with no included pass has none.
    #[test]
    fn a_sections_last_date_is_its_newest_included_pass() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let mut engine = engine_with_a_section(&tmp);
        let line = vec![
            GpsPoint {
                latitude: 46.2,
                longitude: 7.3,
                elevation: None,
            },
            GpsPoint {
                latitude: 46.21,
                longitude: 7.3,
                elevation: None,
            },
        ];
        engine
            .add_activity("a2".to_string(), line, "Ride".to_string())
            .unwrap();
        let metrics = |id: &str, date: i64| {
            engine
                .db
                .execute(
                    "INSERT OR REPLACE INTO activity_metrics (activity_id, name, date, distance,
                        moving_time, elapsed_time, elevation_gain, sport_type)
                     VALUES (?, 'ride', ?, 1000.0, 100, 100, 0.0, 'Ride')",
                    params![id, date],
                )
                .unwrap();
        };
        metrics("a1", 1_700_000_000);
        metrics("a2", 1_800_000_000);
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES ('s0', 'a2', 'same', 1, 5, 400.0)",
                [],
            )
            .unwrap();
        let dates = crate::persistence::sections::pooled::section_last_dates(&engine.db);
        assert_eq!(dates.get("s0"), Some(&1_800_000_000.0));
        assert_eq!(
            crate::persistence::sections::pooled::section_last_date(&engine.db, "s0"),
            Some(1_800_000_000.0)
        );
        assert_eq!(
            crate::persistence::sections::pooled::section_last_date(&engine.db, "missing"),
            None
        );

        engine
            .db
            .execute(
                "UPDATE section_activities SET excluded = 1 WHERE activity_id = 'a2'",
                [],
            )
            .unwrap();
        assert_eq!(
            crate::persistence::sections::pooled::section_last_dates(&engine.db).get("s0"),
            Some(&1_700_000_000.0)
        );
        engine
            .db
            .execute("UPDATE section_activities SET excluded = 1", [])
            .unwrap();
        assert!(crate::persistence::sections::pooled::section_last_dates(&engine.db).is_empty());
    }

    /// Scenario: one section row cannot be decoded among several.
    ///
    /// Expected behaviour: the screen read lists every other section and the
    /// checked read still names the failure.
    #[test]
    fn one_corrupt_row_leaves_every_other_section_listed() {
        let _serial = serial_global_state();
        let tmp = TempDir::new().unwrap();
        let engine = engine_with_a_section(&tmp);
        let names = engine.named_overlay_cached_names();
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s1', 'auto', 'Climb 2', 'Ride', NULL, 400.0, 0, 1,
                    '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                [],
            )
            .unwrap();
        let before = pooled::sections_by_type(&engine.db, None, &names);
        assert!(!before.is_empty());

        engine
            .db
            .execute(
                "UPDATE sections SET polyline_json = 'not a line' WHERE id = 's0'",
                [],
            )
            .unwrap();
        let after = pooled::sections_by_type(&engine.db, None, &names);
        assert!(after.iter().all(|s| s.id != "s0"));
        assert_eq!(after.len(), before.len() - 1);
        assert!(pooled::try_sections_by_type(&engine.db, None, &names).is_err());
    }
}

#[cfg(test)]
#[path = "tests/list_counts.rs"]
mod list_counts_tests;
